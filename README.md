# Node Local RAG & Vision Proxy

Standalone **Node.js / Express** API extracted from [OfficeVerse](https://github.com/medalihkiri/officeverse-platform) that combines:
- **Zero-cost local embeddings** via `@xenova/transformers` (`Xenova/all-MiniLM-L6-v2`, 384 dimensions)
- **Multimodal ingestion** (`pdf-parse` for PDFs into RAG vector chunks + Groq Vision `llama-3.2-11b-vision-preview` image descriptions)
- **MongoDB Atlas `$vectorSearch`** scoped per conversation
- **Rate-limited Groq API key-pool proxy** with round-robin key rotation, history truncation, and system-prompt isolation

---

## Prerequisites
- **Node.js 18+**
- **MongoDB Atlas** cluster with an Atlas Vector Search index named `vector_index` on the `contextchunks` collection:
  ```json
  {
    "fields": [
      {
        "type": "vector",
        "path": "embedding",
        "numDimensions": 384,
        "similarity": "cosine"
      },
      {
        "type": "filter",
        "path": "conversationId"
      }
    ]
  }
  ```
- One or more **Groq API keys** (`GROQ_POOL`)

---

## How to Use

### 1. Install & Configure
```bash
cp .env.example .env
# Add MONGODB_URI and GROQ_POOL (keep DISABLE_AUTH=true for quick local testing)
npm install
npm start
```

### 2. Health Check
```bash
curl http://localhost:3000/health
```

### 3. Create a Conversation with PDF / Image / Text Files
```bash
curl -X POST http://localhost:3000/api/conversations \
  -F "title=Architecture Notes" \
  -F "contextText=You are a concise technical assistant." \
  -F "files=@./sample.pdf" \
  -F "files=@./diagram.png"
```

### 4. Ask a RAG-Grounded Question
```bash
curl -X POST http://localhost:3000/api/conversations/<CONVERSATION_ID>/message \
  -H "Content-Type: application/json" \
  -d '{"message": "Summarize the key steps from the uploaded PDF."}'
```

### 5. Lightweight Stateless Chat Proxy (Key-Pool Rotation)
```bash
curl -X POST http://localhost:3000/api/llm/chat-proxy \
  -H "Content-Type: application/json" \
  -d '{"message": "Explain cosine similarity in two sentences.", "history": []}'
```

> When deploying behind real auth, set `DISABLE_AUTH=false`, provide `JWT_SECRET`, and send `Authorization: Bearer <token>`.
