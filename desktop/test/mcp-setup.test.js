'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createSetup, upsertJson, removeJson, upsertToml, removeToml } = require('../src/mcp-setup');

const entry = {
  command: 'C:\\Program Files\\孵化基地\\孵化基地.exe',
  args: ['C:\\app\\vendor\\mcp\\server.mjs'],
  env: { ELECTRON_RUN_AS_NODE: '1', POSEWEAR_CATALOG_DIR: 'C:\\app\\vendor\\catalog' },
};

test('upsertJson keeps other servers and is idempotent', () => {
  const original = JSON.stringify(
    { mcpServers: { 'magpie-memory': { command: 'npx', args: ['magpie'] } } },
    null,
    2,
  );
  const once = upsertJson(original, 'mcpServers', entry);
  const twice = upsertJson(once, 'mcpServers', entry);

  assert.deepEqual(JSON.parse(once), JSON.parse(twice), '重复接入结果应一致');
  const data = JSON.parse(once);
  assert.ok(data.mcpServers['magpie-memory'], '必须保留已有的 magpie-memory');
  assert.equal(data.mcpServers.posewear.command, entry.command);
  assert.equal(data.mcpServers.posewear.args[0], entry.args[0]);
});

test('upsertJson tolerates JSONC comments and trailing commas', () => {
  const original = [
    '{',
    '  // 注释',
    '  "mcpServers": {',
    '    "keep": { "command": "x" },',
    '  },',
    '}',
  ].join('\n');
  const data = JSON.parse(upsertJson(original, 'mcpServers', entry));
  assert.ok(data.mcpServers.keep);
  assert.ok(data.mcpServers.posewear);
});

test('removeJson removes only posewear', () => {
  const text = upsertJson(
    JSON.stringify({ mcpServers: { keep: { command: 'x' } } }),
    'mcpServers',
    entry,
  );
  const result = removeJson(text, 'mcpServers');
  assert.equal(result.removed, true);
  const data = JSON.parse(result.text);
  assert.ok(data.mcpServers.keep);
  assert.equal(data.mcpServers.posewear, undefined);
});

test('removeJson reports nothing removed when absent', () => {
  const text = JSON.stringify({ mcpServers: { keep: { command: 'x' } } });
  const result = removeJson(text, 'mcpServers');
  assert.equal(result.removed, false);
  assert.equal(result.text, text);
});

test('upsertToml preserves unrelated blocks and replaces posewear', () => {
  const original = [
    'model = "gpt-5"',
    '',
    '[mcp_servers.other]',
    'command = "other"',
    'args = []',
    '',
    '[mcp_servers.posewear]',
    'command = "old-node"',
    'args = ["old"]',
    '',
  ].join('\n');
  const once = upsertToml(original, entry);
  const twice = upsertToml(once, entry);

  assert.equal(once, twice, '重复接入结果应一致');
  assert.match(once, /model = "gpt-5"/);
  assert.match(once, /\[mcp_servers\.other\]/);
  assert.doesNotMatch(once, /old-node/);
  assert.match(once, /ELECTRON_RUN_AS_NODE = "1"/);
  assert.equal(once.match(/\[mcp_servers\.posewear\]/g).length, 1, '只应有一个 posewear 块');
});

test('removeToml keeps unrelated blocks and drops the marker', () => {
  const text = upsertToml('[mcp_servers.other]\ncommand = "other"\n', entry);
  const result = removeToml(text);
  assert.equal(result.removed, true);
  assert.match(result.text, /\[mcp_servers\.other\]/);
  assert.doesNotMatch(result.text, /posewear/);
});

test('removeToml returns untouched text when absent', () => {
  const text = '[mcp_servers.other]\ncommand = "other"\n';
  const result = removeToml(text);
  assert.equal(result.removed, false);
  assert.equal(result.text, text);
});

test('createSetup writes, reports and removes a config in a temp home', async (t) => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'posewear-mcp-test-'));
  const previousHome = process.env.HOME;
  const previousProfile = process.env.USERPROFILE;
  const previousAppData = process.env.APPDATA;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.APPDATA = path.join(home, 'AppData', 'Roaming');
  t.after(() => {
    process.env.HOME = previousHome;
    process.env.USERPROFILE = previousProfile;
    process.env.APPDATA = previousAppData;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const serverPath = path.join(home, 'server.mjs');
  fs.writeFileSync(serverPath, '// server', 'utf8');
  const setup = createSetup({ exePath: entry.command, serverPath, catalogDir: '' });

  const cursorFile = path.join(home, '.cursor', 'mcp.json');
  fs.mkdirSync(path.dirname(cursorFile), { recursive: true });
  fs.writeFileSync(
    cursorFile,
    JSON.stringify({ mcpServers: { 'magpie-memory': { command: 'npx' } } }, null, 2),
    'utf8',
  );

  const connected = setup.connect('cursor');
  assert.equal(connected.ok, true);
  const data = JSON.parse(fs.readFileSync(cursorFile, 'utf8'));
  assert.ok(data.mcpServers['magpie-memory']);
  assert.equal(data.mcpServers.posewear.command, entry.command);

  const status = setup.status();
  const cursor = status.targets.find((target) => target.id === 'cursor');
  assert.equal(cursor.configured, true);

  const removed = setup.disconnect('cursor');
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  const after = JSON.parse(fs.readFileSync(cursorFile, 'utf8'));
  assert.ok(after.mcpServers['magpie-memory']);
  assert.equal(after.mcpServers.posewear, undefined);
});
