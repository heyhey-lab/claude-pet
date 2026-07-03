#!/usr/bin/env bash
# claude-pet bridge — Claude Codeのhookイベントをペットレンダラーへ転送する。
# Claude Codeを絶対にブロックしない: timeout 1秒・結果を問わず常に exit 0。
PORT_FILE="$HOME/.claude-pets/bridge.port"
DEFAULT_PORT=45931
PORT="$DEFAULT_PORT"
if [ -f "$PORT_FILE" ]; then
  FILE_PORT=$(cat "$PORT_FILE" 2>/dev/null)
  [ -n "$FILE_PORT" ] && PORT="$FILE_PORT"
fi

curl -s -m 1 -o /dev/null -X POST "http://127.0.0.1:${PORT}/event" \
  -H "Content-Type: application/json" \
  -d @- >/dev/null 2>&1

exit 0
