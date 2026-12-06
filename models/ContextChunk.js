const mongoose = require('mongoose');

const contextChunkSchema = new mongoose.Schema({
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
    text: { type: String, required: true },
    // 384 numbers representing the "meaning" of the text
    embedding: { type: [Number], required: true } 
});

module.exports = mongoose.model('ContextChunk', contextChunkSchema);