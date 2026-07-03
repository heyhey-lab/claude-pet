# Lark → claude-pet ブリッジ

Larkの@メンションを受け取ってペットを反応させる（＋macOS通知を出す）連携です。

## なぜ「アプリ登録」が要るのか

@メンションの情報はLarkの**イベント配信**の中にしか入っていません。これを受け取るには
Lark開発者コンソールでのアプリ登録が必要です。**コードを書く作業ではなく、コンソールでの
設定（5分程度）** です。実処理は同梱の `lark_bridge.py` が担います。

macOSの通知センターからLarkの@通知を横取りする方法はSequoia以降ふさがれているため、
この正攻法が唯一の現実的な経路です。

## セットアップ手順（コンソール側・約5分）

1. **アプリ作成**: [Lark開発者コンソール](https://open.larksuite.com/app)（社内版は `open.feishu.cn`）で
   「カスタムアプリを作成」→ App ID / App Secret を控える
2. **Long Connection（長連結）を有効化**: アプリ設定 →「イベントとコールバック」→
   購読方式を「Using Long Connection（長連結でイベント受信）」にする（これで公開URL不要）
3. **イベント購読を追加**: `im.message.receive_v1`（メッセージ受信）を追加
4. **権限を付与**: `im:message`（メッセージ読み取り）と、グループの全メッセージを受けるための
   `im:message.group_at_msg`（@メンション受信）を追加 → バージョンを公開/承認
5. **botをグループに追加**: 反応させたいグループにこのbotをメンバー追加

## 実行

```bash
pip install 'lark-oapi>=1.4'

export LARK_APP_ID=cli_xxxxx
export LARK_APP_SECRET=xxxxx
# 自分宛メンションだけに絞りたい場合（任意）:
# export LARK_MY_OPEN_ID=ou_xxxxx

python3 lark_bridge.py            # eventモード（@メンション待受）
```

- 既定で**@メンションのみ**反応します（`LARK_MENTION_ONLY=0` で全メッセージ反応に切替）
- `LARK_MY_OPEN_ID` を設定すると「自分宛メンション」だけに絞れます（未設定なら誰宛メンションでも反応）
- ペットが起動していない時はスキップするだけで落ちません

## 常時起動したい場合

`python3 lark_bridge.py` をLaunchAgent化するか、`nohup python3 lark_bridge.py &` で常駐させます。
（ペット本体の `claude-pet autostart on` とは別プロセスです）

## pollモード（アプリのイベント権限が使えない時の代替）

特定チャットを定期ポーリングして新着を拾います（@メンション判定はできません）。

```bash
export LARK_CHAT_ID=oc_xxxxx
python3 lark_bridge.py poll
```
