import type { RequestHandler } from 'express';

// Minimal, safe HTTP security headers applied to every response.
//
// These headers are deliberately conservative so they cannot break the SPA,
// Vite-served assets, browser media recording, SSE event streams, or PDF
// downloads. A full Content-Security-Policy is intentionally omitted: it is
// deployment-specific and too risky to introduce without per-page testing.
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
};
