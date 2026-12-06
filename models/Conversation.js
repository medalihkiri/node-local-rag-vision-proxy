const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
    role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
    content: { type: String, required: true },
    timestamp: { type: Date, default: Date.now }
});

const conversationSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, default: "New Conversation" },
    // This stores the "Personalized Context" (Analyzed doc/image/text)
    systemContext: { type: String, default: "You are a helpful assistant." }, 
    messages: [messageSchema],
    updatedAt: { type: Date, default: Date.now }
});

// Update timestamp on save
conversationSchema.pre('save', function(next) {
    this.updatedAt = Date.now();
    next();
});

module.exports = mongoose.model('Conversation', conversationSchema);