export const WORKSPACE_BYTES = 2_000_000;

export const securityHeaders = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store',
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requestUrl(req, origins, requireOrigin = false) {
  const host = req.headers.host?.toLowerCase();
  const origin = origins.find(value => new URL(value).host === host);
  if (!origin || (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (requireOrigin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site' && requireOrigin) {
    throw new HttpError(403, 'Origin or host not allowed.');
  }
  if (typeof req.url !== 'string' || !/^\/(?![\/\\])/.test(req.url) || req.url.includes('\\')) {
    throw new HttpError(400, 'Invalid request URL.');
  }
  return new URL(req.url, origin);
}

export async function readJson(req, limit = WORKSPACE_BYTES) {
  const reject = (status, message) => {
    req.resume?.();
    throw new HttpError(status, message);
  };
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    reject(415, 'Use application/json.');
  }
  if (Number(req.headers['content-length']) > limit) reject(413, 'Request too large.');
  const chunks = [];
  let size = 0;
  const stream = req.iterator ? req.iterator({destroyOnReturn:false}) : req;
  for await (const chunk of stream) {
    if (!(chunk instanceof Uint8Array)) reject(400, 'Expected raw request bytes.');
    size += chunk.byteLength;
    if (size > limit) reject(413, 'Request too large.');
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(chunks, size)));
  } catch {
    throw new HttpError(400, 'Invalid UTF-8 JSON.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected a JSON object.');
  return value;
}

export function sendJson(res, status, value) {
  res.writeHead(status, {...securityHeaders, 'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}
