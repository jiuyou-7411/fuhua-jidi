'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { screen } = require('electron');

const DEFAULT_BOUNDS = { width: 1320, height: 880 };

function stateFile(userData) {
  return path.join(userData, 'window-state.json');
}

function isVisible(bounds) {
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return (
      bounds.x + bounds.width > area.x + 40 &&
      bounds.x < area.x + area.width - 40 &&
      bounds.y + 40 > area.y &&
      bounds.y < area.y + area.height - 40
    );
  });
}

function load(userData) {
  try {
    const data = JSON.parse(fs.readFileSync(stateFile(userData), 'utf8'));
    const bounds = {
      x: Number(data.x),
      y: Number(data.y),
      width: Math.max(960, Number(data.width) || DEFAULT_BOUNDS.width),
      height: Math.max(640, Number(data.height) || DEFAULT_BOUNDS.height),
    };
    if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && isVisible(bounds)) {
      return { ...bounds, maximized: Boolean(data.maximized) };
    }
    return { ...DEFAULT_BOUNDS, maximized: Boolean(data.maximized) };
  } catch {
    return { ...DEFAULT_BOUNDS, maximized: false };
  }
}

function save(userData, win) {
  if (!win || win.isDestroyed()) return;
  const maximized = win.isMaximized();
  const bounds = maximized ? win.getNormalBounds() : win.getBounds();
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(
      stateFile(userData),
      JSON.stringify({ ...bounds, maximized }, null, 2),
      'utf8',
    );
  } catch {
    // 窗口状态只是便利功能，写失败不影响使用。
  }
}

module.exports = { load, save, DEFAULT_BOUNDS };
