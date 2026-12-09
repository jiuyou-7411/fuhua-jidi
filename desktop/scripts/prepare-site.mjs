import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { catalogIndex, catalogNames, publishedSite, readCatalog } from '../../scripts/catalog-source.mjs';

const require = createRequire(import.meta.url);
const { customizeSite } = require('../src/customize-site.js');

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(desktop, '..');
const vendor = path.join(desktop, 'vendor');

function copyFile(relative, target) {
  const source = path.join(repo, relative);
  if (!fs.existsSync(source)) throw new Error(`缺少源码文件：${source}`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

fs.rmSync(vendor, { recursive: true, force: true });
fs.mkdirSync(vendor, { recursive: true });

fs.cpSync(path.join(repo, 'src'), path.join(vendor, 'src'), { recursive: true });
customizeSite(path.join(vendor, 'src'));

for (const name of ['preview.mjs', 'catalog-source.mjs', 'local-engine.mjs']) {
  copyFile(path.join('scripts', name), path.join(vendor, 'scripts', name));
}
copyFile(path.join('functions', 'api', 'proxy.js'), path.join(vendor, 'functions', 'api', 'proxy.js'));

function repoTag() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
    if (pkg.version) return `v${pkg.version}`;
  } catch {
    // 继续回退到 git / CHANGELOG
  }
  try {
    return execSync('git describe --tags --always', { cwd: repo, encoding: 'utf8' }).trim();
  } catch {
    try {
      const changelog = fs.readFileSync(path.join(repo, 'CHANGELOG.md'), 'utf8');
      return changelog.match(/v\d+\.\d+\.\d+/)?.[0] || 'v0.0.0';
    } catch {
      return 'v0.0.0';
    }
  }
}

fs.writeFileSync(
  path.join(vendor, 'site-meta.json'),
  `${JSON.stringify({ tag: repoTag(), builtAt: new Date().toISOString() }, null, 2)}\n`,
  'utf8',
);

const catalogCache = path.join(desktop, '.cache', 'catalog');
const catalogBundle = path.join(vendor, 'catalog');
fs.mkdirSync(catalogCache, { recursive: true });
fs.mkdirSync(catalogBundle, { recursive: true });

async function bundleCatalogs() {
  let fetched = 0;
  try {
    const index = await catalogIndex(publishedSite);
    for (const name of catalogNames) {
      const { text } = await readCatalog(index, name);
      fs.writeFileSync(path.join(catalogCache, `${name}.json`), text);
      fetched += 1;
    }
    console.log(`catalog bundle refreshed: ${fetched} files from ${publishedSite}`);
  } catch (error) {
    console.warn(`catalog refresh skipped: ${error.message}`);
  }

  let copied = 0;
  for (const name of catalogNames) {
    const source = path.join(catalogCache, `${name}.json`);
    if (!fs.existsSync(source)) continue;
    fs.copyFileSync(source, path.join(catalogBundle, `${name}.json`));
    copied += 1;
  }
  if (copied !== catalogNames.length) {
    console.warn(`catalog bundle incomplete: ${copied}/${catalogNames.length}（首次启动仍可在线拉取）`);
  } else {
    console.log(`catalog bundle staged: ${copied} files`);
  }
}

function writeLocal404() {
  const dist = path.join(vendor, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, '404.html'), `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>页面不存在 · 孵化基地</title>
<style>body{font:16px/1.7 system-ui,-apple-system,"Microsoft YaHei",sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#fff;color:#1a1a1a}
main{text-align:center;padding:32px}a{color:#ff2442;text-decoration:none;font-weight:600}</style>
<main><h1>页面不存在</h1><p>这个地址没有对应的本地页面。</p><p><a href="/">回到姿势库</a></p></main></html>
`, 'utf8');
}

await bundleCatalogs();
writeLocal404();

await import('./build-mcp.mjs');

const files = fs
  .readdirSync(path.join(vendor, 'src'))
  .filter((name) => fs.statSync(path.join(vendor, 'src', name)).isFile()).length;
console.log(`site sources staged: ${vendor} (${files} files in src)`);
