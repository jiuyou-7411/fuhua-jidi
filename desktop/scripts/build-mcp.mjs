import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild');

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(desktop, '..');
const entry = path.join(repo, 'mcp', 'server.mjs');
const target = path.join(desktop, 'vendor', 'mcp', 'server.mjs');

if (!fs.existsSync(entry)) throw new Error(`缺少 MCP 入口：${entry}`);
fs.mkdirSync(path.dirname(target), { recursive: true });

const result = await esbuild.build({
  entryPoints: [entry],
  outfile: target,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: false,
  legalComments: 'none',
  banner: {
    js: '// 孵化基地 MCP server (bundled, do not edit)',
  },
  logLevel: 'warning',
});

if (result.errors.length) process.exitCode = 1;
console.log(`mcp server bundled: ${target} (${fs.statSync(target).size} bytes)`);
