import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { catalogIndex, catalogNames, publishedSite, readCatalog } from './catalog-source.mjs';
import { onRequest } from '../functions/api/proxy.js';
import { localEngine, localRequest } from './local-engine.mjs';

export function createPreviewServer(options = {}) {
const env = options.env || process.env;
const engine = localEngine(env);

const root = options.root || fileURLToPath(new URL('../src/', import.meta.url));
const stagedPages = options.stagedPages || env.POSEWEAR_STAGING || fileURLToPath(new URL('../dist/', import.meta.url));
const release = new URL(options.publishedSite || publishedSite).origin;
const media = options.mediaHost || 'https://pwimg.0vo.pro';
const port = Number(options.port ?? env.PORT ?? 8787);
const cacheDir = options.cacheDir || '';
const catalogDir = options.catalogDir || '';
const preferLocalCatalog = Boolean(options.preferLocalCatalog);
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml',
  '.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json'};
const catalogs = catalogNames;
let snapshot;
const statNames = {poses:'pose',depths:'depth',costumes:'cos',anime:'ani',portraits:'por',expressions:'exp',
  hair:'hair',dynasties:'dyn',scenes:'scene',lights:'light',props:'prop',furniture:'furn'};
async function discover() {
  const index = await catalogIndex(env.POSEWEAR_CATALOG_URL || publishedSite);
  const data = new Map(), counts = {};
  for (let i = 0; i < catalogs.length; i += 4) {
    await Promise.all(catalogs.slice(i,i+4).map(async name => {
      const {text,items} = await readCatalog(index,name);
      if (!items.length) throw new Error('Empty catalog: '+name);
      const publicItems = items.filter(item => !item.a);
      const key = statNames[name];
      if (key) counts[key] = [publicItems.length, items.length];
      data.set(name,text);
    }));
  }
  return {data,counts};
}
async function readCached() {
  if (!cacheDir) return null;
  try {
    return await readCatalogDir(cacheDir);
  } catch {
    return null;
  }
}
async function readCatalogDir(dir) {
  const data = new Map(), counts = {};
  for (const name of catalogs) {
    const text = await fs.readFile(path.join(dir, name+'.json'),'utf8');
    const payload = JSON.parse(text);
    const items = Array.isArray(payload) ? payload : payload.items;
    if (!Array.isArray(items) || !items.length) throw new Error('Invalid catalog: '+name);
    const key = statNames[name];
    if (key) counts[key] = [items.filter(item => !item.a).length, items.length];
    data.set(name,text);
  }
  return {data,counts};
}
async function readBundled() {
  if (!catalogDir) return null;
  try {
    return await readCatalogDir(catalogDir);
  } catch {
    return null;
  }
}
async function writeCached(result) {
  if (!cacheDir) return;
  try {
    await fs.mkdir(cacheDir,{recursive:true});
    await Promise.all([...result.data].map(([name,text]) =>
      fs.writeFile(path.join(cacheDir,name+'.json'),text,'utf8')));
  } catch {
    // 目录缓存失败不影响在线使用。
  }
}
function publishedSnapshot() {
  snapshot ??= (async () => {
    if (preferLocalCatalog) {
      const local = (await readCached()) || (await readBundled());
      if (local) {
        discover().then(writeCached).catch(() => {});
        return local;
      }
    }
    try {
      const result = await discover();
      writeCached(result);
      return result;
    } catch (error) {
      const cached = await readCached();
      if (cached) return cached;
      const bundled = await readBundled();
      if (bundled) return bundled;
      snapshot = undefined;
      throw error;
    }
  })();
  return snapshot;
}
function streamOut(res, body) {
  const stream = Readable.fromWeb(body);
  // Drop only the aborted response when upstream resets mid-stream instead of crashing the preview process.
  stream.on('error', () => { if (!res.writableEnded) res.destroy(); });
  res.on('error', () => {});
  stream.pipe(res);
}
// Local gateways (LM Studio, Ollama, magpie, one-api, ...) never send CORS headers, so the
// renderer cannot call them directly from another port. Relay loopback-only requests here.
const loopbackHosts = new Set(['127.0.0.1','localhost','::1','[::1]']);
function loopbackTarget(raw) {
  if (!raw) return null;
  let target;
  try { target = new URL(raw); } catch { return null; }
  if (!/^https?:$/.test(target.protocol)) return null;
  if (!loopbackHosts.has(target.hostname.toLowerCase())) return null;
  return target;
}
// 本机网关的端口五花八门（LM Studio 1234、Ollama 11434、one-api 3000、magpie 3425 …），
// 预设写死一个端口就会让别的用户连不上。这里只在 loopback 上探测常见端口，不扫外网。
const gatewayPorts = [8000,8080,3425,1234,11434,3000,5000,5001,4000,8081,9000,7860,8188,11435,21434,12345,6006,8888,9999,7070];
async function probeGateways() {
  const found = [];
  await Promise.all(gatewayPorts.map(async (port) => {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/v1/models`, {
        signal: AbortSignal.timeout(1200),
        redirect: 'follow',
      });
      const text = await reply.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : null;
      const json = /json/i.test(reply.headers.get('content-type') || '');
      const hasError = Boolean(data && (data.error || data.message));
      if (list) {
        found.push({ port, base: `http://127.0.0.1:${port}/v1`, models: list.length, auth: false });
      } else if ((reply.status === 401 || reply.status === 403) && (data || json)) {
        // 需要 Key 的网关同样算命中：地址对了，只是还没填密钥。
        found.push({ port, base: `http://127.0.0.1:${port}/v1`, models: 0, auth: true });
      } else if (json && hasError && reply.status === 404 && /model/i.test(text)) {
        // 有的网关不实现 /v1/models（返回 404 JSON），但错误信息提到 model，说明地址是对的。
        found.push({ port, base: `http://127.0.0.1:${port}/v1`, models: 0, auth: false });
      }
    } catch {
      // 端口没人监听或不是 OpenAI 兼容接口，忽略。
    }
  }));
  found.sort((a, b) => b.models - a.models || a.port - b.port);
  return found;
}

// magpie 的 /v1/models 只列出「当前可服务」的模型，用户登录了哪些渠道才出现哪些。
// 它自己的配置里存着全部渠道目录（plugin-providers.json），这里只读出来给前端做候选列表，
// 不碰账号、不写文件。文件不存在或格式变化时返回空数组，不影响正常拉取。
// magpie 的 outputs 元数据本身不可靠：视频模型被标成 image，dumate-image2.x 这种
// 真能出图的却被标成 text。所以按「声明是图片」或「名字像图片」两条都收，再排除视频/音频。
const MAGPIE_IMAGE_NAME = /(^|[/\-_.])(gpt-image|dall-?e|imagen|seedream|flux|stable-?diffusion|sd-?xl|midjourney|kolors|hunyuan-image|wanx|qwen-image|nano-banana|image|img)([/\-_.]|$)/i;
const MAGPIE_IMAGE_CN = /(文生图|图生图|图片生成|生图)/;
const MAGPIE_NON_IMAGE = /embed|tts|whisper|rerank|moderation|transcri|audio|speech|video|i2v|t2v/i;
// 有些渠道把纯文本模型也标成 image（例如 dumate/tmp1-model-text）。
// 名字里明确是 text/model-text 的一律当文本模型，但放行 text-to-image / t2i 这类真生图名。
const MAGPIE_TEXT_ONLY = /model-text|text-model|(^|[/\-_.])(text|chat|instruct|reasoner)([/\-_.]|$)/i;
const MAGPIE_T2I = /text-to-image|image-to-image|t2i|i2i/i;
function magpieIsImage(model) {
  const id = String(model.id || '');
  const name = String(model.name || '');
  if (MAGPIE_NON_IMAGE.test(id) || MAGPIE_NON_IMAGE.test(name)) return false;
  if (!MAGPIE_T2I.test(id) && !MAGPIE_T2I.test(name)) {
    if (MAGPIE_TEXT_ONLY.test(id) || MAGPIE_TEXT_ONLY.test(name)) return false;
  }
  const outputs = Array.isArray(model.outputs) ? model.outputs.map(item => String(item).toLowerCase()) : [];
  if (outputs.includes('image')) return true;
  return MAGPIE_IMAGE_NAME.test(id) || MAGPIE_IMAGE_NAME.test(name) || MAGPIE_IMAGE_CN.test(id) || MAGPIE_IMAGE_CN.test(name);
}
let magpieCache = { key: '', models: [] };
async function magpieCatalog() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const candidates = [
    path.join(home, '.config', 'magpie', 'plugin-providers.json'),
    path.join(home, 'AppData', 'Roaming', 'magpie', 'plugin-providers.json'),
  ];
  for (const file of candidates) {
    let stat;
    try { stat = await fs.stat(file); } catch { continue; }
    const key = file + ':' + stat.mtimeMs + ':' + stat.size;
    if (magpieCache.key === key) return magpieCache.models;
    let providers;
    try { providers = JSON.parse(await fs.readFile(file, 'utf8')); } catch { continue; }
    if (!Array.isArray(providers)) continue;
    const models = [];
    const seen = new Set();
    for (const provider of providers) {
      if (!provider || !Array.isArray(provider.models)) continue;
      for (const model of provider.models) {
        if (!model || typeof model.id !== 'string' || !model.id.trim()) continue;
        // image:true 在 magpie 里表示「能看图」，大量文本模型也带这个标记，不能拿来判断。
        if (!magpieIsImage(model)) continue;
        const id = provider.id + '/' + model.id;
        if (seen.has(id)) continue;
        seen.add(id);
        models.push({
          id,
          shortId: model.id,
          apiId: typeof model.apiId === 'string' ? model.apiId : model.id,
          provider: provider.id,
          providerName: provider.name || provider.id,
          signedIn: provider.signedIn !== false,
          outputs: Array.isArray(model.outputs) ? model.outputs : ['image'],
          image: true,
        });
      }
    }
    models.sort((a, b) => a.provider.localeCompare(b.provider) || a.shortId.localeCompare(b.shortId));
    magpieCache = { key, models };
    return models;
  }
  magpieCache = { key: '', models: [] };
  return [];
}
async function remote(res, url, method, successStatus) {
  const r = await fetch(url, { method });
  const headers = {};
  for (const key of ['content-type','cache-control']) if (r.headers.has(key)) headers[key] = r.headers.get(key);
  res.writeHead(r.ok && successStatus ? successStatus : r.status, headers);
  if (r.body) streamOut(res, r.body); else res.end();
  return r.status;
}
const server = http.createServer(async (req,res) => {
  try {
    const currentPort = server.address()?.port || port;
    if (!['127.0.0.1:'+currentPort,'localhost:'+currentPort].includes(req.headers.host)) return res.writeHead(400).end();
    const u = new URL(req.url, 'http://'+req.headers.host);
    if (u.pathname === '/api/local-gateway/probe') {
      // 同样要求自定义头，强制跨源调用先过预检，避免别的网页借客户端扫本机端口。
      if (req.headers['x-local-gateway'] !== '1') {
        return res.writeHead(403,{'content-type':'application/json'})
          .end(JSON.stringify({error:{message:'local-gateway: 缺少 x-local-gateway 头'}}));
      }
      const found = await probeGateways();
      res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      res.end(JSON.stringify({ gateways: found }));
      return;
    }
    if (u.pathname === '/api/magpie/catalog') {
      if (req.headers['x-local-gateway'] !== '1') {
        return res.writeHead(403,{'content-type':'application/json'})
          .end(JSON.stringify({error:{message:'magpie-catalog: 缺少 x-local-gateway 头'}}));
      }
      const models = await magpieCatalog();
      res.writeHead(200,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
      res.end(JSON.stringify({ models }));
      return;
    }
    if (u.pathname === '/api/local-gateway') {
      if (!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(req.method)) return res.writeHead(405).end();
      // The custom header forces a preflight for any cross-origin caller, which keeps other
      // pages on this machine from using the app as a blind loopback proxy.
      const target = req.headers['x-local-gateway'] === '1' ? loopbackTarget(req.headers['x-target-url']) : null;
      if (!target) {
        return res.writeHead(403,{'content-type':'application/json'})
          .end(JSON.stringify({error:{message:'local-gateway: 仅允许转发到本机地址（127.0.0.1 / localhost / ::1）'}}));
      }
      const headers = {};
      for (const key of ['authorization','content-type','accept','x-goog-api-key','x-api-key','openai-organization','openai-project']) {
        if (req.headers[key]) headers[key] = req.headers[key];
      }
      const controller = new AbortController();
      res.once('close',()=>{ if(!res.writableEnded) controller.abort(); });
      let reply;
      try {
        reply = await fetch(target, {
          method: req.method, headers, signal: controller.signal, redirect: 'follow',
          ...(['GET','HEAD'].includes(req.method) ? {} : { body: Readable.toWeb(req), duplex: 'half' })
        });
      } catch (error) {
        if (!res.writableEnded) {
          const code = error?.cause?.code || error?.code || error?.message || 'unknown';
          res.writeHead(502,{'content-type':'application/json'})
            .end(JSON.stringify({error:{message:'无法连接本机网关（'+code+'），请确认它正在运行且端口正确'}}));
        }
        return;
      }
      const out = {};
      for (const key of ['content-type','cache-control','content-disposition','etag','last-modified']) {
        if (reply.headers.has(key)) out[key] = reply.headers.get(key);
      }
      res.writeHead(reply.status, out);
      if (reply.body) streamOut(res, reply.body); else res.end();
      return;
    }
    if (u.pathname.startsWith('/api/local/')) {
      const controller = new AbortController();
      res.once('close',()=>{ if(!res.writableEnded) controller.abort(); });
      const request = new Request(u,{method:req.method,headers:req.headers,signal:controller.signal,
        ...(req.method==='POST'?{body:Readable.toWeb(req),duplex:'half'}:{})});
      const reply = await localRequest(engine,request);
      res.writeHead(reply.status,Object.fromEntries(reply.headers));
      if(reply.body) streamOut(res, reply.body); else res.end();
      return;
    }
    if (u.pathname === '/api/proxy') {
      const request = new Request(u,{method:req.method,headers:req.headers,
        ...(req.method === 'POST' ? {body:Readable.toWeb(req),duplex:'half'} : {})});
      const response = await onRequest({request,env});
      res.writeHead(response.status,Object.fromEntries(response.headers));
      if (response.body) streamOut(res, response.body); else res.end();
      return;
    }
    if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
    const name = u.pathname.slice(1).replace(/\.json$/,'');
    if (u.pathname === '/'+name+'.json' && catalogs.includes(name)) {
      const {data} = await publishedSnapshot();
      res.writeHead(200,{'content-type':mime['.json'],'cache-control':'no-cache'}).end(data.get(name));
      return;
    }
    const rel = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    if (/^[a-zA-Z0-9.-]+$/.test(rel) && rel !== '.' && rel !== '..') {
      try {
        let content = await fs.readFile(path.join(root,rel));
        if (rel === 'index.html') {
          const {counts} = await publishedSnapshot();
          content = content.toString().replace(/<b data-stat="(\w+)"[^>]*>[^<]*<\/b>/g, (_,key) => {
            const [visible,total] = counts[key];
            return `<b data-stat="${key}" data-n="${visible}" data-na="${total}">${visible.toLocaleString('en-US')}</b>`;
          });
        }
        if (rel === 'index.html' && engine) {
          const preset = engine.preset ? ' data-local-preset="1"' : '';
          content = content.toString().replace('<html ',`<html data-local-engine="${engine.name}"${preset} `);
        }
        if (rel === 'app.js') content = content.toString().replace("const AH='';","const AH='"+media+"/';");
        res.writeHead(200,{'content-type':mime[path.extname(rel)] || 'application/octet-stream','cache-control':'no-store'}).end(content);
        return;
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    // Static pages use the theme asset from the same build as their HTML.
    if (/^\/assets\/theme\.[0-9a-f]{10}\.js$/.test(u.pathname)) {
      try {
        const script = await fs.readFile(path.join(stagedPages,u.pathname));
        return res.writeHead(200,{'content-type':mime['.js']}).end(script);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await remote(res,release+u.pathname,req.method);
      return;
    }
    const seoRoute = /^\/(?:en|pose|costume|anime|portrait|tag)\/[\w/-]*$/.test(u.pathname);
    if (seoRoute) {
      try {
        const html = await fs.readFile(path.join(stagedPages,u.pathname,'index.html'));
        return res.writeHead(200,{'content-type':mime['.html'],'cache-control':'no-cache'}).end(html);
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
      }
    }
    if (seoRoute || /^\/[pcareysltf]\/(?:m|i)\/[\w.%-]+\.webp$/.test(u.pathname)) {
      await remote(res,release+u.pathname,req.method);
      return;
    }
    if ((req.headers.accept || '').includes('text/html')) {
      try {
        const html = await fs.readFile(path.join(stagedPages,'404.html'));
        return res.writeHead(404,{'content-type':mime['.html']}).end(html);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      // The published 404 document itself returns 200. Keep the unknown route a 404.
      await remote(res,release+'/404.html',req.method,404);
      return;
    }
    res.writeHead(404).end();
  } catch (error) {
    if (!res.headersSent) res.writeHead(502,{'content-type':'text/plain; charset=utf-8'});
    res.end('Preview unavailable: '+error.message);
  }
});

return server;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const server = createPreviewServer();
  server.listen(Number(process.env.PORT || 8787),'127.0.0.1',() => console.log('PoseWear: http://127.0.0.1:'+server.address().port+'/'));
}
