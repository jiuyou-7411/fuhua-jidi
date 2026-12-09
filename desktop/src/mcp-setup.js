'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER_NAME = 'posewear';
const MARK_START = '# >>> posewear-mcp (managed by 孵化基地) >>>';
const MARK_END = '# <<< posewear-mcp <<<';

function homedir() {
  return os.homedir();
}

function appData() {
  return process.env.APPDATA || path.join(homedir(), 'AppData', 'Roaming');
}

function targets() {
  const home = homedir();
  const roaming = appData();
  return [
    {
      id: 'codex',
      name: 'Codex',
      kind: 'toml',
      file: path.join(home, '.codex', 'config.toml'),
      probe: path.join(home, '.codex'),
    },
    {
      id: 'cursor',
      name: 'Cursor',
      kind: 'json',
      key: 'mcpServers',
      file: path.join(home, '.cursor', 'mcp.json'),
      probe: path.join(home, '.cursor'),
    },
    {
      id: 'vscode',
      name: 'VS Code',
      kind: 'json',
      key: 'servers',
      vscode: true,
      file: path.join(roaming, 'Code', 'User', 'mcp.json'),
      probe: path.join(roaming, 'Code'),
    },
    {
      id: 'claude',
      name: 'Claude Desktop',
      kind: 'json',
      key: 'mcpServers',
      file: path.join(roaming, 'Claude', 'claude_desktop_config.json'),
      probe: path.join(roaming, 'Claude'),
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      kind: 'json',
      key: 'mcpServers',
      file: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'),
      probe: path.join(home, '.codeium', 'windsurf'),
    },
    {
      id: 'trae',
      name: 'Trae CN',
      kind: 'json',
      key: 'mcpServers',
      file: path.join(roaming, 'Trae CN', 'User', 'mcp.json'),
      probe: path.join(roaming, 'Trae CN'),
    },
    {
      id: 'trae-solo',
      name: 'TRAE SOLO CN',
      kind: 'json',
      key: 'mcpServers',
      file: path.join(roaming, 'TRAE SOLO CN', 'User', 'mcp.json'),
      probe: path.join(roaming, 'TRAE SOLO CN'),
    },
  ];
}

function serverEntry({ exePath, serverPath, catalogDir }) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  if (catalogDir) env.POSEWEAR_CATALOG_DIR = catalogDir;
  return {
    command: exePath,
    args: [serverPath],
    env,
  };
}

function vscodeEntry(entry) {
  return { type: 'stdio', ...entry };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function backup(file, text) {
  try {
    fs.writeFileSync(`${file}.posewear.bak`, text, 'utf8');
  } catch {
    // 备份失败不阻断接入。
  }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.posewear.tmp`;
  fs.writeFileSync(temp, text, 'utf8');
  fs.renameSync(temp, file);
}

// 容忍 JSONC 注释与尾逗号，只用于读取；写回仍是标准 JSON。
function lenientJson(text) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      output += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      output += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      output += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
      continue;
    }
    output += ch;
  }
  return output.replace(/,(\s*[}\]])/g, '$1');
}

function parseJsonConfig(text) {
  if (!text || !text.trim()) return { data: {}, ok: true };
  try {
    return { data: JSON.parse(text), ok: true };
  } catch {
    try {
      return { data: JSON.parse(lenientJson(text)), ok: true };
    } catch (error) {
      return { data: null, ok: false, error };
    }
  }
}

function upsertJson(text, key, entry) {
  const parsed = parseJsonConfig(text);
  if (!parsed.ok) throw new Error('配置文件不是合法 JSON，请先手动修复');
  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
  const servers =
    data[key] && typeof data[key] === 'object' && !Array.isArray(data[key]) ? data[key] : {};
  data[key] = { ...servers, [SERVER_NAME]: entry };
  return `${JSON.stringify(data, null, 2)}\n`;
}

function removeJson(text, key) {
  const parsed = parseJsonConfig(text);
  if (!parsed.ok) return { text, removed: false };
  const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : {};
  const servers = data[key];
  if (!servers || typeof servers !== 'object' || !(SERVER_NAME in servers)) {
    return { text, removed: false };
  }
  delete servers[SERVER_NAME];
  return { text: `${JSON.stringify(data, null, 2)}\n`, removed: true };
}

function isPosewearHeader(line) {
  const match = line.match(/^\s*\[([^\]]+)\]\s*(?:#.*)?$/);
  if (!match) return false;
  const name = match[1].trim();
  return name === `mcp_servers.${SERVER_NAME}` || name.startsWith(`mcp_servers.${SERVER_NAME}.`);
}

function stripPosewearToml(text) {
  const lines = String(text || '').split(/\r?\n/);
  const kept = [];
  let inBlock = false;
  for (const line of lines) {
    if (line.trim() === MARK_START || line.trim() === MARK_END) continue;
    if (/^\s*\[/.test(line)) {
      inBlock = isPosewearHeader(line);
      if (inBlock) continue;
    }
    if (inBlock) continue;
    kept.push(line);
  }
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  return kept.join('\n');
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function tomlBlock(entry) {
  const env = Object.entries(entry.env || {})
    .map(([key, value]) => `${key} = ${tomlString(value)}`)
    .join(', ');
  const lines = [
    MARK_START,
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map(tomlString).join(', ')}]`,
  ];
  if (env) lines.push(`env = { ${env} }`);
  lines.push(MARK_END);
  return lines.join('\n');
}

function upsertToml(text, entry) {
  const base = stripPosewearToml(text);
  return `${base ? `${base}\n\n` : ''}${tomlBlock(entry)}\n`;
}

function removeToml(text) {
  if (!hasTomlEntry(text)) return { text, removed: false };
  const base = stripPosewearToml(text);
  return { text: base ? `${base}\n` : '', removed: true };
}

function hasTomlEntry(text) {
  if (!text) return false;
  return String(text)
    .split(/\r?\n/)
    .some((line) => isPosewearHeader(line));
}

function statusFor(target, entry) {
  const installed = fs.existsSync(target.probe) || fs.existsSync(target.file);
  const text = readText(target.file);
  let configured = false;
  if (text) {
    if (target.kind === 'toml') {
      configured = hasTomlEntry(text);
    } else {
      const parsed = parseJsonConfig(text);
      const servers = parsed.ok && parsed.data && parsed.data[target.key];
      configured = Boolean(servers && typeof servers === 'object' && servers[SERVER_NAME]);
    }
  }
  return {
    id: target.id,
    name: target.name,
    file: target.file,
    installed,
    configured,
    exists: Boolean(text),
    entry,
  };
}

function createSetup({ exePath, serverPath, catalogDir }) {
  const entry = serverEntry({ exePath, serverPath, catalogDir });

  function find(id) {
    return targets().find((target) => target.id === id) || null;
  }

  function status() {
    return {
      serverPath,
      serverExists: fs.existsSync(serverPath),
      catalogDir,
      catalogExists: Boolean(catalogDir) && fs.existsSync(catalogDir),
      entry,
      snippet: snippet(),
      targets: targets().map((target) => statusFor(target, entry)),
    };
  }

  function connect(id) {
    const target = find(id);
    if (!target) return { ok: false, message: '未知的客户端' };
    if (!fs.existsSync(serverPath)) {
      return { ok: false, message: 'MCP 组件缺失，请重新安装客户端' };
    }
    const text = readText(target.file);
    try {
      if (target.kind === 'toml') {
        const next = upsertToml(text, entry);
        if (text !== null) backup(target.file, text);
        writeAtomic(target.file, next);
      } else {
        const value = target.vscode ? vscodeEntry(entry) : entry;
        const next = upsertJson(text, target.key, value);
        if (text !== null) backup(target.file, text);
        writeAtomic(target.file, next);
      }
      return { ok: true, file: target.file };
    } catch (error) {
      return { ok: false, message: String(error.message || error), file: target.file };
    }
  }

  function disconnect(id) {
    const target = find(id);
    if (!target) return { ok: false, message: '未知的客户端' };
    const text = readText(target.file);
    if (text === null) return { ok: true, removed: false };
    try {
      if (target.kind === 'toml') {
        const result = removeToml(text);
        backup(target.file, text);
        writeAtomic(target.file, result.text);
        return { ok: true, removed: result.removed };
      }
      const result = removeJson(text, target.key);
      if (result.removed) {
        backup(target.file, text);
        writeAtomic(target.file, result.text);
      }
      return { ok: true, removed: result.removed };
    } catch (error) {
      return { ok: false, message: String(error.message || error) };
    }
  }

  function snippet() {
    return JSON.stringify({ mcpServers: { [SERVER_NAME]: entry } }, null, 2);
  }

  return { status, connect, disconnect, snippet, entry };
}

module.exports = {
  SERVER_NAME,
  targets,
  serverEntry,
  upsertJson,
  removeJson,
  upsertToml,
  removeToml,
  parseJsonConfig,
  createSetup,
};
