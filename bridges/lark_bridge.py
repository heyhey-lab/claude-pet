#!/usr/bin/env python3
"""Lark（Feishu）→ claude-pet ブリッジ.

Larkのメッセージ受信イベントを受け取り、ペットの汎用イベント口
（POST http://127.0.0.1:<port>/notify）へ転送する。

2つのモード:
  1) event  … Long Connection(WebSocket)でリアルタイム受信（公開URL不要・推奨）
               受け取れるのは「bot宛DM / botが参加するグループ / @メンション」。
               他人からあなた個人へのDMはbotからは見えない（Lark仕様）。
  2) poll   … 特定チャットを定期ポーリングして新着を検知（eventが使えない時の代替）

環境変数:
  LARK_APP_ID      Lark開発者コンソールのApp ID（必須）
  LARK_APP_SECRET  同 App Secret（必須）
  LARK_CHAT_ID     pollモードで監視するチャットID（pollモード時のみ必須）

使い方:
  pip install 'lark-oapi>=1.4'
  export LARK_APP_ID=cli_xxx LARK_APP_SECRET=xxx
  python3 lark_bridge.py            # eventモード
  python3 lark_bridge.py poll       # pollモード（LARK_CHAT_ID必要）
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Optional

DATA_DIR = Path.home() / ".claude-pets"
DEFAULT_PORT = 45931


def pet_port() -> int:
    """起動中ペットの実ポートを取得（bridge.portが無ければ既定値）。"""
    try:
        return int((DATA_DIR / "bridge.port").read_text().strip())
    except (OSError, ValueError):
        return DEFAULT_PORT


def notify_pet(message: str, *, title: str = "Lark", state: str = "wave") -> None:
    """ペットの汎用イベント口へ通知を送る。ペット未起動でも例外は投げない。"""
    payload = json.dumps(
        {"source": "lark", "title": title, "message": message, "state": state, "os": True}
    ).encode("utf-8")
    url = f"http://127.0.0.1:{pet_port()}/notify"
    req = urllib.request.Request(
        url, data=payload, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        urllib.request.urlopen(req, timeout=2)
    except urllib.error.URLError:
        print("  （ペットが起動していません。スキップ）", file=sys.stderr)


def extract_text(content_json: str, msg_type: str) -> str:
    """Larkメッセージのcontent(JSON文字列)から表示用テキストを取り出す。"""
    try:
        content = json.loads(content_json)
    except (json.JSONDecodeError, TypeError):
        return f"[{msg_type}]"
    if msg_type == "text":
        return content.get("text", "").strip() or "[空メッセージ]"
    if msg_type == "post":  # リッチテキスト
        return content.get("title", "") or "[投稿]"
    return f"[{msg_type}]"


def summarize(text: str, limit: int = 40) -> str:
    text = text.replace("\n", " ")
    return text if len(text) <= limit else text[: limit - 1] + "…"


# ---------------------------------------------------------------------------
# event モード（Long Connection / WebSocket）
# ---------------------------------------------------------------------------
def run_event(app_id: str, app_secret: str) -> None:
    try:
        import lark_oapi as lark
        from lark_oapi.api.im.v1 import P2ImMessageReceiveV1
    except ImportError:
        sys.exit("lark-oapi が未インストールです。 pip install 'lark-oapi>=1.4'")

    # @メンションのみ反応するか（LARK_MENTION_ONLY=1）。
    # 特定ユーザー宛だけに絞るなら LARK_MY_OPEN_ID を指定（未指定なら誰宛でもメンションで反応）。
    mention_only = os.environ.get("LARK_MENTION_ONLY", "1") != "0"
    my_open_id = os.environ.get("LARK_MY_OPEN_ID")

    def is_target_mention(msg) -> bool:
        mentions = getattr(msg, "mentions", None) or []
        if not mentions:
            return False
        if not my_open_id:
            return True
        for m in mentions:
            oid = getattr(getattr(m, "id", None), "open_id", None)
            if oid == my_open_id:
                return True
        return False

    def on_message(data: "P2ImMessageReceiveV1") -> None:
        msg = data.event.message
        if mention_only and not is_target_mention(msg):
            return  # メンション以外は無視
        text = extract_text(msg.content, msg.message_type)
        print(f"[メンション] {summarize(text)}")
        notify_pet(summarize(text), title="Larkでメンション", state="wave")

    handler = (
        lark.EventDispatcherHandler.builder("", "")
        .register_p2_im_message_receive_v1(on_message)
        .build()
    )
    client = lark.ws.Client(
        app_id, app_secret, event_handler=handler, log_level=lark.LogLevel.INFO
    )
    print("Lark event bridge 起動（Ctrl+Cで終了）。bot宛/参加グループ/メンションを待受中…")
    client.start()  # ブロッキング


# ---------------------------------------------------------------------------
# poll モード（特定チャットの定期ポーリング）
# ---------------------------------------------------------------------------
def run_poll(app_id: str, app_secret: str, chat_id: str, interval: int = 15) -> None:
    try:
        import lark_oapi as lark
        from lark_oapi.api.im.v1 import ListMessageRequest
    except ImportError:
        sys.exit("lark-oapi が未インストールです。 pip install 'lark-oapi>=1.4'")

    client = lark.Client.builder().app_id(app_id).app_secret(app_secret).build()
    seen: Optional[str] = None
    print(f"Lark poll bridge 起動（chat={chat_id}, {interval}秒間隔, Ctrl+Cで終了）…")

    while True:
        req = (
            ListMessageRequest.builder()
            .container_id_type("chat")
            .container_id(chat_id)
            .sort_type("ByCreateTimeDesc")
            .page_size(5)
            .build()
        )
        resp = client.im.v1.message.list(req)
        if resp.success() and resp.data.items:
            latest = resp.data.items[0]
            if seen is None:
                seen = latest.message_id  # 初回は既読扱い（過去分は通知しない）
            elif latest.message_id != seen:
                seen = latest.message_id
                body = latest.body.content if latest.body else "{}"
                text = extract_text(body, latest.msg_type)
                print(f"[新着] {summarize(text)}")
                notify_pet(summarize(text), state="jump")
        time.sleep(interval)


def main() -> None:
    app_id = os.environ.get("LARK_APP_ID")
    app_secret = os.environ.get("LARK_APP_SECRET")
    if not app_id or not app_secret:
        sys.exit("LARK_APP_ID / LARK_APP_SECRET を環境変数に設定してください。")

    mode = sys.argv[1] if len(sys.argv) > 1 else "event"
    if mode == "event":
        run_event(app_id, app_secret)
    elif mode == "poll":
        chat_id = os.environ.get("LARK_CHAT_ID")
        if not chat_id:
            sys.exit("pollモードには LARK_CHAT_ID が必要です。")
        run_poll(app_id, app_secret, chat_id)
    else:
        sys.exit(f"不明なモード: {mode}（event | poll）")


if __name__ == "__main__":
    main()
