import {mkdir, writeFile} from 'node:fs/promises';

// Family assets are served by the function behind Vercel Authentication.
await mkdir('dist', {recursive: true});
await writeFile('dist/robots.txt', 'User-agent: *\nDisallow: /\n');
