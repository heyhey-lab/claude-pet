'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LABEL = 'com.claudepet.renderer';
const PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const APP_ROOT = path.resolve(__dirname, '..');
const LOG_PATH = path.join(os.homedir(), '.claude-pets', 'renderer.log');

/** node_modules/electron のバイナリパスを取得 */
function electronBinary() {
  // plain nodeからrequire('electron')するとバイナリパス文字列が返る
  const bin = require(path.join(APP_ROOT, 'node_modules', 'electron'));
  if (typeof bin !== 'string' || !fs.existsSync(bin)) {
    throw new Error('Electronバイナリが見つかりません。先に npm install を実行してください。');
  }
  return bin;
}

function plistContent() {
  const bin = electronBinary();
  // KeepAliveはクラッシュ時のみ再起動（メニューの「終了」= exit 0 では復活しない）
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${bin}</string>
    <string>${APP_ROOT}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${APP_ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG_PATH}</string>
  <key>StandardErrorPath</key>
  <string>${LOG_PATH}</string>
</dict>
</plist>
`;
}

function launchctl(args) {
  try {
    execFileSync('launchctl', args, { stdio: 'pipe' });
    return true;
  } catch (_) {
    return false;
  }
}

/** LaunchAgentを登録して即時起動する */
function install() {
  fs.mkdirSync(path.dirname(PLIST_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
  fs.writeFileSync(PLIST_PATH, plistContent());

  const uid = process.getuid();
  // 既存の登録があれば外してから登録し直す（冪等）
  launchctl(['bootout', `gui/${uid}/${LABEL}`]);
  if (!launchctl(['bootstrap', `gui/${uid}`, PLIST_PATH])) {
    // 旧APIフォールバック
    launchctl(['unload', PLIST_PATH]);
    if (!launchctl(['load', '-w', PLIST_PATH])) {
      throw new Error('launchctlでの登録に失敗しました');
    }
  }
  return PLIST_PATH;
}

/** LaunchAgentを解除して削除する */
function uninstall() {
  const uid = process.getuid();
  launchctl(['bootout', `gui/${uid}/${LABEL}`]) || launchctl(['unload', PLIST_PATH]);
  if (fs.existsSync(PLIST_PATH)) fs.unlinkSync(PLIST_PATH);
  return PLIST_PATH;
}

function isInstalled() {
  return fs.existsSync(PLIST_PATH);
}

module.exports = { install, uninstall, isInstalled, LABEL, PLIST_PATH };
