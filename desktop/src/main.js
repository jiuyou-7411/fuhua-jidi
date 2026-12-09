'use strict';

const {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  Notification,
  dialog,
  ipcMain,
  session,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { URL, pathToFileURL } = require('node:url');
const windowState = require('./window-state');
const { SiteUpdater } = require('./site-update');
const { ensureCustomized } = require('./customize-site');
const { createSetup: createMcpSetup } = require('./mcp-setup');

const APP_NAME = '孵化基地';
const WEBSITE_URL = 'https://github.com/jiuyou-7411/fuhua-jidi';
const PROJECT_URL = 'https://github.com/jiuyou-7411/fuhua-jidi';
const isSmokeTest = process.argv.includes('--smoke-test');
const isSourceCheck = process.argv.includes('--check-source');
const isSpecialRun = isSmokeTest || isSourceCheck;

let mainWindow = null;
let settingsWindow = null;
let pendingSettingsSection = '';
let logFile = '';
let logDir = '';
let localServer = null;
let pageUrl = '';
let pageOrigin = '';
let siteUpdater = null;
let activeSiteTag = '';
let mcpSetup = null;

app.setName('PoseWear');
app.setAppUserModelId('com.posewear.client');

function initLogging() {
  logDir = path.join(app.getPath('userData'), 'logs');
  logFile = path.join(logDir, 'main.log');
  try {
    fs.mkdirSync(logDir, { recursive: true });
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1024 * 1024) {
      fs.rmSync(`${logFile}.old`, { force: true });
      fs.renameSync(logFile, `${logFile}.old`);
    }
  } catch {
    // 日志失败不影响启动。
  }
}

function log(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  try {
    if (logFile) fs.appendFileSync(logFile, `${line}\n`, 'utf8');
  } catch {
    // ignore
  }
  if (!app.isPackaged) console.log(line);
}

function configPath() {
  return path.join(app.getPath('userData'), 'client-config.json');
}

function readSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    return {
      autoSource: data.autoSource !== false,
    };
  } catch {
    return { autoSource: true };
  }
}

function writeSettings(settings) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(settings, null, 2), 'utf8');
}

function isSiteUrl(target) {
  try {
    return Boolean(pageOrigin) && new URL(target).origin === pageOrigin;
  } catch {
    return false;
  }
}

function firstExistingDir(candidates) {
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return candidate;
    } catch {
      // 忽略无权限或路径异常，继续尝试下一个
    }
  }
  return candidates[0];
}

// 打包后 vendor 需要是真实文件（preview.mjs 动态 import、MCP 走子进程），
// 所以 electron-builder 必须把它 asarUnpack 出来。这里再兜底几种可能布局，
// 避免以后打包配置被改动时直接闪退。
function vendorRoot() {
  if (!app.isPackaged) return path.join(__dirname, '..', 'vendor');
  return firstExistingDir([
    path.join(process.resourcesPath, 'app.asar.unpacked', 'vendor'),
    path.join(process.resourcesPath, 'vendor'),
    path.join(app.getAppPath(), 'vendor'),
  ]);
}

function mcpServerPath() {
  if (!app.isPackaged) return path.join(__dirname, '..', 'vendor', 'mcp', 'server.mjs');
  return path.join(vendorRoot(), 'mcp', 'server.mjs');
}

function initMcpSetup() {
  mcpSetup = createMcpSetup({
    exePath: process.execPath,
    serverPath: mcpServerPath(),
    catalogDir: path.join(vendorRoot(), 'catalog'),
  });
}

async function startLocalServer() {
  const vendor = vendorRoot();
  const previewPath = path.join(vendor, 'scripts', 'preview.mjs');
  if (!fs.existsSync(previewPath)) {
    throw new Error('缺少本地站点源码，请先在 desktop 目录运行 npm run prepare:site');
  }
  const { createPreviewServer } = await import(pathToFileURL(previewPath).href);
  const active = siteUpdater
    ? siteUpdater.activeSite()
    : { root: path.join(vendor, 'src'), tag: 'bundled' };
  // 已下载的旧版源码目录可能还是两个按钮，启动时补注入，避免用户重装或重新下载。
  if (!active.bundled) {
    try {
      ensureCustomized(active.root);
    } catch (error) {
      log(`site re-customize failed: ${error.message}`);
    }
  }
  activeSiteTag = active.tag;
  localServer = createPreviewServer({
    root: active.root,
    stagedPages: path.join(vendor, 'dist'),
    port: 0,
    cacheDir: path.join(app.getPath('userData'), 'catalog-cache'),
    catalogDir: path.join(vendor, 'catalog'),
    preferLocalCatalog: true,
    env: process.env,
  });
  // 端口必须固定：localStorage 按 origin(含端口) 隔离，用随机端口会导致用户
  // 每次重启后 API 设置“消失”。优先固定端口，被占用时才回退随机端口。
  const listenOnce = (port) =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        localServer.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        localServer.off('error', onError);
        resolve();
      };
      localServer.once('error', onError);
      localServer.once('listening', onListening);
      localServer.listen(port, '127.0.0.1');
    });
  let bound = false;
  for (const port of [8788, 18787]) {
    try {
      await listenOnce(port);
      bound = true;
      break;
    } catch (error) {
      log(`preferred port ${port} unavailable: ${error.code || error.message}`);
    }
  }
  if (!bound) await listenOnce(0);
  pageOrigin = `http://127.0.0.1:${localServer.address().port}`;
  pageUrl = `${pageOrigin}/`;
  log(`local site server: ${pageUrl} (source ${active.tag}${active.bundled === false ? ', updated' : ''})`);
}

function openExternal(target) {
  try {
    const parsed = new URL(target);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      shell.openExternal(parsed.toString());
    }
  } catch {
    // 非法链接直接忽略。
  }
}

function loadSite() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.loadURL(pageUrl).catch((error) => {
    log(`loadURL failed: ${error.message}`);
  });
}

function showOffline(code, description) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow
    .loadFile(path.join(__dirname, 'offline.html'), {
      query: {
        code: String(code || ''),
        desc: description || '网络连接失败',
        url: pageUrl,
      },
    })
    .catch(() => {});
}

function createWindow() {
  const saved = windowState.load(app.getPath('userData'));
  mainWindow = new BrowserWindow({
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#ffffff',
    title: APP_NAME,
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  });

  if (saved.maximized) mainWindow.maximize();
  mainWindow.setMenuBarVisibility(false);
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta;
    if (ctrl && (input.key === ',' || input.code === 'Comma')) {
      event.preventDefault();
      openSettings();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (isSmokeTest) {
      setTimeout(() => {
        const url = mainWindow.webContents.getURL();
        if (url.startsWith(pageOrigin)) {
          mainWindow.webContents
            .executeJavaScript(
              `(() => {
                return {
                  title: document.title,
                  app: Boolean(window.APP),
                  total: Object.keys(window.APP?.ITEMS || {}).length,
                };
              })()`,
            )
            .then((result) => {
              if (!result.app || result.total <= 0) {
                console.error(`SMOKE_FAIL app=${result.app} items=${result.total} url=${url}`);
                app.exit(2);
                return;
              }
              console.log(`SMOKE_OK title=${result.title} items=${result.total} url=${url}`);
              app.exit(0);
            })
            .catch(() => app.exit(2));
        } else {
          console.error(`SMOKE_FAIL url=${url}`);
          app.exit(2);
        }
      }, 1500);
    }
  });

  if (isSmokeTest) {
    mainWindow.webContents.once('did-fail-load', (_event, code, description) => {
      console.error(`SMOKE_FAIL code=${code} desc=${description}`);
      app.exit(2);
    });
  }

  mainWindow.on('page-title-updated', (event) => event.preventDefault());
  mainWindow.on('close', () => windowState.save(app.getPath('userData'), mainWindow));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const contents = mainWindow.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (isSiteUrl(url)) return { action: 'allow' };
    openExternal(url);
    return { action: 'deny' };
  });

  const guardNavigation = (event, url) => {
    if (isSiteUrl(url) || url.startsWith('file://')) return;
    event.preventDefault();
    openExternal(url);
  };
  contents.on('will-navigate', guardNavigation);
  contents.on('will-redirect', guardNavigation);

  let offlineShown = false;
  contents.on('did-start-loading', () => {
    offlineShown = false;
  });
  contents.on('did-finish-load', () => {
    mainWindow.setProgressBar(-1);
  });
  contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3) return;
    if (failedUrl && failedUrl.startsWith('file://')) return;
    if (offlineShown) return;
    offlineShown = true;
    log(`did-fail-load ${code} ${description} ${failedUrl}`);
    showOffline(code, description);
  });

  contents.on('render-process-gone', (_event, details) => {
    log(`render-process-gone reason=${details.reason} exitCode=${details.exitCode}`);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    dialog
      .showMessageBox(mainWindow, {
        type: 'error',
        title: APP_NAME,
        message: '页面渲染进程异常退出。',
        detail: `原因：${details.reason}`,
        buttons: ['重新加载', '退出'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      .then(({ response }) => {
        if (response === 0) loadSite();
        else app.quit();
      });
  });

  contents.on('unresponsive', () => {
    log('window unresponsive');
  });

  loadSite();
  return mainWindow;
}

function setupPermissions() {
  const allowed = new Set([
    'clipboard-read',
    'clipboard-sanitized-write',
    'notifications',
    'fullscreen',
    'pointerLock',
    'keyboardLock',
  ]);
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const origin = details && details.requestingUrl ? details.requestingUrl : '';
      callback(isSiteUrl(origin) && allowed.has(permission));
    },
  );
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, origin) => {
    return isSiteUrl(origin) && allowed.has(permission);
  });
}

function setupDownloads() {
  session.defaultSession.on('will-download', (event, item) => {
    const target = dialog.showSaveDialogSync(mainWindow || undefined, {
      title: '保存下载文件',
      defaultPath: path.join(app.getPath('downloads'), item.getFilename()),
      buttonLabel: '保存',
    });
    if (!target) {
      event.preventDefault();
      return;
    }
    item.setSavePath(target);
    item.once('done', (_doneEvent, state) => {
      if (state !== 'completed') return;
      log(`download completed: ${target}`);
      if (Notification.isSupported()) {
        const notification = new Notification({
          title: '下载完成',
          body: path.basename(target),
        });
        notification.on('click', () => shell.showItemInFolder(target));
        notification.show();
      }
    });
  });
}

function showAbout() {
  dialog.showMessageBox(mainWindow || undefined, {
    type: 'info',
    title: `关于 ${APP_NAME}`,
    message: `${APP_NAME} v${app.getVersion()}`,
    detail: [
      '孵化基地参考图库与 AI 创作工作台的桌面客户端。',
      '',
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
      `源码版本：${activeSiteTag || '未知'}`,
      '',
      `本地页面：${pageUrl}`,
      `官网：${WEBSITE_URL}`,
      `项目：${PROJECT_URL}`,
    ].join('\n'),
    buttons: ['确定'],
    noLink: true,
  });
}

function openSettings(section) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    if (section) settingsWindow.webContents.send('settings:focus', section);
    return;
  }
  pendingSettingsSection = String(section || '');
  settingsWindow = new BrowserWindow({
    width: 640,
    height: 780,
    parent: mainWindow || undefined,
    modal: Boolean(mainWindow),
    show: false,
    minimizable: false,
    maximizable: false,
    resizable: true,
    title: '更新设置',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.once('ready-to-show', () => {
    settingsWindow.show();
  });
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function buildMenu() {
  Menu.setApplicationMenu(null);
}

function registerIpc() {
  ipcMain.handle('client:retry-site', () => {
    loadSite();
  });
  ipcMain.handle('client:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    siteUrl: pageUrl,
  }));
  ipcMain.handle('client:open-logs', async () => {
    if (!logDir) return '日志目录尚未就绪';
    return shell.openPath(logDir);
  });
  ipcMain.handle('client:open-external', (_event, target) => {
    openExternal(String(target || ''));
  });
  ipcMain.handle('client:open-settings', (_event, section) => {
    openSettings(section ? String(section) : '');
  });
  ipcMain.handle('settings:take-focus', () => {
    const section = pendingSettingsSection;
    pendingSettingsSection = '';
    return section;
  });

  ipcMain.handle('mcp:status', () => mcpSetup.status());
  ipcMain.handle('mcp:connect', (_event, id) => {
    const result = mcpSetup.connect(String(id || ''));
    log(`mcp connect ${id}: ${result.ok ? 'ok' : result.message}`);
    return result;
  });
  ipcMain.handle('mcp:disconnect', (_event, id) => {
    const result = mcpSetup.disconnect(String(id || ''));
    log(`mcp disconnect ${id}: ${result.ok ? 'ok' : result.message}`);
    return result;
  });
  ipcMain.handle('mcp:snippet', () => mcpSetup.snippet());
  ipcMain.handle('mcp:copy', () => {
    clipboard.writeText(mcpSetup.snippet());
    return true;
  });
  ipcMain.handle('mcp:open-config', (_event, id) => {
    const target = mcpSetup.status().targets.find((item) => item.id === id);
    if (!target) return '未知的客户端';
    if (!fs.existsSync(target.file)) return '这个客户端还没有配置文件，请先点“接入”。';
    shell.showItemInFolder(target.file);
    return '';
  });

  ipcMain.handle('settings:load', () => {
    const settings = readSettings();
    return {
      ...settings,
      version: app.getVersion(),
      logDir,
      dataDir: app.getPath('userData'),
      sourceUpdate: siteUpdater ? siteUpdater.getState() : null,
      activeSiteTag,
    };
  });

  ipcMain.handle('settings:save', (_event, payload) => {
    const settings = {
      autoSource: !payload || payload.autoSource !== false,
    };
    writeSettings(settings);
    return {
      ok: true,
      autoSource: settings.autoSource,
    };
  });

  ipcMain.handle('source:check', () => siteUpdater.check());
  ipcMain.handle('source:apply', () => siteUpdater.apply());
  ipcMain.handle('source:state', () => siteUpdater.getState());
  ipcMain.handle('source:restart', () => {
    app.relaunch();
    app.exit(0);
  });
  ipcMain.handle('source:reset', () => {
    siteUpdater.reset();
    app.relaunch();
    app.exit(0);
  });
}

function pushSourceState(state) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('source:state', state);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('source:state', state);
    if (state.status === 'downloading' || state.status === 'applying') {
      mainWindow.setProgressBar(Math.max(0, Math.min(1, (state.percent || 0) / 100)));
    } else if (['updated', 'up-to-date', 'idle', 'error'].includes(state.status)) {
      mainWindow.setProgressBar(-1);
    }
  }
}

function initSourceUpdater() {
  siteUpdater = new SiteUpdater({
    userDataDir: app.getPath('userData'),
    bundledDir: path.join(vendorRoot(), 'src'),
    log,
    onState: pushSourceState,
  });
}

function scheduleAutoSourceCheck() {
  const settings = readSettings();
  if (!settings.autoSource) return;
  setTimeout(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    log('auto source update check');
    const state = await siteUpdater.check();
    if (state.status !== 'available' || !mainWindow || mainWindow.isDestroyed()) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '发现官方源码更新',
      message: `官方仓库发布了 ${state.latestTag}`,
      detail: `当前源码：${state.currentTag}\n最新源码：${state.latestTag}\n\n更新会下载该版本的前端源码并重启客户端，不会重新安装程序。`,
      buttons: ['立即更新', '稍后'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response !== 0) return;
    const result = await siteUpdater.apply();
    if (result.status !== 'updated') {
      if (result.status === 'error') {
        dialog.showMessageBox(mainWindow, {
          type: 'error',
          title: '源码更新失败',
          message: result.message || '未知错误',
          buttons: ['确定'],
          noLink: true,
        });
      }
      return;
    }
    const restart = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '源码已更新',
      message: `${result.latestTag} 已下载完成`,
      detail: '需要重启客户端才能加载新版本。',
      buttons: ['立即重启', '稍后'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (restart.response === 0) {
      app.relaunch();
      app.exit(0);
    }
  }, 8000);
}

async function bootstrap() {
  initLogging();
  log(`starting v${app.getVersion()} packaged=${app.isPackaged}`);
  setupPermissions();
  setupDownloads();
  initSourceUpdater();
  initMcpSetup();
  registerIpc();

  if (isSourceCheck) {
    const state = await siteUpdater.check();
    console.log(
      JSON.stringify({
        status: state.status,
        current: state.currentTag,
        latest: state.latestTag,
        message: state.message || '',
      }),
    );
    app.exit(0);
    return;
  }

  try {
    await startLocalServer();
  } catch (error) {
    log(`local server failed: ${error && error.stack ? error.stack : error}`);
    dialog.showErrorBox('无法启动本地页面', String(error.message || error));
    app.quit();
    return;
  }

  createWindow();
  buildMenu();
  if (!isSmokeTest) {
    scheduleAutoSourceCheck();
  }
}

const hasLock = isSpecialRun ? true : app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(bootstrap);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (localServer) {
      localServer.close();
      localServer = null;
    }
  });
}

process.on('uncaughtException', (error) => {
  log(`uncaughtException: ${error && error.stack ? error.stack : error}`);
});

process.on('unhandledRejection', (reason) => {
  log(`unhandledRejection: ${reason && reason.stack ? reason.stack : reason}`);
});
