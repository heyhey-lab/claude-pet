'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { app, BrowserWindow, Menu, ipcMain, screen } = require('electron');
const { startServer, DEFAULT_PORT } = require('./server');
const { WindowManager, winSizeForScale } = require('./windowManager');
const store = require('./configStore');

// 多重起動防止（LaunchAgentと手動起動が重なった場合など）
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const windows = new WindowManager();

// ---- IPC（ウィンドウ側からの操作） ----

// ドラッグ移動: mousedown中はカーソル位置を追従（-webkit-app-region: dragだとclickが取れないため手動実装）
let dragInterval = null;
ipcMain.on('drag-start', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  if (dragInterval) clearInterval(dragInterval);
  const cursor = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();
  const offsetX = cursor.x - wx;
  const offsetY = cursor.y - wy;
  let lastX = cursor.x;
  e.sender.send('drag-move', { dragging: true });
  dragInterval = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    win.setPosition(p.x - offsetX, p.y - offsetY);
    const dx = p.x - lastX;
    lastX = p.x;
    // 進行方向を向く（右移動=標準, 左移動=反転）。微小な揺れは無視
    if (Math.abs(dx) >= 2) e.sender.send('drag-move', { facing: dx > 0 ? 1 : -1 });
  }, 16);
});

ipcMain.on('drag-end', (e) => {
  if (dragInterval) clearInterval(dragInterval);
  dragInterval = null;
  e.sender.send('drag-move', { dragging: false });
  const entry = windows.entryFor(e.sender);
  if (entry) {
    const [wx, wy] = entry.win.getPosition();
    store.saveWindowPosition(entry.key, wx, wy);
  }
});

ipcMain.on('poke', (e, level) => {
  const entry = windows.entryFor(e.sender);
  if (entry) entry.machine.poke(level);
});

// ドラッグでのサイズ変更。掴んだ位置の下端を固定し、上へドラッグで拡大／下で縮小。
// 位置は固定せず、ユーザーが置いた場所を基準にする。
let resizeState = null;
ipcMain.on('resize-start', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (!win) return;
  if (resizeState) clearInterval(resizeState.timer);
  const [x, y] = win.getPosition();
  const [w, h] = win.getSize();
  const startScale = store.petScale();
  resizeState = {
    win,
    sender: e.sender,
    rightX: x + w, // 右端を固定
    bottomY: y + h, // 下端を固定（足元が動かない）
    startCursorX: screen.getCursorScreenPoint().x,
    startScale,
    scale: startScale,
  };
  resizeState.timer = setInterval(() => {
    const p = screen.getCursorScreenPoint();
    const dx = resizeState.startCursorX - p.x; // 左へ動かすと正（左下グリップを引き出す）
    let scale = resizeState.startScale + dx / 220; // 220pxで約+1.0
    scale = Math.min(1.8, Math.max(0.5, scale));
    resizeState.scale = scale;
    const { w: ww, h: wh } = winSizeForScale(scale);
    win.setBounds({ x: resizeState.rightX - ww, y: resizeState.bottomY - wh, width: ww, height: wh });
    e.sender.send('resize-scale', scale);
  }, 16);
});

ipcMain.on('resize-end', (e) => {
  if (!resizeState) return;
  clearInterval(resizeState.timer);
  store.setScale(resizeState.scale); // 確定した倍率を保存
  const entry = windows.entryFor(e.sender);
  if (entry) {
    const [wx, wy] = entry.win.getPosition();
    store.saveWindowPosition(entry.key, wx, wy);
  }
  resizeState = null;
});

// 単発クリックで対象アプリ（既定: Claude）を前面に。非表示/最小化でも復帰する。
ipcMain.on('show-claude', () => {
  const appName = store.focusAppName();
  // open -a は 未起動なら起動、隠れていれば前面化する最も確実な方法
  execFile('open', ['-a', appName], (err) => {
    if (err) {
      // フォールバック: AppleScriptでactivate
      execFile('osascript', ['-e', `tell application "${appName}" to activate`], () => {});
    }
  });
});

ipcMain.on('show-menu', (e) => {
  const entry = windows.entryFor(e.sender);
  if (!entry) return;
  const config = store.readConfig();
  const currentPetId = store.petIdForKey(entry.key, config);

  // pet切替サブメニュー: 選ぶとこのウィンドウ（default or プロジェクト）への割り当てを書き換える
  const petItems = store.listPets().map((pet) => ({
    label: pet.displayName,
    type: 'radio',
    checked: pet.id === currentPetId,
    click: () => {
      const latest = store.readConfig();
      if (entry.key === store.DEFAULT_KEY) {
        latest.defaultPetId = pet.id;
      } else {
        latest.projects[entry.key] = pet.id;
      }
      store.writeConfig(latest);
      windows.refreshPet(entry.key);
    },
  }));

  // サイズサブメニュー
  const currentScale = store.petScale(config);
  const sizeOptions = [
    { label: '小', value: 0.6 },
    { label: '中', value: 0.9 },
    { label: '大', value: 1.2 },
    { label: '特大', value: 1.5 },
  ];
  const sizeItems = sizeOptions.map((o) => ({
    label: o.label,
    type: 'radio',
    checked: Math.abs(currentScale - o.value) < 0.01,
    click: () => {
      store.setScale(o.value);
      windows.applyScale();
    },
  }));

  const menu = Menu.buildFromTemplate([
    { label: entry.key === store.DEFAULT_KEY ? 'デフォルトペット' : entry.key, enabled: false },
    { type: 'separator' },
    { label: 'pet切替', submenu: petItems.length ? petItems : [{ label: '（petがありません）', enabled: false }] },
    { label: 'サイズ', submenu: sizeItems },
    {
      label: 'OS通知を出す',
      type: 'checkbox',
      checked: store.osNotifyEnabled(config),
      click: (item) => store.setOsNotify(item.checked),
    },
    { label: '隠す（次のアクティビティで再表示）', click: () => entry.win.hide() },
    { type: 'separator' },
    { label: '終了', click: () => app.quit() },
  ]);
  menu.popup({ window: entry.win });
});

// ペットアセットをレンダラーに渡す。
// スプライトシートはdata URLで渡す（file://やカスタムプロトコルだと
// canvasが汚染されgetImageDataによるフレーム数検出が失敗するため）
ipcMain.handle('get-pet', (e) => {
  const entry = windows.entryFor(e.sender);
  const key = entry ? entry.key : store.DEFAULT_KEY;
  const config = store.readConfig();
  const petId = store.petIdForKey(key, config);
  const petDir = store.resolvePetDir(petId) || store.resolvePetDir(config.defaultPetId) || store.resolvePetDir('crimson-click');
  if (!petDir) return { spritesheetUrl: null };

  let sheetFile = 'spritesheet.webp';
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(petDir, 'pet.json'), 'utf8'));
    if (typeof meta.spritesheetPath === 'string') sheetFile = meta.spritesheetPath;
  } catch (_) {
    // pet.jsonが壊れていてもデフォルトのファイル名で続行
  }

  const sheet = fs.readFileSync(path.join(petDir, sheetFile));
  const mime = sheetFile.endsWith('.png') ? 'image/png' : 'image/webp';
  return {
    petDir,
    scale: store.petScale(config),
    spritesheetUrl: `data:${mime};base64,${sheet.toString('base64')}`,
  };
});

// ---- 起動 ----

app.whenReady().then(async () => {
  // Dockアイコンは出さない（常駐ペットなので）
  if (process.platform === 'darwin' && app.dock) app.dock.hide();

  store.seedDefaults();
  windows.init();

  try {
    await startServer({
      port: DEFAULT_PORT,
      onEvent: (payload) => windows.handleEvent(payload),
      onNotify: (body) => windows.notify(body),
      getStatus: () => windows.getStatus(),
    });
    store.writeBridgeInfo(DEFAULT_PORT);
    console.log(`claude-pet: listening on http://127.0.0.1:${DEFAULT_PORT}`);
  } catch (err) {
    console.error('claude-pet: サーバー起動失敗（ポート使用中？）', err.message);
  }
});

// 全ウィンドウが閉じても常駐を続ける（メニューの「終了」でのみ終了）
app.on('window-all-closed', () => {});
