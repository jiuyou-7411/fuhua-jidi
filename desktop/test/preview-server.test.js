'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const desktop = path.resolve(__dirname, '..');
const vendor = path.join(desktop, 'vendor');

async function startServer() {
  const { createPreviewServer } = await import(
    pathToFileURL(path.join(vendor, 'scripts', 'preview.mjs')).href
  );
  const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'posewear-cache-'));
  const server = createPreviewServer({
    root: path.join(vendor, 'src'),
    stagedPages: path.join(vendor, 'dist'),
    catalogDir: path.join(vendor, 'catalog'),
    cacheDir,
    port: 0,
    env: { POSEWEAR_CATALOG_URL: 'http://127.0.0.1:9/' },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { server, origin };
}

test('bundled catalogs are served when the network is unavailable', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/poses.json`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    const items = Array.isArray(payload) ? payload : payload.items;
    assert.ok(Array.isArray(items) && items.length > 0);
  } finally {
    server.close();
  }
});

test('unknown page falls back to the local 404 document', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/missing-page`, {
      headers: { accept: 'text/html' },
    });
    assert.equal(response.status, 404);
    assert.match(await response.text(), /页面不存在/);
  } finally {
    server.close();
  }
});

test('loopback gateway relay forwards GET requests with auth headers', async () => {
  const http = require('node:http');
  const upstream = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ auth: req.headers.authorization || '', data: [{ id: 'probe-model' }] }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const { server, origin } = await startServer();
  try {
    const target = `http://127.0.0.1:${upstream.address().port}/v1/models`;
    const response = await fetch(`${origin}/api/local-gateway`, {
      headers: { 'x-local-gateway': '1', 'x-target-url': target, authorization: 'Bearer test-key' },
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.auth, 'Bearer test-key');
    assert.equal(payload.data[0].id, 'probe-model');
  } finally {
    server.close();
    upstream.close();
  }
});

test('loopback gateway relay rejects requests without the custom header', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/api/local-gateway`, {
      headers: { 'x-target-url': 'http://127.0.0.1:3425/v1/models' },
    });
    assert.equal(response.status, 403);
  } finally {
    server.close();
  }
});

test('loopback gateway relay refuses non-loopback targets', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/api/local-gateway`, {
      headers: { 'x-local-gateway': '1', 'x-target-url': 'https://example.com/v1/models' },
    });
    assert.equal(response.status, 403);
  } finally {
    server.close();
  }
});

test('loopback gateway relay reports 502 when the port is closed', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/api/local-gateway`, {
      headers: { 'x-local-gateway': '1', 'x-target-url': 'http://127.0.0.1:9/v1/models' },
    });
    assert.equal(response.status, 502);
  } finally {
    server.close();
  }
});

test('gateway probe endpoint requires the custom header', async () => {
  const { server, origin } = await startServer();
  try {
    const response = await fetch(`${origin}/api/local-gateway/probe`);
    assert.equal(response.status, 403);
  } finally {
    server.close();
  }
});

test('loopback gateway relay forwards multipart POST bodies', async () => {
  const http = require('node:http');
  let received = null;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received = { method: req.method, type: req.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const { server, origin } = await startServer();
  try {
    const target = `http://127.0.0.1:${upstream.address().port}/v1/images/edits`;
    const form = new FormData();
    form.set('model', 'gpt-image-1');
    form.set('prompt', 'test prompt');
    form.set('size', '2048x2048');
    form.set('image[]', new Blob([Buffer.from('fake-jpeg')], { type: 'image/jpeg' }), 'ref-1.jpg');
    const response = await fetch(`${origin}/api/local-gateway`, {
      method: 'POST',
      headers: { 'x-local-gateway': '1', 'x-target-url': target, authorization: 'Bearer test-key' },
      body: form,
    });
    assert.equal(response.status, 200);
    assert.equal(received.method, 'POST');
    assert.match(received.type, /^multipart\/form-data/);
    assert.match(received.body, /name="size"/);
    assert.match(received.body, /2048x2048/);
    assert.match(received.body, /fake-jpeg/);
  } finally {
    server.close();
    upstream.close();
  }
});
