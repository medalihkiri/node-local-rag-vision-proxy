global.DOMMatrix = require('dommatrix');
require('dotenv/config');

const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const mongoose = require('mongoose');

const conversationRoutes = require('./routes/conversations');
const llmRoutes = require('./routes/llm');

const app = express();

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(morgan('tiny'));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', dbReadyState: mongoose.connection.readyState });
});

app.use('/api/conversations', conversationRoutes);
app.use('/api/llm', llmRoutes);

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/rag_proxy';
const PORT = process.env.PORT || 3000;

mongoose
  .connect(MONGODB_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
  })
  .then(() => {
    console.log('Connected to MongoDB');
    app.listen(PORT, () => {
      console.log(`Server listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message);
    process.exit(1);
  });
