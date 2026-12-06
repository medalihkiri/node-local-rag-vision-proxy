const jwt = require('jsonwebtoken');

/**
 * Verifies a Bearer JWT or, when DISABLE_AUTH=true, injects a synthetic dev userId
 * so local RAG/Vision testing works without setting up an external auth service.
 */
function authenticate(req, res, next) {
  if (process.env.DISABLE_AUTH === 'true') {
    req.user = { userId: process.env.DEV_USER_ID || '000000000000000000000001' };
    return next();
  }

  const header = req.header('Authorization');
  const token = header && header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) {
    return res.status(401).json({ error: 'Authorization Bearer token required' });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({ error: 'Server misconfiguration: JWT_SECRET not set' });
  }

  try {
    const decoded = jwt.verify(token, secret);
    req.user = { userId: decoded.userId || decoded.id || decoded.sub };
    if (!req.user.userId) {
      return res.status(401).json({ error: 'Token payload missing user identifier' });
    }
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

module.exports = { authenticate };
