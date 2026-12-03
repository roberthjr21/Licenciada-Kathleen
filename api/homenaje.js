import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import sharp from 'sharp';
import {privateAlbum} from '../lib/vercel-store.js';
import {newVisitor, visitor} from '../lib/vercel-session.js';

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const uuidPattern = new RegExp('^' + uuid + '$');
const photoPath = new RegExp('^/api/fotos/(' + uuid + ')(/descargar)?$');
const maxBody = 1_004_096;
const encoder = new TextEncoder();
const common = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin'
};

const imageLimit = 750_000;
const cssType = 'text/css; charset=utf-8';
const jsType = 'text/javascript; charset=utf-8';
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/estilos.css', ['estilos.css', cssType]],
  ['/homenaje.js', ['homenaje.js', jsType]],
  ['/album.js', ['album.js', jsType]],
  ['/fonts/cormorant.woff2', ['fonts/cormorant.woff2', 'font/woff2']],
  ['/fonts/dm-sans.woff2', ['fonts/dm-sans.woff2', 'font/woff2']]
]);
const originals = [
  "19ed60a7-7779-4c08-ac06-29ef51fe9506.jpeg",
  "1a0d1f45-c8ba-48d6-9845-ab7ef4de36a4.jpeg",
  "3eab5aad-c96f-42c3-add7-1b32935e0061.png",
  "4b7a71e1-c676-4855-be1d-349b3e5e49e3.jpeg",
  "5207c577-86f5-4ef5-9b56-6932ebd0a4a6.jpeg",
  "5b454aae-764b-4c32-8acb-75753d046d72.jpeg",
  "FB_IMG_1615839269769.jpg",
  "IMG_20220103_165254.jpg",
  "IMG_20251021_063217.jpg",
  "USUARIO - 20160112_094938 (1).jpg",
  "b62f080f-ff93-4eaa-b54b-ff5ac1faf1b0.jpeg",
  "d0cdd536-0c04-463b-b767-25c034d51317.jpeg",
  "phoneImageCapture1772699669930.jpg"
];
originals.forEach((file, index) => {
  const name = 'recuerdo-' + String(index + 1).padStart(2, '0') + '.webp';
  files.set('/media/' + name, ['fotos/' + file, 'image/webp']);
});

const familyPhotos = new Map();
function assetBytes(file, type) {
  if (type !== 'image/webp') return readFile(resolve(file));
  if (!familyPhotos.has(file)) {
    const pending = sharp(resolve(file), {limitInputPixels: 8_000_000}).autoOrient()
      .resize({width: 1180, height: 1180, fit: 'inside', withoutEnlargement: true})
      .webp({quality: 85}).toBuffer().catch(error => {
        familyPhotos.delete(file);
        throw error;
      });
    familyPhotos.set(file, pending);
  }
  return familyPhotos.get(file);
}

function reply(body, status, headers) {
  return new Response(body, {status, headers: {...common, ...headers}});
}

function json(value, status = 200, headers) {
  return reply(JSON.stringify(value), status, {'Content-Type': 'application/json; charset=utf-8', ...headers});
}

function error(status, message, headers) {
  return json({error: message}, status, headers);
}

async function readBody(request) {
  const length = Number(request.headers.get('content-length'));
  if (!request.body || length > maxBody) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let bytesRead = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maxBody) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(bytesRead);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function events(store, owner, signal) {
  let timer;
  let refreshes = 0;
  let revision = -1;
  let etag;
  let stopped = false;
  let halt;
  const stream = new ReadableStream({
    start(controller) {
      halt = () => {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', halt);
        controller.close();
      };
      signal.addEventListener('abort', halt, {once: true});
      async function send() {
        try {
          // Rotate connections periodically so a disconnected tab cannot leave
          // a permanently running loop at the edge.
          if (stopped || signal.aborted || refreshes++ >= 7) return halt();
          const next = await store.snapshot(owner, etag);
          etag = next.etag;
          const album = next.data;
          if (stopped) return;
          if (album && album.revision !== revision) {
            revision = album.revision;
            controller.enqueue(encoder.encode('event: album\ndata: ' + JSON.stringify(album) + '\n\n'));
          } else {
            controller.enqueue(encoder.encode(': conectado\n\n'));
          }
          timer = setTimeout(send, 3000);
        } catch {
          halt();
        }
      }
      controller.enqueue(encoder.encode('retry: 1000\n\n'));
      void send();
    },
    cancel() {
      stopped = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', halt);
    }
  });
  return reply(stream, 200, {'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store, no-transform'});
}

function sameOrigin(request, url) {
  return request.headers.get('origin') === url.origin &&
    !['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site'));
}

export async function normalizeJpeg(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0 || encoded.length > 1_000_000 ||
      encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  try {
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > imageLimit || bytes[0] !== 255 || bytes[1] !== 216) return null;
    const input = sharp(bytes, {limitInputPixels: 1_440_000, failOn: 'warning'});
    const meta = await input.metadata();
    if (meta.format !== 'jpeg' || meta.width > 1200 || meta.height > 1200) return null;
    const jpeg = await input.autoOrient().jpeg({quality: 81}).toBuffer();
    return jpeg.length <= imageLimit ? jpeg : null;
  } catch {
    return null;
  }
}

async function upload(request, store, owner) {
  if (request.headers.get('content-type') !== 'application/json') return error(415, 'Formato de envío inválido.');
  const input = await readBody(request);
  if (!input || typeof input.id !== 'string' || !uuidPattern.test(input.id) ||
      typeof input.caption !== 'string' || input.caption.length > 160) {
    return error(400, 'Revisa el archivo y el mensaje. El mensaje admite hasta 160 caracteres.');
  }
  const createdAt = Date.now();
  const reserved = await store.reserve(owner, input.id, createdAt);
  if (reserved.photo) return json(reserved.photo);
  if (reserved.blocked) return error(409, 'La foto no se puede compartir en este momento.');
  if (reserved.retryAfter) {
    return error(429, 'Alcanzaste el límite de subidas. Intenta de nuevo en unos minutos.', {'Retry-After': String(reserved.retryAfter)});
  }
  const jpeg = await normalizeJpeg(input.foto);
  if (!jpeg) return error(422, 'No pudimos procesar esta foto. Elige otra imagen.');
  const result = await store.add({
    id: input.id, owner, caption: input.caption.trim(), createdAt, path: store.imagePath(randomUUID())
  }, jpeg);
  return result.photo ? json(result.photo, result.created ? 201 : 200) :
    error(409, 'Se alcanzó el límite de fotos del álbum o de tu sesión.');
}

function pathnameFrom(url) {
  if (url.pathname === '/api/homenaje') return url.searchParams.get('__homenaje_path');
  return url.pathname === '/index.html' ? '/' : url.pathname;
}

function deploymentHost(url, env) {
  if (url.protocol !== 'https:') return false;
  const hosts = [env.VERCEL_URL, env.VERCEL_BRANCH_URL];
  if (env.VERCEL_ENV === 'production') hosts.push(env.VERCEL_PROJECT_PRODUCTION_URL);
  else if (env.VERCEL_ENV !== 'preview') return false;
  return hosts.includes(url.host);
}

export function createHomenaje(env, makeAlbum = privateAlbum) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      // Vercel Authentication covers all deployments, including the QR domain.
      if (!deploymentHost(url, env)) return error(404, 'Vista no disponible.');
      const token = env.KATHLEEN_READ_WRITE_TOKEN;
      if (!token) return error(503, 'El álbum privado no está configurado.');
      const owner = visitor(request, token);
      const pathname = pathnameFrom(url);
      const {method} = request;
      if ((method === 'POST' || method === 'DELETE') && !sameOrigin(request, url)) {
        return error(403, 'Solicitud de otro sitio bloqueada.');
      }

      try {
        const path = files.get(pathname);
        if (path && (method === 'GET' || method === 'HEAD')) {
          // The signed cookie identifies a browser profile for photo ownership.
          if (pathname !== '/' && !owner) return error(401, 'Abre primero el homenaje en esta ventana.');
          const [file, type] = path;
          const headers = {'Content-Type': type};
          if (pathname === '/' && method === 'GET' && !owner) headers['Set-Cookie'] = newVisitor(token);
          const bytes = method === 'HEAD' ? null : await assetBytes(file, type);
          return reply(bytes, 200, headers);
        }
        if (!owner) return error(401, 'Abre primero el homenaje en esta ventana.');
        const store = makeAlbum(token, env.VERCEL_ENV);
        if (pathname === '/api/fotos') {
          if (method === 'GET') return json((await store.snapshot(owner)).data);
          if (method === 'POST') return await upload(request, store, owner);
          return error(405, 'Método no disponible.', {'Allow': 'GET, POST'});
        }
        if (pathname === '/api/fotos/eventos' && method === 'GET') return events(store, owner, request.signal);
        const match = pathname && photoPath.exec(pathname);
        if (!match) return error(404, 'Página no encontrada.');
        const [, id, download] = match;
        if (method === 'DELETE' && !download) {
          return await store.remove(id, owner) ? reply(null, 204) : error(404, 'La foto no está disponible para eliminar.');
        }
        if (method === 'GET' || method === 'HEAD') {
          const photo = await store.photo(id);
          if (!photo?.stream) return error(404, 'Foto no disponible.');
          const headers = {'Content-Type': 'image/jpeg'};
          if (download) headers['Content-Disposition'] = 'attachment; filename="recuerdo-kathleen.jpg"';
          if (method === 'HEAD') await photo.stream.cancel();
          return reply(method === 'HEAD' ? null : photo.stream, 200, headers);
        }
        return error(405, 'Método no disponible.');
      } catch (failure) {
        console.error('Album operation failed', method, failure.name);
        return error(503, 'El álbum está temporalmente fuera de servicio.');
      }
    }
  };
}

export default createHomenaje(process.env);
