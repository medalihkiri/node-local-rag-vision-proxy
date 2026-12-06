const express = require('express');
const router = express.Router();
const axios = require('axios');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('../middleware/auth'); // Use your existing auth middleware

// 1. Load Keys from Environment
// In .env file add: GROQ_POOL=gsk_key1,gsk_key2,gsk_key3
const GROQ_KEYS = process.env.GROQ_POOL ? process.env.GROQ_POOL.split(',') : [];
let keyIndex = 0;

// 2. Rate Limiter (Prevent abuse of your free pool)
const limiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 10, // Limit each IP to 10 requests per minute
    message: { error: "Rate limit exceeded. Please wait or use Custom Key." }
});

router.post('/chat-proxy', authenticate, limiter, async (req, res) => {
    if (GROQ_KEYS.length === 0) return res.status(500).json({ error: "Server Configuration Error: No Keys" });

    // 3. Round Robin Key Rotation
    const currentKey = GROQ_KEYS[keyIndex];
    keyIndex = (keyIndex + 1) % GROQ_KEYS.length;

    let incomingHistory = req.body.history || [];
    const userMessage = req.body.message;

    // 4. Sanitize & Truncate (Security)
    // Keep last 10 messages, limit length to prevent token exhaustion
    const sanitizedHistory = incomingHistory.slice(-10).map(msg => ({
        // FORCE roles to be only 'user' or 'assistant'. 
        // This prevents 'system' injection attacks from the client.
        role: (msg.role === 'assistant') ? 'assistant' : 'user',
        
        // TRUNCATE content. 
        // Prevent users from sending 10,000 character strings to burn your tokens.
        content: typeof msg.content === 'string' ? msg.content.substring(0, 1000) : ""
    }));

    // Add User Message manually to ensure it's last
    if (userMessage) {
        sanitizedHistory.push({ 
            role: "user", 
            content: userMessage.substring(0, 1000) 
        });
    }

    // --- FINAL PROMPT ASSEMBLY ---
    const finalMessages = [
        // The System Prompt is controlled ONLY by the server (YOU)
        { role: "system", content: "You are a helpful, witty game assistant. Keep answers short." },
        
        // The Safe History + Current Message
        ...sanitizedHistory 
    ];

    try {
        const response = await axios.post(
            'https://api.groq.com/openai/v1/chat/completions',
            {
                model: "llama-3.3-70b-versatile",
                messages: finalMessages,
                max_tokens: 200,
                temperature: 0.7
            },
            {
                headers: { 
                    'Authorization': `Bearer ${currentKey}`,
                    'Content-Type': 'application/json' 
                },
                timeout: 8000 // 8s timeout
            }
        );

        res.json({ content: response.data.choices[0].message.content });

    } catch (error) {
        console.error("LLM Error:", error.response?.data || error.message);
        // If 429 (Too Many Requests), client should switch to custom key
        if (error.response?.status === 429) {
             return res.status(429).json({ error: "Server busy. Try Custom Key." });
        }
        res.status(500).json({ error: "Failed to reach AI." });
    }
});

module.exports = router;
// --- END OF FILE routes/llm.js ---