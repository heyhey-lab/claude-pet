'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..');
const HOOKS_DIR = path.join(os.homedir(), '.claude-pets', 'hooks');
const NOTIFY_SRC = path.join(APP_ROOT, 'hooks', 'notify.js');
const NOTIFY_DST = path.join(HOOKS_DIR, 'notify.js');
const SETTINGS_PATH = path.join(os.homedir(), '.claude', 'settings.json');

// ペットへ転送するClaude Codeイベント（README記載の8種）
const HOOK_EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Notification',
  'Stop',
  'SubagentStop',
  'SessionEnd',
];
// ツール系イベントは全ツールにマッチさせる
const MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

// 自前エントリの判定。旧notify.sh・新notify.jsの両方に一致させ、旧設定からの移行も兼ねる
const OURS_RE = /[\/\\]\.claude-pets[\/\\]hooks[\/\\]notify\.(sh|js)/;

function isOurCommand(hook) {
  return !!hook && hook.type === 'command' && typeof hook.command === 'string' && OURS_RE.test(hook.command);
}

/** インストール時に解決した絶対パスでhookコマンドを組み立てる（PATH非依存・OS非依存） */
function hookCommand() {
  return `"${process.execPath}" "${NOTIFY_DST}"`;
}

/** settings.jsonを読む。壊れたJSONを黙って上書きしないよう、パース失敗は例外にする */
function readSettings() {
  if (!fs.existsSync(SETTINGS_PATH)) return {};
  const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (_) {
    throw new Error(`${SETTINGS_PATH} をJSONとして読み込めません。手で修正してから再実行してください。`);
  }
}

/** 変更前のsettings.jsonをタイムスタンプ付きで退避する */
function backupSettings() {
  if (!fs.existsSync(SETTINGS_PATH)) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${SETTINGS_PATH}.bak-${stamp}`;
  fs.copyFileSync(SETTINGS_PATH, backupPath);
  return backupPath;
}

/** 各イベントから自前エントリだけを取り除く（他のhook設定には触らない） */
function stripOurEntries(hooks) {
  for (const event of HOOK_EVENTS) {
    if (!Array.isArray(hooks[event])) continue;
    hooks[event] = hooks[event]
      .map((entry) => {
        if (!entry || !Array.isArray(entry.hooks)) return entry;
        const rest = entry.hooks.filter((h) => !isOurCommand(h));
        return rest.length === entry.hooks.length ? entry : { ...entry, hooks: rest };
      })
      .filter((entry) => !entry || !Array.isArray(entry.hooks) || entry.hooks.length > 0);
    if (hooks[event].length === 0) delete hooks[event];
  }
}

function writeSettings(settings) {
  fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n');
}

/**
 * hookスクリプトを配置し、~/.claude/settings.json に8イベントのhookを登録する。
 * 冪等: 既存の自前エントリ（notify.sh含む）を除去してから登録し直す。
 */
function install() {
  const settings = readSettings(); // 先に読んで、壊れていたら何も変更せず中断する
  fs.mkdirSync(HOOKS_DIR, { recursive: true });
  fs.copyFileSync(NOTIFY_SRC, NOTIFY_DST);

  const backupPath = backupSettings();
  if (!settings.hooks || typeof settings.hooks !== 'object') settings.hooks = {};
  stripOurEntries(settings.hooks);
  for (const event of HOOK_EVENTS) {
    const entry = { hooks: [{ type: 'command', command: hookCommand() }] };
    if (MATCHER_EVENTS.has(event)) entry.matcher = '*';
    if (!Array.isArray(settings.hooks[event])) settings.hooks[event] = [];
    settings.hooks[event].push(entry);
  }
  writeSettings(settings);
  return { settingsPath: SETTINGS_PATH, backupPath, notifyPath: NOTIFY_DST };
}

/** settings.jsonから自前エントリを除去し、配置したhookスクリプトを削除する */
function uninstall() {
  const settings = readSettings();
  const backupPath = backupSettings();
  if (settings.hooks && typeof settings.hooks === 'object') {
    stripOurEntries(settings.hooks);
    if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
    writeSettings(settings);
  }
  try {
    fs.unlinkSync(NOTIFY_DST);
  } catch (_) {}
  return { settingsPath: SETTINGS_PATH, backupPath };
}

module.exports = { install, uninstall, SETTINGS_PATH, NOTIFY_DST };
