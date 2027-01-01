// Local preview with in-memory storage: node dev/server.js
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { makeHandler } from '../lib/handler.js';

let saved = null; let version = 0;
const wait = () => new Promise((r) => setTimeout(r, 15));
const api = makeHandler({
  async read() { await wait(); return saved && structuredClone(saved); },
  async write(state, tag) { await wait(); if (saved?.tag !== tag) return false; saved = { state, tag: `v${version += 1}` }; return true; },
});
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', png: 'image/png' };

http.createServer(async (req, res) => {
  if (req.url === '/api/calendar') {
    const chunks = []; for await (const c of req) chunks.push(c);
    const reply = await api[req.method](new Request('http://x/', { method: req.method, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(reply.status, Object.fromEntries(reply.headers)); res.end(await reply.text()); return;
  }
  const name = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (!/^[a-z-]+\.(html|css|js|png)$/.test(name)) { res.writeHead(404); res.end(); return; }
  try {
    const body = await readFile(new URL(`../public/${name}`, import.meta.url));
    res.writeHead(200, { 'Content-Type': types[name.split('.')[1]] }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(4300, () => console.log('http://localhost:4300'));
