#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');

const store = require('../renderer/configStore');
const launchAgent = require('../installer/launchAgent');

const APP_ROOT = path.resolve(__dirname, '..');
const CODEX_PETS_DIR = path.join(os.homedir(), '.codex', 'pets');

/** ~/.codex/pets/<name> を ~/.claude-pets/pets/<name> に取り込む。name省略で全件 */
function importFromCodex(name) {
  store.ensureDataDir();
  const dstRoot = path.join(store.DATA_DIR, 'pets');
  fs.mkdirSync(dstRoot, { recursive: true });
  let names;
  if (name) {
    names = [name];
  } else {
    try {
      names = fs.readdirSync(CODEX_PETS_DIR);
    } catch (_) {
      names = [];
    }
  }
  const imported = [];
  for (const n of names) {
    const src = path.join(CODEX_PETS_DIR, n);
    if (!fs.existsSync(path.join(src, 'pet.json'))) continue;
    fs.cpSync(src, path.join(dstRoot, n), { recursive: true });
    imported.push(n);
  }
  return imported;
}

function readPort() {
  try {
    return parseInt(fs.readFileSync(path.join(store.DATA_DIR, 'bridge.port'), 'utf8'), 10);
  } catch (_) {
    return 45931;
  }
}

function getStatus() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: readPort(), path: '/status', timeout: 1500 }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (_) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case 'autostart': {
      const mode = args[0];
      if (mode === 'on') {
        const plist = launchAgent.install();
        console.log(`ログイン時自動起動を有効にしました: ${plist}`);
        console.log('ペットも今すぐ起動されます。');
      } else if (mode === 'off') {
        launchAgent.uninstall();
        console.log('ログイン時自動起動を無効にしました（実行中のペットはそのまま）。');
      } else {
        console.log(`autostart: ${launchAgent.isInstalled() ? 'on' : 'off'}`);
        console.log('切り替え: claude-pet autostart on|off');
      }
      break;
    }

    case 'install-hooks': {
      const setupHooks = require('../installer/setupHooks');
      const r = setupHooks.install();
      console.log(`hookスクリプトを配置しました: ${r.notifyPath}`);
      if (r.backupPath) console.log(`settings.jsonのバックアップ: ${r.backupPath}`);
      console.log(`Claude Codeのhooksを設定しました: ${r.settingsPath}`);
      console.log('反映には実行中のClaude Codeセッションの再起動が必要です。');
      break;
    }

    case 'uninstall-hooks': {
      const setupHooks = require('../installer/setupHooks');
      const r = setupHooks.uninstall();
      if (r.backupPath) console.log(`settings.jsonのバックアップ: ${r.backupPath}`);
      console.log(`Claude Codeのhooks設定からペット連携を削除しました: ${r.settingsPath}`);
      break;
    }

    case 'start': {
      if (await getStatus()) {
        console.log('ペットは既に起動しています。');
        break;
      }
      const electronBin = require(path.join(APP_ROOT, 'node_modules', 'electron'));
      const child = spawn(electronBin, [APP_ROOT], { detached: true, stdio: 'ignore' });
      child.unref();
      console.log('ペットを起動しました。');
      break;
    }

    case 'stop': {
      try {
        const pid = parseInt(fs.readFileSync(path.join(store.DATA_DIR, 'bridge.pid'), 'utf8'), 10);
        process.kill(pid);
        console.log('ペットを終了しました。');
        console.log('（autostartが有効な場合、次回ログイン時にまた起動します）');
      } catch (_) {
        console.log('実行中のペットが見つかりません。');
      }
      break;
    }

    case 'status': {
      const status = await getStatus();
      if (!status) {
        console.log('ペットは起動していません。起動: claude-pet start');
      } else {
        console.log(`稼働中 (port ${readPort()})`);
        for (const [key, info] of Object.entries(status.projects || {})) {
          console.log(`  ${key}: ${info.state}${info.visible ? '' : ' (非表示)'}`);
        }
      }
      console.log(`autostart: ${launchAgent.isInstalled() ? 'on' : 'off'}`);
      break;
    }

    case 'pets': {
      const config = store.readConfig();
      for (const pet of store.listPets()) {
        const mark = pet.id === config.defaultPetId ? ' (default)' : '';
        console.log(`${pet.id}${mark} — ${pet.displayName}`);
      }
      break;
    }

    case 'notify': {
      // 汎用イベント口に投げる: claude-pet notify "メッセージ" [--state wave] [--project PATH] [--no-os]
      const message = args.find((a) => !a.startsWith('--')) || 'こんにちは！';
      const flag = (name) => {
        const i = args.indexOf(name);
        return i >= 0 ? args[i + 1] : undefined;
      };
      const payload = {
        source: 'cli',
        message,
        state: flag('--state') || 'wave',
        project: flag('--project'),
        os: !args.includes('--no-os'),
      };
      const data = JSON.stringify(payload);
      const req = http.request(
        { host: '127.0.0.1', port: readPort(), path: '/notify', method: 'POST', headers: { 'Content-Type': 'application/json' } },
        () => console.log('送信しました:', message)
      );
      req.on('error', () => console.error('ペットが起動していません。'));
      req.end(data);
      break;
    }

    case 'add': {
      // codex-pet.com からpetを取得（~/.codex/pets へ）して取り込む
      const name = args[0];
      if (!name) {
        console.log('使い方: claude-pet add <pet-name>  （例: claude-pet add clippy）');
        console.log('一覧は https://codex-pet.com/ を参照');
        process.exit(1);
      }
      console.log(`codex-pet-cli で "${name}" を取得中…`);
      const r = spawnSync('npx', ['-y', 'codex-pet-cli', 'add', name], { stdio: 'inherit' });
      if (r.status !== 0) {
        console.error('取得に失敗しました。pet名を確認してください。');
        process.exit(1);
      }
      const imported = importFromCodex(name);
      if (imported.length) {
        console.log(`取り込み完了: ${imported.join(', ')}`);
        console.log('右クリックメニューの「pet切替」またはset-petで選べます。');
      } else {
        console.error('取り込みに失敗（~/.codex/pets に見つかりません）。');
      }
      break;
    }

    case 'import': {
      // 既に ~/.codex/pets にあるものを取り込む（name省略で全件）
      const imported = importFromCodex(args[0]);
      if (imported.length) {
        console.log(`取り込み完了: ${imported.join(', ')}`);
      } else {
        console.log('取り込めるpetがありません（~/.codex/pets を確認）。');
      }
      break;
    }

    case 'osnotify': {
      const mode = args[0];
      if (mode === 'on' || mode === 'off') {
        store.setOsNotify(mode === 'on');
        console.log(`OS通知: ${mode}`);
      } else {
        console.log(`OS通知: ${store.osNotifyEnabled() ? 'on' : 'off'}`);
        console.log('切り替え: claude-pet osnotify on|off');
      }
      break;
    }

    case 'set-pet': {
      const [target, petId] = args;
      if (!target || !petId) {
        console.log('使い方: claude-pet set-pet <プロジェクトパス|default> <pet-id>');
        process.exit(1);
      }
      if (!store.resolvePetDir(petId)) {
        console.error(`pet "${petId}" が見つかりません。一覧: claude-pet pets`);
        process.exit(1);
      }
      const config = store.readConfig();
      if (target === 'default') {
        config.defaultPetId = petId;
      } else {
        config.projects[path.resolve(target)] = petId;
      }
      store.writeConfig(config);
      console.log(`設定しました: ${target} -> ${petId}`);
      console.log('（表示中のペットは次のアクティビティ、または右クリックメニューのpet切替で反映されます）');
      break;
    }

    default:
      console.log(`claude-pet — Claude Code用デスクトップペット

使い方:
  claude-pet start              ペットを起動
  claude-pet stop               ペットを終了
  claude-pet status             稼働状況とプロジェクトごとの状態を表示
  claude-pet autostart on|off   ログイン時自動起動の切り替え
  claude-pet install-hooks      Claude Code連携hookを設定（settings.jsonへ追記・バックアップ付き）
  claude-pet uninstall-hooks    Claude Code連携hookを解除
  claude-pet pets               利用可能なpet一覧
  claude-pet add <pet-name>     codex-pet.com からpetを追加（例: add clippy）
  claude-pet import [name]      ~/.codex/pets のpetを取り込む（省略で全件）
  claude-pet set-pet <path|default> <pet-id>
                                プロジェクト（またはデフォルト）へのpet割り当て
  claude-pet notify "文" [--state wave] [--project PATH] [--no-os]
                                汎用イベント口へ送信（任意の駆動源用のテスト/連携）
  claude-pet osnotify on|off    OS通知（通知センター）出力の切り替え`);
  }
}

main();
