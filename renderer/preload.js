'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petApi', {
  /** 状態変化の購読: cb({state, bubble}) */
  onState: (cb) => ipcRenderer.on('pet-state', (_e, data) => cb(data)),
  /** pet割り当て変更の通知（スプライト再読み込み用） */
  onPetUpdated: (cb) => ipcRenderer.on('pet-updated', () => cb()),
  /** ペットアセット情報の取得 */
  getPet: () => ipcRenderer.invoke('get-pet'),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragEnd: () => ipcRenderer.send('drag-end'),
  /** ドラッグ中の {dragging, facing} 通知の購読 */
  onDragMove: (cb) => ipcRenderer.on('drag-move', (_e, data) => cb(data)),
  /** クリックリアクション（level: 1=poke / 2=はしゃぐ / 4=大はしゃぎ） */
  poke: (level = 1) => ipcRenderer.send('poke', level),
  /** Claude（対象アプリ）を前面に出す */
  showClaude: () => ipcRenderer.send('show-claude'),
  /** ドラッグでのサイズ変更 */
  resizeStart: () => ipcRenderer.send('resize-start'),
  resizeEnd: () => ipcRenderer.send('resize-end'),
  /** リサイズ中に main から送られてくる新しい倍率の購読 */
  onResizeScale: (cb) => ipcRenderer.on('resize-scale', (_e, s) => cb(s)),
  /** 右クリックメニュー表示 */
  showMenu: () => ipcRenderer.send('show-menu'),
});
