'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { SiteUpdater, isNewer } = require('../src/site-update');

test('isNewer compares semantic release tags', () => {
  assert.equal(isNewer('v1.7.0', 'v1.6.0'), true);
  assert.equal(isNewer('v1.6.1', 'v1.6.0'), true);
  assert.equal(isNewer('v1.6.0', 'v1.6.0'), false);
  assert.equal(isNewer('v1.5.9', 'v1.6.0'), false);
  assert.equal(isNewer('1.10.0', 'v1.9.9'), true);
});

test('site updater downloads and activates a newer GitHub source release', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'posewear-site-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const bundled = path.join(root, 'vendor', 'src');
  const userData = path.join(root, 'userData');
  fs.mkdirSync(bundled, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  for (const name of ['index.html', 'app.js', 'style.css']) {
    fs.writeFileSync(path.join(bundled, name), `bundled ${name}`);
  }
  fs.writeFileSync(
    path.join(root, 'vendor', 'site-meta.json'),
    JSON.stringify({ tag: 'v1.6.0' }),
  );

  const zip = new AdmZip();
  zip.addFile('atuizz-posewear-abc/src/index.html', Buffer.from('<html>v1.7.0</html>'));
  zip.addFile('atuizz-posewear-abc/src/app.js', Buffer.from('console.log("v1.7.0")'));
  zip.addFile('atuizz-posewear-abc/src/style.css', Buffer.from('body{}'));
  zip.addFile('atuizz-posewear-abc/src/new-feature.js', Buffer.from('export default 1'));
  const zipFile = path.join(root, 'release.zip');
  zip.writeZip(zipFile);

  let origin = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/latest') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: 'v1.7.0',
          zipball_url: `${origin}/release.zip`,
          html_url: 'https://github.com/atuizz/posewear/releases/tag/v1.7.0',
          body: 'test release',
          published_at: '2026-12-07T00:00:00Z',
        }),
      );
      return;
    }
    if (req.url === '/release.zip') {
      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-length': String(fs.statSync(zipFile).size),
      });
      fs.createReadStream(zipFile).pipe(res);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  t.after(() => server.close());

  const updater = new SiteUpdater({
    userDataDir: userData,
    bundledDir: bundled,
    apiUrl: `${origin}/latest`,
  });

  assert.equal(updater.activeSite().tag, 'v1.6.0');
  assert.equal(updater.activeSite().bundled, true);

  const checked = await updater.check();
  assert.equal(checked.status, 'available');
  assert.equal(checked.latestTag, 'v1.7.0');

  const applied = await updater.apply();
  assert.equal(applied.status, 'updated', applied.message);

  const active = updater.activeSite();
  assert.equal(active.tag, 'v1.7.0');
  assert.equal(active.bundled, false);
  assert.equal(
    fs.readFileSync(path.join(active.root, 'new-feature.js'), 'utf8'),
    'export default 1',
  );
  assert.match(fs.readFileSync(path.join(active.root, 'index.html'), 'utf8'), /v1\.7\.0/);

  const again = await updater.check();
  assert.equal(again.status, 'up-to-date');

  updater.reset();
  assert.equal(updater.activeSite().bundled, true);
});
