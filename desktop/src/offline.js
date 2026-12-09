'use strict';

const params = new URLSearchParams(location.search);
const code = params.get('code') || '';
const desc = params.get('desc') || '网络连接失败';
const target = params.get('url') || 'https://posewear.pages.dev/';

document.getElementById('detail').textContent = code ? `${desc}（${code}）` : desc;

document.getElementById('retry').addEventListener('click', () => {
  window.posewearClient.retry();
});

document.getElementById('browser').addEventListener('click', () => {
  window.posewearClient.openExternal(target);
});
