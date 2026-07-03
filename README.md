# claude-pet

Claude Code用のデスクトップペット。Codex pet互換のアセット（`pet.json`＋スプライトシート）を使い、Claude Codeの動作状態（実行中・成功・失敗・許可待ちなど）にリアルタイムで反応するキャラクターをデスクトップに常駐させます。

## 仕組み

```
Claude Code ──hooks──▶ notify.js ──HTTP POST──▶ Electron常駐アプリ
 (イベント発火)      (Node製、1秒timeout)    127.0.0.1:45931/event
```

- hookスクリプトは受け取ったJSONを転送するだけで**常に正常終了**します。ペットアプリが落ちていてもClaude Codeの動作には一切影響しません。
- HTTPサーバーは `127.0.0.1` のみにバインドされ、外部ネットワークには公開されません。

## セットアップ

前提: git と Node.js（LTS）がインストールされていること。

### 1. clone・インストール・起動

```bash
git clone https://github.com/<username>/claude-pet.git
cd claude-pet
npm install
npm start
```

デスクトップ右下にペットが表示されます（idleアニメでループ）。

### 2. Claude Code連携のセットアップ（自動）

```bash
node bin/claude-pet.js install-hooks
```

これだけで以下が行われます:

- hookスクリプト `hooks/notify.js` を `~/.claude-pets/hooks/` へ配置
- `~/.claude/settings.json` に8イベント分のhooksを追記（**変更前にタイムスタンプ付きバックアップを自動作成**）
- 何度実行しても安全（ペット連携のエントリを置き換えるだけで、他のhooks設定には触りません）

解除する時は `node bin/claude-pet.js uninstall-hooks`。

### 3. Claude Codeを再起動

**hooksはセッション開始時にのみ読み込まれます。** 実行中の `claude` セッションを一度終了し、新しく起動してください。

<details>
<summary>付録: hooksを手動で設定する場合（install-hooksを使わない場合）</summary>

hookスクリプトを配置:

```bash
mkdir -p ~/.claude-pets/hooks
cp hooks/notify.js ~/.claude-pets/hooks/notify.js
```

`~/.claude/settings.json` のバックアップを取ってから、`"hooks"` キー配下に以下の8イベントを追加します（既存のhooksがある場合は各イベントの配列に追記）。`command` の形式は `node "<フルパス>/.claude-pets/hooks/notify.js"` です:

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "PreToolUse": [
      { "matcher": "*", "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "PostToolUse": [
      { "matcher": "*", "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "Notification": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "SubagentStop": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ],
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "node \"/Users/<あなた>/.claude-pets/hooks/notify.js\"" }] }
    ]
  }
}
```

※ bash環境なら旧スクリプト `hooks/notify.sh` を `bash "$HOME/.claude-pets/hooks/notify.sh"` で使うこともできます（動作は同じ）。

</details>

## 別のPCへ同じ環境を作る

1. 新PCで上記セットアップを実行（clone → `npm install` → `npm start` → `install-hooks` → Claude Code再起動）
2. **ペットアセットの移行**（キャラクター系アセットは権利配慮でリポジトリに含めていません）:
   - 元PCで `node bin/claude-pet.js import` を実行すると、`~/.codex/pets` にある全petが `~/.claude-pets/pets/` に集約されます
   - `~/.claude-pets/pets/` フォルダをAirDropやUSB等で新PCの同じ場所（`~/.claude-pets/pets/`）へコピー
   - 新PCにCodexが入っていてpetも取得済みなら、新PC側で `node bin/claude-pet.js import` するだけでもOK
3. デフォルトペットを設定: `node bin/claude-pet.js set-pet default <pet-id>`（または右クリックメニューの「pet切替」）
4. （任意）ログイン時自動起動: `node bin/claude-pet.js autostart on`

※ 現状はmacOS専用です（hooks連携・自動起動がmacOS前提。Windows対応は今後）。

## 操作方法

| 操作 | 挙動 |
|---|---|
| ホバー | マウスを乗せると反応（手を振る／数秒クールダウン） |
| クリック | 単発=poke、ダブルクリック=はしゃぐ、4連打=大はしゃぎ(flail) |
| ドラッグ | 好きな位置へ移動。**動かした方向を向く**（左右反転）＋移動中は歩くアニメ。位置は記憶 |
| 右クリック | メニュー表示（pet切替 / OS通知 / 隠す / 終了） |

Codexの純正ペットと同じ操作感（ホバー反応・多段クリック・ドラッグで向き変更）に合わせています。「隠す」を選んでもClaude Codeの新しいアクティビティが来ると自動で再表示されます。

## CLI

```bash
node bin/claude-pet.js start              # ペットを起動
node bin/claude-pet.js stop               # ペットを終了
node bin/claude-pet.js status             # 稼働状況・プロジェクトごとの状態
node bin/claude-pet.js autostart on|off   # ログイン時自動起動の切り替え
node bin/claude-pet.js install-hooks      # Claude Code連携hookを設定（バックアップ付き）
node bin/claude-pet.js uninstall-hooks    # Claude Code連携hookを解除
node bin/claude-pet.js pets               # 利用可能なpet一覧
node bin/claude-pet.js set-pet <path|default> <pet-id>   # pet割り当て
```

`npm run pet -- status` の形式でも実行できます。

## ログイン時自動起動

```bash
node bin/claude-pet.js autostart on
```

`~/Library/LaunchAgents/com.claudepet.renderer.plist` が登録され、Macへのログイン時に自動でペットが起動します。クラッシュ時は自動再起動しますが、右クリックメニューの「終了」で終了した場合は再起動しません。無効化は `autostart off`。

## プロジェクトごとのpet切替

未登録のプロジェクトはすべて「デフォルトペット」1匹に集約されます。特定のプロジェクトに専用petを割り当てると、そのプロジェクトの活動時に**専用ウィンドウ**が追加で現れます（複数プロジェクト並行時にどれが許可待ちか一目でわかります）。

```bash
node bin/claude-pet.js set-pet /path/to/project some-pet-id
```

または、表示中のペットを右クリック →「pet切替」からも変更できます。

- プロジェクト専用ウィンドウはセッション終了の6秒後、または10分間活動がないと自動で隠れます（次の活動で再表示）
- デフォルトペットは常時表示です
- 割り当ては `~/.claude-pets/config.json` に保存されます（cwdの祖先ディレクトリも一致対象）

## ペットの状態

| Claude Codeの状況 | ペットの動き | 吹き出し |
|---|---|---|
| セッション開始 | 手を振る | こんにちは！ |
| ツール実行中 | 走る | 実行中: npm test／App.tsx を編集中 など（実作業を表示） |
| ツール成功 | ジャンプ | |
| ツール失敗 | 落ち込む | エラーが出たみたい |
| 許可待ち・確認待ち | こちらを見る | 許可待ちだよ |
| ターン完了 | ジャンプ | 完了したよ！ |

吹き出しは `tool_name`／`tool_input` から「今何をしているか」を自動生成します（Bashはコマンド、Edit/Read/Writeはファイル名、Grep/Globは検索語、WebSearchはクエリ、MCPツールはツール名など）。

### 動きの演出
- 常にゆっくり上下する「呼吸」モーション、実行中は少し速く弾む
- idleが続くと9〜21秒ごとにたまに手を振る小芝居（生きてる感）
- 接地感を出すドロップシャドウ付き

## 動作テスト（Claude Codeなしで確認）

```bash
# 実行中の状態にする
curl -X POST localhost:45931/event -H "Content-Type: application/json" \
  -d '{"hook_event_name":"PreToolUse","cwd":"/tmp","session_id":"test","tool_name":"Bash"}'

# 完了状態にする
curl -X POST localhost:45931/event -H "Content-Type: application/json" \
  -d '{"hook_event_name":"Stop","cwd":"/tmp","session_id":"test"}'

# 現在の状態を確認
curl localhost:45931/status
```

## アンインストール

1. `node bin/claude-pet.js uninstall-hooks`（`~/.claude/settings.json` からペット連携hooksを削除・バックアップ付き）
2. 自動起動を使っていた場合: `node bin/claude-pet.js autostart off`
3. ペットの右クリックメニューから「終了」
4. `rm -rf ~/.claude-pets`

## 汎用イベント口（Claude Code以外の駆動源）

`POST /notify` に投げると、任意の駆動源からペットの動き・吹き出し・OS通知を直接指定できます。Claude Code専用の `/event`（状態マシンを通す）とは別口です。

```bash
curl -X POST localhost:45931/notify -H "Content-Type: application/json" -d '{
  "source": "lark",
  "message": "新着メッセージ",
  "title": "Lark",
  "state": "wave",
  "os": true,
  "project": "/path/to/project",
  "ttl": 4000
}'
```

| フィールド | 意味 | 既定 |
|---|---|---|
| `message` | 吹き出しに出す文 | （なし） |
| `state` | アニメ状態（idle/wave/run/failed/review/jump） | wave |
| `title` | OS通知のタイトル | source or "claude-pet" |
| `os` | OS通知も出すか | messageがあればtrue |
| `project` | どのウィンドウに出すか（未登録パスはデフォルトに集約） | default |
| `ttl` | 吹き出しの表示ミリ秒 | 4000 |

CLIからも送れます: `node bin/claude-pet.js notify "新着だよ" --state jump`

### 連携例

- **自作Pythonスクリプト**: 処理の節目で上記curl（またはrequests）を叩くだけ
- **Lark**: Lark Open Platformのイベント購読（bot）で着信を受け、ローカルで `/notify` に転送。※macOSの通知センター横取りは不可（Sequoia以降TCC保護）なので、Lark公式APIを使うのが正攻法
- **ChatGPTブラウザ版**: Chrome/Safari拡張のcontent scriptで生成完了を検知し `/notify` へPOST（DOM依存なのでUI変更時に要調整）

## OS通知（通知センター）

重要な場面（許可待ち・エラー・ターン完了）でmacOSの通知センターにも通知を出します。別アプリで作業中でも気づけます。

- 切り替え: 右クリックメニュー「OS通知を出す」 または `node bin/claude-pet.js osnotify on|off`
- 設定は `~/.claude-pets/config.json` の `osNotify` に保存
- **初回は通知許可が必要**: 通知が出ない場合、システム設定 →「通知」→ Electron（またはこのアプリ）を許可してください

## カスタムペットの追加

`~/.claude-pets/pets/<pet-id>/` に `pet.json` と `spritesheet.webp` を置くだけで、右クリックメニューの「pet切替」と `claude-pet pets` に現れます。Codex用に作られた・配布されているpetアセットがそのまま使えます。

`pet.json` の `spritesheetPath` で別ファイル名（`.png` も可）を指定できます。

スプライトシート仕様（Codex pet互換）:
- 1536×1872px、8列×9行、1コマ192×208px
- 行の割り当て: 0=idle / 1=wave / 2=run / 3=failed / 4=review / 5=jump / 6〜8=予備
- 各行のフレーム数は自動検出されます（未使用セルは完全透明にしてください）

## トラブルシューティング

### hooksを設定したのにペットが反応しない

- Claude Codeを再起動しましたか？（hooksはセッション開始時にのみ読み込まれます）
- `node bin/claude-pet.js status` でペットが稼働中か確認してください

### npm install でElectron本体の展開が静かに失敗する（特殊環境のみ）

通常のPCでは発生しません。サンドボックス等の特殊な環境で、`npm install` 中のElectronバイナリ展開が黙って失敗することがあります。

症状: `npm start` が失敗し、`node_modules/electron/dist` が無い（またはほぼ空）・`node_modules/electron/path.txt` が無い。

ダウンロード済みzipは `~/Library/Caches/electron/` に残っているため、手動展開で復旧できます:

```bash
# <ハッシュ>部分は実際のディレクトリ名に読み替え
ditto -x -k ~/Library/Caches/electron/<ハッシュ>/electron-v33.4.11-darwin-arm64.zip node_modules/electron/dist
printf 'Electron.app/Contents/MacOS/Electron' > node_modules/electron/path.txt
```
