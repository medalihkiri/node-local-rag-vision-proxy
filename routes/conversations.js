const express = require('express');
const router = express.Router();
const multer = require('multer');
const pdfParse = require('pdf-parse');
const axios = require('axios');
const Conversation = require('../models/Conversation');
const ContextChunk = require('../models/ContextChunk');
const RagService = require('../services/ragService'); // Ensure this file exists
const { authenticate } = require('../middleware/auth');

// --- CONFIGURATION ---
const upload = multer({ 
    storage: multer.memoryStorage(),
    limits: { fileSize: 30 * 1024 * 1024 } // 10MB per file limit
});

// --- HELPER: ANALYZE IMAGE (VISION) ---
async function analyzeImage(buffer, mimetype) {
    // 1. Convert to Base64
    const base64Image = buffer.toString('base64');
    const dataUrl = `data:${mimetype};base64,${base64Image}`;

    // 2. Get Key (Use Server Pool)
    const keys = process.env.GROQ_POOL ? process.env.GROQ_POOL.split(',') : [];
    const apiKey = keys[0]; 

    if (!apiKey) return "[System: No API Key available for Image Analysis]";

    console.log(`[Vision] Analyzing ${mimetype}...`);

    try {
        const response = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
            model: "llama-3.2-11b-vision-preview", // Free Vision Model
            messages: [{
                role: "user",
                content: [
                    { type: "text", text: "Describe this image in extreme detail for a chatbot context." },
                    { type: "image_url", image_url: { url: dataUrl } }
                ]
            }],
            max_tokens: 400
        }, { 
            headers: { Authorization: `Bearer ${apiKey}` } 
        });

        return response.data.choices[0].message.content;
    } catch (e) { 
        console.error("[Vision Error]", e.response?.data || e.message);
        return "[System: Image analysis failed.]"; 
    }
}

// ============================================================================
// 1. GET ALL CONVERSATIONS (Sidebar)
// ============================================================================
router.get('/', authenticate, async (req, res) => {
    try {
        const convos = await Conversation.find({ userId: req.user.userId })
                                         .select('title updatedAt')
                                         .sort({ updatedAt: -1 });
        res.json(convos);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ============================================================================
// 2. CREATE CONVERSATION (Upload -> Parse -> RAG Ingest)
// ============================================================================
router.post('/', authenticate, upload.array('files', 5), async (req, res) => {
    try {
        // A. Limit Check
        const count = await Conversation.countDocuments({ userId: req.user.userId });
        if (count >= 10) return res.status(403).json({ error: "Limit reached (10). Delete old chats." });

        const title = req.body.title || "New Chat";
        
        // B. Initialize Context Containers
        // 'systemContext' = Goes to LLM System Prompt (Instructions + Image Summaries)
        // 'rawRagText'    = Goes to Vector DB (Large PDFs/Text)
        let systemContext = req.body.contextText || "You are a helpful assistant.";
        let rawRagText = ""; 

        // C. Process Files
        if (req.files && req.files.length > 0) {
            console.log(`[Upload] Processing ${req.files.length} files...`);
            
            // Process sequentially to manage memory/rate-limits
            for (const file of req.files) {
                try {
                    if (file.mimetype === 'application/pdf') {
                        // PDF -> RAG (Too big for prompt)
                        const pdfData = await pdfParse(file.buffer);
                        rawRagText += `\n--- SOURCE: ${file.originalname} ---\n${pdfData.text}\n`;
                    } 
                    else if (file.mimetype.startsWith('image/')) {
                        // IMAGE -> System Prompt (Summaries are small enough)
                        const desc = await analyzeImage(file.buffer, file.mimetype);
                        systemContext += `\n\n[IMAGE CONTEXT: ${file.originalname}]\n${desc}`;
                    }
                    else if (file.mimetype === 'text/plain') {
                        // TEXT -> RAG
                        const textData = file.buffer.toString('utf-8');
                        rawRagText += `\n--- SOURCE: ${file.originalname} ---\n${textData}\n`;
                    }
                } catch (fileErr) {
                    console.error(`Error processing ${file.originalname}:`, fileErr.message);
                    systemContext += `\n[System: Failed to read file ${file.originalname}]`;
                }
            }
        }

        // D. Save Conversation to DB
        const newConvo = new Conversation({
            userId: req.user.userId,
            title: title,
            systemContext: systemContext, 
            messages: []
        });
        await newConvo.save();

        // E. Ingest into RAG (Vector DB)
        // Only if we actually have large text content
        if (rawRagText.length > 50) {
            // We await this so the user can ask questions immediately after creation
            await RagService.ingestText(newConvo._id, rawRagText);
        }

        res.json(newConvo);

    } catch (err) { 
        console.error("Create Conversation Error:", err);
        res.status(500).json({ error: "Failed to create conversation" }); 
    }
});

// ============================================================================
// 3. GET SINGLE CONVERSATION
// ============================================================================
router.get('/:id', authenticate, async (req, res) => {
    try {
        const convo = await Conversation.findOne({ _id: req.params.id, userId: req.user.userId });
        if(!convo) return res.status(404).json({error: "Not found"});
        res.json(convo);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// ============================================================================
// 4. SEND MESSAGE (RAG Retrieval -> LLM)
// ============================================================================
router.post('/:id/message', authenticate, async (req, res) => {
    try {
        const convo = await Conversation.findOne({ _id: req.params.id, userId: req.user.userId });
        if(!convo) return res.status(404).json({error: "Chat not found"});

        const userMsg = req.body.message;
        const customKey = req.body.customKey;

        // A. RAG Retrieval
        // "Find relevant text chunks from the ingested PDFs/Docs for this query"
        const retrievedContext = await RagService.retrieveContext(convo._id, userMsg);
        
        console.log(`[RAG] Retrieved context length: ${retrievedContext.length} chars`);

        // B. Construct Dynamic System Prompt
        // Base Context (Image summaries) + RAG Context (PDF snippets)
        const dynamicSystemPrompt = `
            ${convo.systemContext}

            ${retrievedContext ? `
            === RELEVANT DOCUMENT EXCERPTS ===
            The following text was retrieved from the user's uploaded files. 
            Use this to answer the question accurately.
            ----------------------------------
            ${retrievedContext}
            ----------------------------------
            ` : ""}
            
            Answer the user's latest message based on the context above.
        `;

        // C. Prepare Message History (Last 6 messages to save tokens)
        const messagesForAI = [
            { role: "system", content: dynamicSystemPrompt },
            ...convo.messages.slice(-6).map(m => ({ role: m.role, content: m.content })),
            { role: "user", content: userMsg }
        ];

        // D. Select API Key
        let apiKey = process.env.GROQ_POOL?.split(',')[0];
        if (customKey && customKey.startsWith("gsk_")) apiKey = customKey;

        if (!apiKey) return res.status(500).json({ error: "Server Configuration Error: No API Key" });

        // E. Call Groq
        const groqRes = await axios.post('https://api.groq.com/openai/v1/chat/completions', {
             model: "llama-3.3-70b-versatile", // Powerful model for RAG
             messages: messagesForAI,
             temperature: 0.6 // Slightly lower temperature for factual RAG answers
        }, { headers: { Authorization: `Bearer ${apiKey}` } });

        const botReply = groqRes.data.choices[0].message.content;

        // F. Save & Return
        convo.messages.push({ role: 'user', content: userMsg });
        convo.messages.push({ role: 'assistant', content: botReply });
        await convo.save();

        res.json({ role: 'assistant', content: botReply });

    } catch (err) {
        console.error("Chat Error:", err.response?.data || err.message);
        res.status(500).json({ error: "Failed to generate response" });
    }
});

// ============================================================================
// 5. DELETE CONVERSATION
// ============================================================================
router.delete('/:id', authenticate, async (req, res) => {
    try {
        // Delete Conversation
        await Conversation.findOneAndDelete({ _id: req.params.id, userId: req.user.userId });
        
        // TODO: Ideally, delete associated RAG chunks from 'contextchunks' collection to save space
        await ContextChunk.deleteMany({ conversationId: req.params.id });
        
        res.json({ success: true });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;