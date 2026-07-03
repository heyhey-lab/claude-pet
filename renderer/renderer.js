'use strict';

// スプライトシート仕様（Codex pet互換）: 8列 x 9行、1コマ192x208px
const FRAME_W = 192;
const FRAME_H = 208;
const COLS = 8;
const ROWS = 9;
let scale = 0.9; // 画面上の表示倍率（設定で変更可能）
const FPS = 6; // アニメ再生速度（Codex準拠: 6fps）

// 状態名 → スプライト行番号
const STATE_ROWS = {
  idle: 0,
  wave: 1,
  run: 2,
  failed: 3,
  review: 4,
  jump: 5,
};

const BUBBLE_HOLD_MS = 4000;

const canvas = document.getElementById('pet-canvas');
const ctx = canvas.getContext('2d');
const bubbleEl = document.getElementById('bubble');
const petEl = document.querySelector('.pet');

function applyCanvasSize() {
  canvas.width = FRAME_W * scale * devicePixelRatio;
  canvas.height = FRAME_H * scale * devicePixelRatio;
  canvas.style.width = `${FRAME_W * scale}px`;
  canvas.style.height = `${FRAME_H * scale}px`;
}
applyCanvasSize();

let sheet = null;
let framesPerRow = new Array(ROWS).fill(COLS);
let currentRow = STATE_ROWS.idle;
let frameIndex = 0;
let lastFrameTime = 0;
let bubbleTimer = null;
let facing = 1; // 1=標準(右向き) / -1=左向き。ドラッグ方向で反転
let dragging = false; // ドラッグ中はrunアニメを再生

/**
 * 各行の実フレーム数を検出する。
 * 行によってコマ数が異なり（例: 6コマ）、残りのセルは完全透明のため、
 * 透明セルを再生すると点滅して見える。左から連続する非透明セル数を数える。
 */
function detectFramesPerRow(image) {
  const probe = document.createElement('canvas');
  probe.width = image.width;
  probe.height = image.height;
  const pctx = probe.getContext('2d', { willReadFrequently: true });
  pctx.drawImage(image, 0, 0);

  const counts = [];
  for (let row = 0; row < ROWS; row++) {
    let count = 0;
    for (let col = 0; col < COLS; col++) {
      const data = pctx.getImageData(col * FRAME_W, row * FRAME_H, FRAME_W, FRAME_H).data;
      let hasPixel = false;
      // アルファ値だけを間引きチェック（高速化のため4px刻み）
      for (let i = 3; i < data.length; i += 16) {
        if (data[i] > 8) {
          hasPixel = true;
          break;
        }
      }
      if (!hasPixel) break;
      count++;
    }
    counts.push(Math.max(count, 1));
  }
  return counts;
}

function draw(timestamp) {
  if (sheet) {
    if (timestamp - lastFrameTime >= 1000 / FPS) {
      lastFrameTime = timestamp;
      frameIndex += 1;
    }
    // ドラッグ中はrun（歩く）を優先再生
    const activeRow = dragging ? STATE_ROWS.run : currentRow;
    const srcCol = frameIndex % framesPerRow[activeRow];

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    if (facing === -1) {
      // 左向き: 水平反転
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(
      sheet,
      srcCol * FRAME_W,
      activeRow * FRAME_H,
      FRAME_W,
      FRAME_H,
      0,
      0,
      canvas.width,
      canvas.height
    );
    ctx.restore();
  }
  requestAnimationFrame(draw);
}

function setState(state) {
  const row = STATE_ROWS[state] ?? STATE_ROWS.idle;
  if (row !== currentRow) {
    currentRow = row;
    frameIndex = 0;
  }
  // 状態別のCSSモーション用クラス（pet--run など）を付け替える。
  // リサイズ中クラスは維持する。
  const keepResizing = petEl.classList.contains('pet--resizing') ? ' pet--resizing' : '';
  petEl.className = `pet pet--${STATE_ROWS[state] != null ? state : 'idle'}${keepResizing}`;
}

function showBubble(text) {
  bubbleEl.textContent = text;
  bubbleEl.hidden = false;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => {
    bubbleEl.hidden = true;
  }, BUBBLE_HOLD_MS);
}

// ---- 状態変化の購読 ----
window.petApi.onState(({ state, bubble }) => {
  setState(state);
  if (bubble) showBubble(bubble);
});

// ---- ドラッグ移動（掴んで左右に動かすと向きが変わる） ----
let dragStartPos = null;

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  dragStartPos = { x: e.screenX, y: e.screenY };
  window.petApi.dragStart();
});

window.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !dragStartPos) return;
  window.petApi.dragEnd();
  const moved = Math.hypot(e.screenX - dragStartPos.x, e.screenY - dragStartPos.y);
  dragStartPos = null;
  // ほぼ動いていなければ「クリック」として扱う
  if (moved < 4) registerClick();
});

// main側がカーソル移動を検知して {dragging, facing} を送ってくる
window.petApi.onDragMove(({ dragging: d, facing: f }) => {
  if (typeof d === 'boolean') dragging = d;
  if (typeof f === 'number') facing = f; // 進行方向を向く
});

// ---- クリック: 単発=poke / ダブル=はしゃぐ / 4連打=大はしゃぎ(flail) ----
let clickCount = 0;
let clickTimer = null;

function registerClick() {
  clickCount += 1;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    const level = clickCount >= 4 ? 4 : clickCount >= 2 ? 2 : 1;
    window.petApi.poke(level);
    // 単発クリックはClaudeを前面に出す（ダブル/連打は遊び反応のみ）
    if (level === 1) window.petApi.showClaude();
    clickCount = 0;
  }, 240);
}

// ---- ホバー: マウスが乗ると反応（連発しないようクールダウン） ----
let lastHover = 0;
canvas.addEventListener('mouseenter', () => {
  const now = Date.now();
  if (now - lastHover > 4000) {
    lastHover = now;
    window.petApi.poke(1);
  }
});

// ---- ドラッグでサイズ変更（右上ハンドル） ----
const resizeHandle = document.getElementById('resize-handle');
let resizing = false;

resizeHandle.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.stopPropagation(); // キャンバスのドラッグ移動を発火させない
  resizing = true;
  petEl.classList.add('pet--resizing'); // ドラッグ中はハンドルを出したまま
  window.petApi.resizeStart();
});

window.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !resizing) return;
  resizing = false;
  petEl.classList.remove('pet--resizing');
  window.petApi.resizeEnd();
});

// リサイズ中: mainから来る倍率でcanvasを即リサイズ
window.petApi.onResizeScale((s) => {
  scale = s;
  applyCanvasSize();
});

// ---- 右クリックメニュー ----
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.petApi.showMenu();
});

// ---- スプライトシート読み込み ----
async function loadSheet() {
  const pet = await window.petApi.getPet();
  // サイズ変更を反映（pet-updated時にも呼ばれる）
  if (typeof pet.scale === 'number') {
    scale = pet.scale;
    applyCanvasSize();
  }
  if (!pet.spritesheetUrl) return;
  const image = new Image();
  image.onload = () => {
    framesPerRow = detectFramesPerRow(image);
    frameIndex = 0;
    sheet = image;
  };
  image.src = pet.spritesheetUrl;
}

window.petApi.onPetUpdated(loadSheet);

loadSheet();
requestAnimationFrame(draw);
