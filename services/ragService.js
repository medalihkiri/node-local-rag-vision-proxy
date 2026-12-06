const ContextChunk = require('../models/ContextChunk');
const mongoose = require('mongoose');

class RagService {
    static embedder = null;

    // 1. Initialize Local Embedding Model (Free)
    static async getEmbedder() {
        if (!this.embedder) {
            console.log("[RAG] Loading Embedding Model (all-MiniLM-L6-v2)...");
            
            // FIX: Dynamic import for ES Module compatibility in Node.js
            const { pipeline } = await import('@xenova/transformers');
            
            // Load the model
            this.embedder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
        }
        return this.embedder;
    }

    // 2. Generate Vector
    static async generateEmbedding(text) {
        const embedder = await this.getEmbedder();
        const output = await embedder(text, { pooling: 'mean', normalize: true });
        return Array.from(output.data);
    }

    // 3. MANUAL SPLITTER (Node 18 compatible)
    static recursiveSplit(text, chunkSize = 500, chunkOverlap = 50) {
        const chunks = [];
        let startIndex = 0;

        while (startIndex < text.length) {
            let endIndex = startIndex + chunkSize;

            if (endIndex < text.length) {
                let naturalBreak = text.lastIndexOf('\n', endIndex);
                if (naturalBreak === -1 || naturalBreak < startIndex) {
                    naturalBreak = text.lastIndexOf(' ', endIndex);
                }
                if (naturalBreak !== -1 && naturalBreak > startIndex) {
                    endIndex = naturalBreak;
                }
            }

            const chunk = text.substring(startIndex, endIndex).trim();
            if (chunk.length > 0) {
                chunks.push(chunk);
            }

            startIndex = endIndex - chunkOverlap;
            if (startIndex >= endIndex) startIndex = endIndex; 
        }
        return chunks;
    }

    // 4. Ingest: Split & Store
    static async ingestText(conversationId, fullText) {
        if (!fullText || fullText.length < 10) return;

        console.log(`[RAG] Splitting text (${fullText.length} chars)...`);
        
        const textChunks = this.recursiveSplit(fullText, 500, 50);

        console.log(`[RAG] Generating vectors for ${textChunks.length} chunks...`);

        for (const chunkText of textChunks) {
            const vector = await this.generateEmbedding(chunkText);
            
            await ContextChunk.create({
                conversationId: conversationId,
                text: chunkText,
                embedding: vector
            });
        }
        console.log("[RAG] Ingestion Complete.");
    }

    // 5. Retrieve: Search Vector DB
    static async retrieveContext(conversationId, userQuery) {
        try {
            const queryVector = await this.generateEmbedding(userQuery);

            const results = await ContextChunk.aggregate([
                {
                    "$vectorSearch": {
                        "index": "vector_index", // Ensure this index exists in Atlas
                        "path": "embedding",
                        "queryVector": queryVector,
                        "numCandidates": 50, 
                        "limit": 4,          
                        "filter": {
                            "conversationId": { "$eq": new mongoose.Types.ObjectId(conversationId) }
                        }
                    }
                },
                {
                    "$project": {
                        "_id": 0,
                        "text": 1,
                        "score": { "$meta": "vectorSearchScore" }
                    }
                }
            ]);

            return results.map(r => r.text).join("\n\n---\n\n");
        } catch (e) {
            console.error("[RAG Error]", e);
            return "";
        }
    }
}

module.exports = RagService;