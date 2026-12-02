import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';

const key = '__Host-kathleen';
const lifetime = 180 * 24 * 60 * 60;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function sign(payload, token) {
  return createHmac('sha256', token).update('kathleen-vercel-preview-session:' + payload).digest('base64url');
}

export function visitor(request, token, now = Date.now()) {
  const encoded = request.headers.get('cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(key + '='))?.slice(key.length + 1);
  const [id, expires, signature, extra] = encoded?.split('.') ?? [];
  if (!uuid.test(id) || !/^\d{10}$/.test(expires) || Number(expires) <= now / 1000 ||
      !/^[A-Za-z0-9_-]{43}$/.test(signature) || extra !== undefined) return null;
  const expected = sign(id + '.' + expires, token);
  return timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) ? id : null;
}

export function newVisitor(token, now = Date.now()) {
  const id = randomUUID();
  const payload = id + '.' + (Math.floor(now / 1000) + lifetime);
  return key + '=' + payload + '.' + sign(payload, token) + '; Path=/; Max-Age=' + lifetime + '; HttpOnly; Secure; SameSite=Lax';
}
