import { chromium } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = '/home/user/trolleybus-sim/dist';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (!rel.startsWith('/repo/')) { res.writeHead(404); return res.end(); }
  rel = rel.replace('/repo/', '/');
  let file = path.join(root, rel);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(4999, r));
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 900, height: 500 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
await page.goto('http://127.0.0.1:4999/repo/', { waitUntil: 'networkidle' });
await page.waitForSelector('#menuScreen:not(.hidden)', { timeout: 45000 });
console.log('MENU_OK', (await page.locator('.hero-panel h1').innerText()).replace(/\n/g, ' '));
await page.locator('.menu-buttons [data-action="start"]').click();
await page.waitForSelector('#hud:not(.hidden)', { timeout: 8000 });
await page.waitForTimeout(2500);
console.log('GAME', await page.evaluate(() => ({ speed: document.querySelector('#speedValue').textContent, power: document.querySelector('#powerState').textContent, nextStop: document.querySelector('#nextStop').textContent, air: document.querySelector('#airValue').textContent })));
console.log('SW', await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope)));
console.log('ERRORS', errors.slice(0, 5), errors.length);
await browser.close();
server.close();
