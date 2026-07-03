'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

// ランタイムデータ置き場（npmアップデートで消えない安定パス）
const DATA_DIR = path.join(os.homedir(), '.claude-pets');
const APP_PETS_DIR = path.join(__dirname, '..', 'pets');
// Codexとpetを共有: ~/.codex/pets に置いたものは import不要で自動的に使える
const CODEX_PETS_DIR = path.join(os.homedir(), '.codex', 'pets');
const DEFAULT_KEY = 'default';

// pet探索の優先順位（先頭が優先）: あなたのカスタム > Codex共有 > 同梱
const PET_SOURCES = [path.join(DATA_DIR, 'pets'), CODEX_PETS_DIR, APP_PETS_DIR];

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/** 初回起動時のシード: デフォルトpetのコピーとconfig.jsonの作成（冪等） */
function seedDefaults() {
  ensureDataDir();
  const userPetsDir = path.join(DATA_DIR, 'pets');
  fs.mkdirSync(userPetsDir, { recursive: true });

  const seedSrc = path.join(APP_PETS_DIR, 'crimson-click');
  const seedDst = path.join(userPetsDir, 'crimson-click');
  if (!fs.existsSync(path.join(seedDst, 'pet.json')) && fs.existsSync(seedSrc)) {
    fs.cpSync(seedSrc, seedDst, { recursive: true });
  }

  const configFile = path.join(DATA_DIR, 'config.json');
  if (!fs.existsSync(configFile)) {
    writeConfig({
      version: 1,
      defaultPetId: 'crimson-click',
      projects: {},
      osNotify: true,
      focusApp: 'Claude',
      scale: 0.9,
    });
  }
}

/** 表示倍率（0.5〜1.8にクランプ、未設定なら0.9） */
function petScale(config = readConfig()) {
  const s = Number(config.scale);
  if (!Number.isFinite(s)) return 0.9;
  return Math.min(1.8, Math.max(0.5, s));
}

function setScale(v) {
  const config = readConfig();
  config.scale = Math.min(1.8, Math.max(0.5, Number(v) || 0.9));
  writeConfig(config);
  return config.scale;
}

/** クリック時に前面化する対象アプリ名（未設定なら Claude） */
function focusAppName(config = readConfig()) {
  return config.focusApp || 'Claude';
}

/** ~/.claude-pets/config.json を読む（なければデフォルト） */
function readConfig() {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8'));
    if (typeof config.projects !== 'object' || config.projects == null) config.projects = {};
    if (!config.defaultPetId) config.defaultPetId = 'crimson-click';
    return config;
  } catch (_) {
    return { version: 1, defaultPetId: 'crimson-click', projects: {} };
  }
}

function writeConfig(config) {
  ensureDataDir();
  fs.writeFileSync(path.join(DATA_DIR, 'config.json'), JSON.stringify(config, null, 2));
}

/** OS通知（通知センター）出力が有効か。未設定ならtrue */
function osNotifyEnabled(config = readConfig()) {
  return config.osNotify !== false;
}

function setOsNotify(enabled) {
  const config = readConfig();
  config.osNotify = !!enabled;
  writeConfig(config);
  return config.osNotify;
}

/**
 * hookペイロードのcwdをウィンドウのキーに解決する。
 * config.projectsに登録されたパス（完全一致 or 祖先ディレクトリ）にマッチしたらそのパス、
 * 未登録のプロジェクトはすべて共通の'default'ウィンドウに集約する。
 */
function resolveProjectKey(cwd, config = readConfig()) {
  if (typeof cwd !== 'string' || cwd === '') return DEFAULT_KEY;
  const normalized = path.resolve(cwd);
  const roots = Object.keys(config.projects);
  let best = null;
  for (const root of roots) {
    const normRoot = path.resolve(root);
    if (normalized === normRoot || normalized.startsWith(normRoot + path.sep)) {
      // ネストしたプロジェクト登録に備えて最長一致を採用
      if (!best || normRoot.length > best.length) best = normRoot;
    }
  }
  return best || DEFAULT_KEY;
}

/** キー（'default' またはプロジェクトパス）に割り当てられたpetIdを返す */
function petIdForKey(key, config = readConfig()) {
  if (key === DEFAULT_KEY) return config.defaultPetId;
  return config.projects[key] || config.projects[path.resolve(key)] || config.defaultPetId;
}

/** ペットのアセットディレクトリを解決する（優先順: カスタム > Codex共有 > 同梱） */
function resolvePetDir(petId) {
  for (const base of PET_SOURCES) {
    const dir = path.join(base, petId);
    if (fs.existsSync(path.join(dir, 'pet.json'))) return dir;
  }
  return null;
}

/** 利用可能なpet一覧（カスタム・Codex共有・同梱の和集合、優先順で上書き） */
function listPets() {
  const found = new Map();
  // 優先度が低い順に走査（後勝ちなので PET_SOURCES を逆順に）
  for (const dir of [...PET_SOURCES].reverse()) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch (_) {
      continue;
    }
    for (const name of names) {
      const petJson = path.join(dir, name, 'pet.json');
      if (!fs.existsSync(petJson)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(petJson, 'utf8'));
        found.set(name, { id: name, displayName: meta.displayName || name, dir: path.join(dir, name) });
      } catch (_) {
        found.set(name, { id: name, displayName: name, dir: path.join(dir, name) });
      }
    }
  }
  return [...found.values()];
}

/** ウィンドウ位置の記憶（~/.claude-pets/window-state.json、キーごと） */
function readWindowState() {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'window-state.json'), 'utf8'));
    // 旧形式 {x, y} からの移行
    if (Number.isInteger(state.x) && !state.positions) {
      return { positions: { [DEFAULT_KEY]: { x: state.x, y: state.y } } };
    }
    if (typeof state.positions !== 'object' || state.positions == null) state.positions = {};
    return state;
  } catch (_) {
    return { positions: {} };
  }
}

function saveWindowPosition(key, x, y) {
  ensureDataDir();
  const state = readWindowState();
  state.positions[key] = { x, y };
  fs.writeFileSync(path.join(DATA_DIR, 'window-state.json'), JSON.stringify(state, null, 2));
}

/** サーバー起動情報の書き出し（hookスクリプトのポートフォールバック・status確認用） */
function writeBridgeInfo(port) {
  ensureDataDir();
  fs.writeFileSync(path.join(DATA_DIR, 'bridge.port'), String(port));
  fs.writeFileSync(path.join(DATA_DIR, 'bridge.pid'), String(process.pid));
}

module.exports = {
  DATA_DIR,
  DEFAULT_KEY,
  ensureDataDir,
  seedDefaults,
  readConfig,
  writeConfig,
  osNotifyEnabled,
  setOsNotify,
  focusAppName,
  petScale,
  setScale,
  resolveProjectKey,
  petIdForKey,
  resolvePetDir,
  listPets,
  readWindowState,
  saveWindowPosition,
  writeBridgeInfo,
};
