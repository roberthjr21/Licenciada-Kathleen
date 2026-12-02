import {mkdir, writeFile} from 'node:fs/promises';

if (process.env.VERCEL && process.env.VERCEL_ENV !== 'preview') {
  throw new Error('Este rediseño se despliega solo en el entorno Preview de Vercel.');
}
await mkdir('dist', {recursive: true});
await writeFile('dist/robots.txt', 'User-agent: *\nDisallow: /\n');
