import crypto from 'node:crypto';

export function requestIdMiddleware(req, res, next) {
  const existingId = req.get('x-request-id');
  const valid = typeof existingId === 'string' && existingId.length > 0 && existingId.length <= 64
    && !/[^A-Za-z0-9._-]/.test(existingId);
  const requestId = valid ? existingId : crypto.randomUUID();

  req.id = requestId;
  res.setHeader('X-Request-ID', requestId);
  next();
}
