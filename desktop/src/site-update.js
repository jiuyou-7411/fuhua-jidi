'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { customizeSite, isCustomized } = require('./customize-site');

const REPO = 'jiuyou-7411/fuhua-jidi';
const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPO}/releases`;

function parts(tag) {
  return String(tag || '')
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .slice(0, 3)
    .map((value) => Number.parseInt(value, 10) || 0);
}

function isNewer(candidate, current) {
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function isSiteDir(dir) {
  try {
    return (
      fs.statSync(path.join(dir, 'index.html')).isFile() &&
      fs.statSync(path.join(dir, 'app.js')).isFile() &&
      fs.statSync(path.join(dir, 'style.css')).isFile()
    );
  } catch {
    return false;
  }
}

class SiteUpdater {
  constructor({ userDataDir, bundledDir, apiUrl = LATEST_API, log = () => {}, onState = () => {} }) {
    this.userDataDir = userDataDir;
    this.bundledDir = bundledDir;
    this.apiUrl = apiUrl;
    this.log = log;
    this.onState = onState;
    this.metaPath = path.join(userDataDir, 'site-meta.json');
    this.sitesDir = path.join(userDataDir, 'sites');
    this.latest = null;
    this.state = this.buildState('idle');
  }

  bundledTag() {
    const meta =
      readJson(path.join(this.bundledDir, 'site-meta.json')) ||
      readJson(path.join(this.bundledDir, '..', 'site-meta.json'));
    return (meta && meta.tag) || 'v0.0.0';
  }

  meta() {
    const meta = readJson(this.metaPath);
    if (!meta || typeof meta.root !== 'string' || !isSiteDir(meta.root)) return null;
    return meta;
  }

  activeSite() {
    const meta = this.meta();
    if (meta) return { root: meta.root, tag: meta.tag || 'unknown', bundled: false };
    return { root: this.bundledDir, tag: this.bundledTag(), bundled: true };
  }

  buildState(status, extra = {}) {
    const active = this.activeSite();
    return {
      status,
      currentTag: active.tag,
      currentBundled: active.bundled,
      latestTag: this.latest ? this.latest.tag : '',
      releaseUrl: this.latest ? this.latest.url : RELEASES_URL,
      notes: this.latest ? this.latest.notes : '',
      percent: 0,
      message: '',
      ...extra,
    };
  }

  setState(status, extra = {}) {
    this.state = this.buildState(status, extra);
    this.onState(this.state);
    return this.state;
  }

  getState() {
    return this.state;
  }

  async check() {
    if (this.checking) return this.checking;
    this.setState('checking');
    this.log('source update check: github latest release');
    this.checking = (async () => {
      try {
        const response = await fetch(this.apiUrl, {
          headers: {
            'User-Agent': 'PoseWear-Desktop',
            Accept: 'application/vnd.github+json',
          },
          signal: AbortSignal.timeout(20000),
        });
        if (!response.ok) throw new Error(`GitHub HTTP ${response.status}`);
        const release = await response.json();
        if (!release || !release.tag_name || !release.zipball_url) {
          throw new Error('GitHub 返回的发布信息不完整');
        }
        this.latest = {
          tag: release.tag_name,
          zip: release.zipball_url,
          url: release.html_url || RELEASES_URL,
          notes: String(release.body || '').trim().split('\n').slice(0, 6).join('\n'),
          publishedAt: release.published_at || '',
        };
        const active = this.activeSite();
        if (isNewer(this.latest.tag, active.tag)) {
          this.log(`source update available: ${active.tag} -> ${this.latest.tag}`);
          return this.setState('available');
        }
        this.log(`source up to date: ${active.tag}`);
        return this.setState('up-to-date');
      } catch (error) {
        this.log(`source update check failed: ${error.message}`);
        return this.setState('error', { message: error.message });
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  async download(url, target, onProgress) {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'PoseWear-Desktop' },
      redirect: 'follow',
      signal: AbortSignal.timeout(120000),
    });
    if (!response.ok) throw new Error(`下载源码失败：HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length')) || 0;
    const reader = response.body.getReader();
    const file = fs.createWriteStream(target);
    let received = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (!file.write(Buffer.from(value))) {
          await new Promise((resolve) => file.once('drain', resolve));
        }
        onProgress(total ? Math.min(99, Math.round((received / total) * 100)) : 0);
      }
    } finally {
      file.end();
      await new Promise((resolve) => file.once('close', resolve));
    }
    return received;
  }

  extractSite(zipFile, targetDir) {
    const zip = new AdmZip(zipFile);
    const entries = zip.getEntries();
    const rootEntry = entries.find((entry) => /^[^/]+\/src\/index\.html$/.test(entry.entryName));
    if (!rootEntry) throw new Error('源码包里没有找到 src/index.html');
    const prefix = rootEntry.entryName.slice(0, rootEntry.entryName.length - 'src/index.html'.length);
    fs.mkdirSync(targetDir, { recursive: true });
    let count = 0;
    for (const entry of entries) {
      if (entry.isDirectory || !entry.entryName.startsWith(`${prefix}src/`)) continue;
      const relative = entry.entryName.slice(prefix.length + 'src/'.length);
      const destination = path.resolve(targetDir, relative);
      if (!destination.startsWith(path.resolve(targetDir) + path.sep)) continue;
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, entry.getData());
      count += 1;
    }
    if (!count) throw new Error('源码包解压后为空');
    return count;
  }

  cleanup(keepDir) {
    try {
      const keep = path.resolve(keepDir);
      for (const name of fs.readdirSync(this.sitesDir)) {
        const dir = path.resolve(this.sitesDir, name);
        if (dir === keep) continue;
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // 清理旧版本失败不影响本次更新。
    }
  }

  async apply() {
    if (this.applying) return this.applying;
    this.applying = (async () => {
      try {
        if (!this.latest) {
          const checked = await this.check();
          if (checked.status !== 'available') return checked;
        }
        const tag = this.latest.tag;
        const safeTag = tag.replace(/[^\w.-]/g, '_');
        const staging = path.join(os.tmpdir(), `posewear-site-${Date.now()}.zip`);
        this.setState('downloading', { percent: 0 });
        this.log(`downloading source ${tag}`);
        await this.download(this.latest.zip, staging, (percent) => {
          this.setState('downloading', { percent });
        });

        this.setState('applying', { percent: 100 });
        fs.mkdirSync(this.sitesDir, { recursive: true });
        const targetDir = path.join(this.sitesDir, safeTag);
        const tempDir = `${targetDir}.tmp`;
        fs.rmSync(tempDir, { recursive: true, force: true });
        fs.rmSync(targetDir, { recursive: true, force: true });
        const count = this.extractSite(staging, tempDir);
        customizeSite(tempDir);
        if (!isSiteDir(tempDir)) throw new Error('解压后的源码不完整');
        // 上游可能改动了顶栏结构；注入失败时重试一次，仍然失败就明确报错，
        // 避免出现「更新成功但设置入口消失」的静默降级。
        if (!isCustomized(tempDir)) {
          customizeSite(tempDir);
          if (!isCustomized(tempDir)) {
            throw new Error('新源码的页面结构无法注入设置入口，已取消本次更新');
          }
        }
        fs.renameSync(tempDir, targetDir);
        fs.writeFileSync(
          this.metaPath,
          `${JSON.stringify(
            {
              tag,
              root: targetDir,
              files: count,
              releaseUrl: this.latest.url,
              appliedAt: new Date().toISOString(),
            },
            null,
            2,
          )}\n`,
          'utf8',
        );
        this.cleanup(targetDir);
        fs.rmSync(staging, { force: true });
        this.log(`source applied: ${tag} (${count} files)`);
        return this.setState('updated');
      } catch (error) {
        this.log(`source update failed: ${error.message}`);
        return this.setState('error', { message: error.message });
      } finally {
        this.applying = null;
      }
    })();
    return this.applying;
  }

  reset() {
    fs.rmSync(this.metaPath, { force: true });
    try {
      fs.rmSync(this.sitesDir, { recursive: true, force: true });
    } catch {
      // 忽略。
    }
    this.latest = null;
    return this.setState('idle');
  }
}

module.exports = { SiteUpdater, isNewer, parts, RELEASES_URL };
