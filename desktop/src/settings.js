'use strict';

const api = window.posewearSettings;
const el = (id) => document.getElementById(id);

const toneByStatus = {
  idle: 'idle',
  checking: 'busy',
  available: 'new',
  downloading: 'busy',
  'up-to-date': 'ok',
  error: 'error',
};

let mcpState = null;

function focusSection(section) {
  if (section !== 'mcp') return;
  const card = el('mcpCard');
  if (!card) return;
  card.classList.remove('pulse');
  void card.offsetWidth;
  card.classList.add('pulse');
  card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  setTimeout(() => card.classList.remove('pulse'), 2200);
}

function clientState(target) {
  if (!target.installed) return { text: '未检测到', tone: '' };
  if (target.configured) return { text: '已接入', tone: 'ok' };
  return { text: '已安装 · 未接入', tone: 'warn' };
}

function renderMcp(state) {
  if (!state) return;
  mcpState = state;
  const installed = state.targets.filter((target) => target.installed);
  const connected = installed.filter((target) => target.configured);
  const tag = el('mcpTag');
  if (!state.serverExists) {
    tag.textContent = '组件缺失';
    tag.dataset.tone = 'warn';
  } else if (connected.length) {
    tag.textContent = `已接入 ${connected.length} 个`;
    tag.dataset.tone = 'ok';
  } else {
    tag.textContent = '尚未接入';
    tag.dataset.tone = 'warn';
  }

  const list = el('mcpClients');
  list.textContent = '';
  const visible = installed.length ? installed : [];
  if (!visible.length) {
    const empty = document.createElement('li');
    empty.className = 'client';
    empty.textContent = '没检测到常见 AI 客户端。可以点“复制配置片段”手动粘贴。';
    list.append(empty);
  }
  for (const target of visible) {
    const item = document.createElement('li');
    item.className = 'client';

    const main = document.createElement('div');
    main.className = 'client-main';
    const name = document.createElement('span');
    name.className = 'client-name';
    name.textContent = target.name;
    const stateText = clientState(target);
    const stateEl = document.createElement('span');
    stateEl.className = 'client-state';
    stateEl.dataset.tone = stateText.tone;
    stateEl.textContent = stateText.text;
    main.append(name, stateEl);

    const actions = document.createElement('div');
    actions.className = 'client-actions';
    const button = document.createElement('button');
    button.className = target.configured ? 'btn' : 'btn primary';
    button.type = 'button';
    button.textContent = target.configured ? '断开' : '接入';
    button.addEventListener('click', () => toggleMcp(target));
    actions.append(button);
    if (target.configured) {
      const open = document.createElement('button');
      open.className = 'btn';
      open.type = 'button';
      open.textContent = '配置文件';
      open.addEventListener('click', async () => {
        const message = await api.mcpOpenConfig(target.id);
        if (message) el('mcpError').textContent = message;
      });
      actions.append(open);
    }

    item.append(main, actions);
    list.append(item);
  }

  el('mcpSnippet').textContent = state.snippet || '';
  el('mcpSnippetBox').hidden = !state.snippet;
}

async function refreshMcp() {
  el('mcpError').textContent = '';
  const state = await api.mcpStatus();
  state.snippet = state.snippet || (await api.mcpSnippet());
  renderMcp(state);
}

async function toggleMcp(target) {
  el('mcpError').textContent = '';
  try {
    const result = target.configured
      ? await api.mcpDisconnect(target.id)
      : await api.mcpConnect(target.id);
    if (!result || !result.ok) {
      el('mcpError').textContent = (result && result.message) || '操作失败';
      return;
    }
    if (!target.configured) {
      el('mcpError').textContent = '';
      el('mcpTag').textContent = '接入成功';
    }
    await refreshMcp();
  } catch (error) {
    el('mcpError').textContent = String(error.message || error);
  }
}

function sourceText(state) {
  if (!state) return '尚未检查';
  if (state.status === 'checking') return '正在检查 GitHub 官方发布…';
  if (state.status === 'available') return `发现新源码 ${state.latestTag}`;
  if (state.status === 'downloading') return '正在下载源码…';
  if (state.status === 'applying') return '正在应用源码…';
  if (state.status === 'updated') return `${state.latestTag} 已更新，重启后生效`;
  if (state.status === 'up-to-date') return '当前已是最新官方源码';
  if (state.status === 'error') return '源码更新失败';
  return '尚未检查';
}

function renderSource(state) {
  if (!state) return;
  el('sourceStatus').dataset.tone = toneByStatus[state.status] || 'idle';
  el('sourceStatusText').textContent = sourceText(state);
  el('sourcePercent').textContent =
    state.status === 'downloading' || state.status === 'applying'
      ? `${Math.round(state.percent || 0)}%`
      : '';
  el('sourceTag').textContent =
    `${state.currentTag || '—'}${state.currentBundled ? ' · 内置' : ' · 已更新'}`;
  el('sourceMeta').textContent = state.latestTag
    ? `最新官方发布：${state.latestTag}`
    : '更新来源：github.com/jiuyou-7411/fuhua-jidi/releases';
  el('sourceCheck').hidden = state.status === 'checking' || state.status === 'downloading';
  el('sourceApply').hidden = state.status !== 'available';
  el('sourceRestart').hidden = state.status !== 'updated';
  el('sourceReset').hidden = Boolean(state.currentBundled);
  el('sourceCheck').disabled = state.status === 'downloading' || state.status === 'applying';
  el('sourceApply').disabled = state.status === 'downloading' || state.status === 'applying';
}

async function refresh() {
  const data = await api.load();
  el('version').textContent = `v${data.version}`;
  el('autoSource').checked = data.autoSource !== false;
  el('dataDir').textContent = data.dataDir || '';
  renderSource(data.sourceUpdate);
  await refreshMcp();
  const section = await api.takeFocusSection();
  focusSection(section);
}

el('mcpRefresh').addEventListener('click', () => {
  refreshMcp().catch((error) => {
    el('mcpError').textContent = String(error.message || error);
  });
});

el('mcpCopy').addEventListener('click', async () => {
  el('mcpError').textContent = '';
  try {
    await api.mcpCopyText();
    el('mcpCopy').textContent = '已复制';
    setTimeout(() => {
      el('mcpCopy').textContent = '复制配置片段';
    }, 1600);
  } catch (error) {
    el('mcpError').textContent = String(error.message || error);
  }
});

el('autoSource').addEventListener('change', async () => {
  el('error').textContent = '';
  try {
    await api.save({ autoSource: el('autoSource').checked });
  } catch (error) {
    el('error').textContent = String(error.message || error);
    el('autoSource').checked = !el('autoSource').checked;
  }
});

el('sourceCheck').addEventListener('click', async () => {
  el('error').textContent = '';
  renderSource(await api.sourceCheck());
});

el('sourceApply').addEventListener('click', async () => {
  el('error').textContent = '';
  const state = await api.sourceApply();
  renderSource(state);
  if (state.status === 'error') el('error').textContent = state.message || '更新失败';
});

el('sourceRestart').addEventListener('click', () => {
  api.sourceRestart();
});

el('sourceReset').addEventListener('click', () => {
  if (!window.confirm('恢复安装包内置的源码版本？当前已下载的更新会被删除，客户端将重启。')) return;
  api.sourceReset();
});

el('logs').addEventListener('click', async () => {
  const result = await api.openLogs();
  if (result) el('error').textContent = String(result);
});

el('docs').addEventListener('click', () => {
  api.openExternal('https://github.com/jiuyou-7411/fuhua-jidi/tree/main/desktop');
});

api.onSourceState((state) => renderSource(state));
api.onFocusSection((section) => focusSection(section));

setInterval(async () => {
  if (document.hidden) return;
  try {
    renderSource(await api.sourceState());
  } catch {
    // 窗口关闭时忽略。
  }
}, 1500);

refresh().catch((error) => {
  el('error').textContent = String(error.message || error);
});
