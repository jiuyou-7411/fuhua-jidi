'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { customizeSite, ensureCustomized, isCustomized } = require('../src/customize-site');

test('customizeSite removes the footer and rebrands the page', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'posewear-customize-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(root, 'index.html'),
    [
      '<html><head><title>姿势库 · 衣姿 PoseWear</title></head><body>',
      '<header class="top"><div class="tools"><button id="adultSw">18+</button></div></header>',
      '<span class="wm"><b>衣姿</b><small>PoseWear</small></span>',
      '<footer class="foot"><small>© 衣姿 PoseWear</small>',
      '<a href="#" id="privO">隐私说明</a><details id="credits">素材来源与许可</details></footer>',
      '<!-- category-index -->',
      '</body></html>',
    ].join('\n'),
  );
  fs.writeFileSync(
    path.join(root, 'i18n.js'),
    '[/^(.+) · 衣姿 PoseWear$/, (m,t) => t(m[1]) + \' · PoseWear\'],',
  );
  fs.writeFileSync(path.join(root, 'app.js'), "download('衣姿-存档.json')");

  customizeSite(root);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /衣姿/);
  assert.doesNotMatch(html, /隐私说明|素材来源与许可|GitHub/);
  assert.match(html, /<footer class="foot" hidden>/);
  assert.match(html, /id="privO"/);
  assert.match(html, /孵化基地/);
  assert.match(html, /id="incSetup"/);
  assert.match(html, /incUpdateStyle/);
  assert.match(html, /openSetup/);
  assert.ok(
    html.indexOf('id="incSetup"') < html.indexOf('id="adultSw"'),
    '设置按钮应放在顶栏工具区',
  );
  assert.equal(html.match(/id="incSetup"/g).length, 1, '顶栏只应有一个入口按钮');
  assert.doesNotMatch(html, /id="incMcp"/);

  const i18n = fs.readFileSync(path.join(root, 'i18n.js'), 'utf8');
  assert.match(i18n, /· 孵化基地\$/);
  assert.doesNotMatch(i18n, /PoseWear/);

  assert.match(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), /孵化基地-存档\.json/);
});

test('customizeSite replaces legacy update/MCP buttons with a single entry', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'posewear-legacy-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(root, 'index.html'),
    [
      '<html><head><title>孵化基地</title></head><body>',
      '<header class="top"><div class="tools">',
      '<button id="incUpdate" class="inc-upd" type="button"><span>更新</span></button>',
      '<button id="incMcp" class="inc-upd" type="button"><span>AI 接入</span></button>',
      '<button id="adultSw">18+</button>',
      '</div></header>',
      '<script>(function(){var b=document.getElementById("incUpdate");b&&b.addEventListener("click",function(){});})();</script>',
      '<script>(function(){var b=document.getElementById("incMcp");b&&b.addEventListener("click",function(){});})();</script>',
      '</body></html>',
    ].join('\n'),
  );

  customizeSite(root);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(html.match(/id="incSetup"/g).length, 1);
  assert.doesNotMatch(html, /id="incUpdate"/);
  assert.doesNotMatch(html, /id="incMcp"/);
  assert.equal(html.match(/incSetupScript/g).length, 1);
  assert.ok(html.indexOf('id="incSetup"') < html.indexOf('id="adultSw"'));
  assert.equal(isCustomized(root), true);

  // 重复执行必须幂等，不能越注入越多。
  customizeSite(root);
  const again = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(again.match(/id="incSetup"/g).length, 1);
  assert.equal(again.match(/incSetupScript/g).length, 1);
});

test('ensureCustomized repairs an already-downloaded site directory', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'posewear-ensure-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<html><head></head><body><header><div class="tools"><button id="incUpdate">更新</button></div></header></body></html>',
  );

  assert.equal(isCustomized(root), false);
  assert.equal(ensureCustomized(root), true);

  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /id="incSetup"/);
  assert.doesNotMatch(html, /id="incUpdate"/);
});
