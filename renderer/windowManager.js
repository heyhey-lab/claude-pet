'use strict';

const path = require('path');
const { BrowserWindow, Notification, screen } = require('electron');
const { PetStateMachine } = require('./stateMachine');
const store = require('./configStore');

function fireOsNotification(notify) {
  if (!notify || !store.osNotifyEnabled() || !Notification.isSupported()) return;
  new Notification({ title: notify.title || 'claude-pet', body: notify.body || '', silent: false }).show();
}

const FRAME_W = 192;
const FRAME_H = 208;
const BUBBLE_SPACE = 96; // ペット上部の吹き出し用スペース
const INACTIVITY_HIDE_MS = 10 * 60 * 1000; // プロジェクトウィンドウの自動非表示までの無活動時間
const SESSION_END_HIDE_MS = 6000; // 「おつかれさま！」の吹き出しを見せてから隠すまで

/** 倍率からウィンドウサイズを算出（ペット＋吹き出し領域） */
function winSizeForScale(scale) {
  const w = Math.max(Math.round(FRAME_W * scale) + 40, 220);
  const h = Math.round(FRAME_H * scale) + BUBBLE_SPACE + 16;
  return { w, h };
}

/** ウィンドウが画面内に収まるよう座標を補正（はみ出し防止） */
function clampToScreen(x, y, w, h) {
  const disp = screen.getDisplayNearestPoint({ x, y }) || screen.getPrimaryDisplay();
  const wa = disp.workArea;
  return {
    x: Math.min(Math.max(x, wa.x), wa.x + wa.width - w),
    y: Math.min(Math.max(y, wa.y), wa.y + wa.height - h),
  };
}

/**
 * プロジェクトごとのペットウィンドウ＋状態マシンを管理する。
 * - 'default'ウィンドウは常時表示（未登録プロジェクトの活動もここに集約）
 * - config.projectsに登録されたプロジェクトは専用ウィンドウ（活動中のみ表示）
 */
class WindowManager {
  constructor() {
    this.entries = new Map(); // key -> {win, machine, lastActivity, hideTimer}
    // 非デフォルトウィンドウの無活動チェック
    this.sweepInterval = setInterval(() => this._sweep(), 60 * 1000);
  }

  /** アプリ起動時: 常時表示のdefaultウィンドウを作る */
  init() {
    this.ensure(store.DEFAULT_KEY);
  }

  /** hookイベントの入口 */
  handleEvent(payload) {
    const key = store.resolveProjectKey(payload.cwd);
    const entry = this.ensure(key);
    entry.lastActivity = Date.now();
    clearTimeout(entry.hideTimer);

    if (!entry.win.isDestroyed() && !entry.win.isVisible()) entry.win.show();
    entry.machine.handleEvent(payload);

    // セッション終了: 挨拶を見せてからプロジェクトウィンドウを隠す（defaultは常時表示のまま）
    if (payload.hook_event_name === 'SessionEnd' && key !== store.DEFAULT_KEY) {
      entry.hideTimer = setTimeout(() => {
        if (!entry.win.isDestroyed()) entry.win.hide();
      }, SESSION_END_HIDE_MS);
    }
  }

  /**
   * 汎用イベント口。Claude Code以外の任意の駆動源（Lark・ブラウザ拡張・自作スクリプト等）から
   * ペットの状態・吹き出し・OS通知を直接指定して駆動する。
   * @param {{project?:string, state?:string, message?:string, title?:string, os?:boolean, ttl?:number, source?:string}} body
   */
  notify(body = {}) {
    const key = store.resolveProjectKey(body.project);
    const entry = this.ensure(key);
    entry.lastActivity = Date.now();
    clearTimeout(entry.hideTimer);
    if (!entry.win.isDestroyed() && !entry.win.isVisible()) entry.win.show();

    const bubble = typeof body.message === 'string' ? body.message : null;
    // os が明示trueのときOS通知（bubble/titleを流用）。既定はconfigのosNotifyに従う
    const wantOs = body.os === true || (body.os == null && bubble);
    const notify = wantOs
      ? { title: body.title || body.source || 'claude-pet', body: bubble || body.title || '' }
      : null;

    entry.machine.custom({
      state: body.state || 'wave',
      bubble,
      holdMs: Number.isFinite(body.ttl) ? body.ttl : 4000,
      notify,
    });
  }

  /** ウィンドウ＋状態マシンを取得（なければ作成） */
  ensure(key) {
    let entry = this.entries.get(key);
    if (entry && !entry.win.isDestroyed()) return entry;

    const win = this._createWindow(key);
    const machine = new PetStateMachine();
    machine.on('state', ({ state, bubble, notify }) => {
      if (!win.isDestroyed()) win.webContents.send('pet-state', { state, bubble });
      fireOsNotification(notify);
    });

    entry = { key, win, machine, lastActivity: Date.now(), hideTimer: null };
    this.entries.set(key, entry);
    return entry;
  }

  /** webContentsからentryを逆引き（IPCハンドラ用） */
  entryFor(webContents) {
    for (const entry of this.entries.values()) {
      if (!entry.win.isDestroyed() && entry.win.webContents === webContents) return entry;
    }
    return null;
  }

  /** ペット割り当て変更後などに、該当ウィンドウへ新しいスプライトを送る */
  refreshPet(key) {
    const entry = this.entries.get(key);
    if (entry && !entry.win.isDestroyed()) {
      entry.win.webContents.send('pet-updated');
    }
  }

  refreshAll() {
    for (const entry of this.entries.values()) {
      if (!entry.win.isDestroyed()) entry.win.webContents.send('pet-updated');
    }
  }

  getStatus() {
    const projects = {};
    for (const [key, entry] of this.entries) {
      projects[key] = {
        state: entry.machine.current,
        sticky: entry.machine.sticky,
        visible: !entry.win.isDestroyed() && entry.win.isVisible(),
      };
    }
    return { projects };
  }

  _createWindow(key) {
    const saved = store.readWindowState().positions[key];
    const display = screen.getPrimaryDisplay().workArea;
    const { w: winW, h: winH } = winSizeForScale(store.petScale());
    let x;
    let y;
    if (saved && Number.isInteger(saved.x)) {
      ({ x, y } = saved);
    } else {
      // デフォルトは右下、追加ウィンドウは左へカスケード
      const index = this.entries.size;
      x = display.x + display.width - winW - 24 - index * (winW + 12);
      y = display.y + display.height - winH - 24;
    }
    ({ x, y } = clampToScreen(x, y, winW, winH));

    const win = new BrowserWindow({
      width: winW,
      height: winH,
      x,
      y,
      transparent: true,
      frame: false,
      resizable: false,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      fullscreenable: false,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(path.join(__dirname, 'index.html'));

    win.on('moved', () => {
      const [wx, wy] = win.getPosition();
      store.saveWindowPosition(key, wx, wy);
    });

    return win;
  }

  /** サイズ変更を全ウィンドウに反映（下端を固定してリサイズ＋再描画） */
  applyScale() {
    const { w, h } = winSizeForScale(store.petScale());
    for (const entry of this.entries.values()) {
      if (entry.win.isDestroyed()) continue;
      const [x, y] = entry.win.getPosition();
      const [, oldH] = entry.win.getSize();
      const c = clampToScreen(x, y + (oldH - h), w, h); // 下端を固定しつつ画面内に収める
      entry.win.setBounds({ x: c.x, y: c.y, width: w, height: h });
      store.saveWindowPosition(entry.key, c.x, c.y);
      entry.win.webContents.send('pet-updated'); // rendererにcanvas再サイズさせる
    }
  }

  /** 無活動のプロジェクトウィンドウを隠す（defaultは対象外） */
  _sweep() {
    const now = Date.now();
    for (const [key, entry] of this.entries) {
      if (key === store.DEFAULT_KEY || entry.win.isDestroyed()) continue;
      if (entry.win.isVisible() && now - entry.lastActivity > INACTIVITY_HIDE_MS) {
        entry.win.hide();
      }
    }
  }
}

module.exports = { WindowManager, winSizeForScale };
