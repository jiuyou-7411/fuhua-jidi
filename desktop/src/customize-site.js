'use strict';

const fs = require('node:fs');
const path = require('node:path');

const BRAND = '孵化基地';
const FOOTER_PLACEHOLDER =
  '<footer class="foot" hidden><a id="privO" hidden></a><!-- category-index --></footer>';

const SETUP_BUTTON = [
  '<button id="incSetup" class="inc-upd" type="button" title="设置（AI 接入 · 源码更新，Ctrl+,）" aria-label="设置">',
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">',
  '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/>',
  '<circle cx="15" cy="7" r="2.4"/><circle cx="9" cy="17" r="2.4"/>',
  '</svg><span>设置</span><i class="inc-dot" hidden></i></button>',
].join('');

const UPDATE_STYLE = [
  '<style id="incUpdateStyle">',
  '.inc-upd{position:relative;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;',
  'margin-right:2px;border:1px solid var(--line2,#e3e3e3);border-radius:99px;background:transparent;',
  'color:var(--tx2,#555);font-size:12.5px;font-weight:600;cursor:pointer;',
  'transition:background .16s,color .16s,border-color .16s}',
  '.inc-upd:hover{background:var(--sf,#f5f5f5);color:var(--tx,#111)}',
  '.inc-upd:active{transform:translateY(.5px)}',
  '.inc-upd:focus-visible{outline:2px solid var(--ac,#ff2442);outline-offset:2px}',
  '.inc-upd svg{width:16px;height:16px}',
  '.inc-dot{position:absolute;top:3px;right:5px;width:8px;height:8px;border-radius:50%;',
  'background:var(--ac,#ff2442);box-shadow:0 0 0 2px var(--bg,#fff)}',
  '.inc-upd.inc-float{position:fixed;top:14px;right:150px;z-index:9999;',
  'background:var(--bg,#fff);box-shadow:0 2px 10px rgba(0,0,0,.12)}',
  '@media (max-width:1100px){.inc-upd span{display:none}.inc-upd{padding:0 9px}}',
  '</style>',
].join('');

const SETUP_SCRIPT = [
  '<script id="incSetupScript">',
  '(function(){',
  'var b=document.getElementById("incSetup");if(!b)return;',
  'b.addEventListener("click",function(){',
  'var c=window.posewearClient;',
  'if(c&&c.openSetup)c.openSetup();',
  'else if(c&&c.openUpdate)c.openUpdate();',
  '});',
  'var d=b.querySelector(".inc-dot");var c=window.posewearClient;',
  'if(c&&c.onSourceState)c.onSourceState(function(s){',
  'if(!d||!s)return;d.hidden=s.status!=="available";',
  'if(s.status==="available")b.title="发现新版本 "+(s.latestTag||"")+"，点击更新";',
  'else b.title="设置（AI 接入 · 源码更新，Ctrl+,）";',
  '});',
  '})();',
  '</script>',
].join('');

// 本机网关（LM Studio / Ollama / magpie / one-api 等）不会返回 CORS 头，页面在不同端口
// 直连就会被同源策略拦掉。这里把指向 loopback 的 fetch 改走客户端自带的同源转发。
const LOCAL_GATEWAY_SCRIPT = [
  '<script id="incLocalGateway">',
  '(function(){',
  'var native=window.fetch;if(!native||window.__incLocalGateway)return;window.__incLocalGateway=1;',
  'var LOOP=/^(127(\\.\\d{1,3}){3}|localhost|\\[::1\\])$/i;',
  'function loopback(u){try{var t=new URL(u,location.href);',
  'return /^https?:$/.test(t.protocol)&&LOOP.test(t.hostname)&&t.origin!==location.origin}catch(e){return false}}',
  'function relay(url,init){var headers=new Headers(init&&init.headers||undefined);',
  'headers.set("x-target-url",url);headers.set("x-local-gateway","1");',
  'var next={};if(init)for(var k in init)next[k]=init[k];next.headers=headers;',
  'return native.call(window,"/api/local-gateway",next)}',
  // 网关端口写错（比如预设默认 8000，实际 3425）时，502 后自动探测本机端口并换端口重试一次。
  'var probing=null;function probe(){if(!probing)probing=native.call(window,"/api/local-gateway/probe",{',
  'headers:{"x-local-gateway":"1"},cache:"no-store"}).then(function(r){return r.ok?r.json():null})',
  '.then(function(d){return d&&d.gateways&&d.gateways.length?d.gateways:null}).catch(function(){return null})',
  '.then(function(v){probing=null;return v});return probing}',
  'function repoint(url,init){var t=new URL(url);',
  'return probe().then(function(list){if(!list)return null;',
  'var oldPort=t.port||(t.protocol==="https:"?"443":"80");',
  'var pick=list.filter(function(g){return String(g.port)!==oldPort})[0];if(!pick)return null;',
  't.host=pick.base.replace(/^https?:\\/\\//,"").replace(/\\/v1\\/?$/,"");',
  'return relay(t.href,init)})}',
  'window.fetch=function(input,init){try{',
  'if(typeof input==="string"||input instanceof URL){',
  'if(loopback(String(input))){var u=new URL(String(input),location.href).href;',
  'return relay(u,init).then(function(r){if(r.status!==502)return r;',
  'return repoint(u,init).then(function(next){return next||r})})}',
  '}else if(input&&typeof input==="object"&&input.url&&loopback(input.url)){',
  'var opts={method:input.method,headers:new Headers(input.headers),signal:input.signal};',
  'if(input.method!=="GET"&&input.method!=="HEAD"&&input.body){opts.body=input.body;opts.duplex="half"}',
  'return relay(input.url,opts).then(function(r){if(r.status!==502)return r;',
  'return repoint(input.url,opts).then(function(next){return next||r})})}}catch(e){}',
  'return native.apply(window,arguments)};',
  '})();',
  '</script>',
].join('');

// 旧版注入过「更新」「AI 接入」两个按钮，这里统一清掉，避免升级后残留两个入口。
function stripLegacyButtons(html) {
  let output = html
    .replace(/<button id="incUpdate"[\s\S]*?<\/button>/g, '')
    .replace(/<button id="incMcp"[\s\S]*?<\/button>/g, '');
  output = output.replace(
    /<script>\(function\(\)\{var b=document\.getElementById\("incUpdate"\)[\s\S]*?<\/script>/g,
    '',
  );
  output = output.replace(
    /<script>\(function\(\)\{var b=document\.getElementById\("incMcp"\)[\s\S]*?<\/script>/g,
    '',
  );
  return output;
}

function injectSetupButton(html) {
  let output = stripLegacyButtons(html);
  if (!output.includes('id="incSetup"')) {
    if (output.includes('<div class="tools">')) {
      output = output.replace('<div class="tools">', `<div class="tools">${SETUP_BUTTON}`);
    } else if (output.includes('id="adultSw"')) {
      output = output.replace('id="adultSw"', `${SETUP_BUTTON}<button id="adultSw"`);
    } else if (output.includes('</header>')) {
      output = output.replace('</header>', `${SETUP_BUTTON}</header>`);
    } else {
      const floating = SETUP_BUTTON.replace('class="inc-upd"', 'class="inc-upd inc-float"');
      if (/<body[^>]*>/.test(output)) {
        output = output.replace(/<body([^>]*)>/, `<body$1>${floating}`);
      } else if (/<html[^>]*>/.test(output)) {
        output = output.replace(/<html([^>]*)>/, `<html$1>${floating}`);
      } else {
        output = floating + output;
      }
    }
  }
  if (!output.includes('incUpdateStyle')) {
    output = output.includes('</head>')
      ? output.replace('</head>', `${UPDATE_STYLE}</head>`)
      : UPDATE_STYLE + output;
  }
  if (!output.includes('incSetupScript')) {
    output = output.includes('</body>')
      ? output.replace('</body>', `${SETUP_SCRIPT}</body>`)
      : output + SETUP_SCRIPT;
  }
  if (!output.includes('incLocalGateway')) {
    output = output.includes('<head>')
      ? output.replace('<head>', `<head>${LOCAL_GATEWAY_SCRIPT}`)
      : LOCAL_GATEWAY_SCRIPT + output;
  }
  return output;
}

function replaceAll(text, from, to) {
  return text.split(from).join(to);
}

function customizeIndex(html) {
  let output = html.replace(/<footer class="foot">[\s\S]*?<\/footer>/, FOOTER_PLACEHOLDER);
  output = replaceAll(output, '<b>衣姿</b><small>PoseWear</small>', `<b>${BRAND}</b><small>Incubator</small>`);
  output = replaceAll(output, '衣姿 PoseWear', BRAND);
  output = replaceAll(output, '衣姿 PoseWear 首页', `${BRAND} 首页`);
  output = replaceAll(output, '衣姿', BRAND);
  return injectSetupButton(output);
}

function customizeI18n(text) {
  let output = replaceAll(text, "t(m[1]) + ' · PoseWear'", `t(m[1]) + ' · ${BRAND}'`);
  output = replaceAll(output, '衣姿 PoseWear', BRAND);
  output = replaceAll(output, '衣姿', BRAND);
  output = output.replace(/Pose\s*Wear/g, BRAND);
  return output;
}

function customizeFile(root, name, transform) {
  const file = path.join(root, name);
  try {
    const input = fs.readFileSync(file, 'utf8');
    const output = transform(input);
    if (output !== input) fs.writeFileSync(file, output, 'utf8');
  } catch {
    // 上游若调整了文件结构，跳过该文件而不是中断更新。
  }
}

function customizeSite(root) {
  customizeFile(root, 'index.html', customizeIndex);
  customizeFile(root, 'i18n.js', customizeI18n);
  for (const name of ['app.js', 'history.js', 'recipes.js', 'studio.js', 'board-export.js']) {
    customizeFile(root, name, (text) => {
      let output = replaceAll(text, '衣姿 PoseWear', BRAND);
      output = replaceAll(output, '衣姿-', `${BRAND}-`);
      output = replaceAll(output, "fillText('PoseWear'", `fillText('${BRAND}'`);
      output = replaceAll(output, "measureText('PoseWear')", `measureText('${BRAND}')`);
      output = replaceAll(output, "app: 'PoseWear'", `app: '${BRAND}'`);
      return output;
    });
  }
}

// 判断某个站点目录是否已经带上了设置入口（用于更新后自检）。
function isCustomized(root) {
  try {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    return (
      html.includes('id="incSetup"') &&
      html.includes('incUpdateStyle') &&
      html.includes('incSetupScript') &&
      html.includes('incLocalGateway')
    );
  } catch {
    return false;
  }
}

// 已下载到本地的旧版源码目录，启动时补注入一次，不需要重新下载。
function ensureCustomized(root) {
  if (!isCustomized(root)) customizeSite(root);
  return isCustomized(root);
}

module.exports = { customizeSite, ensureCustomized, isCustomized, BRAND };
