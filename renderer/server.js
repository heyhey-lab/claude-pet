'use strict';

const http = require('http');

const DEFAULT_PORT = 45931;

/**
 * hookスクリプトからのイベントを受けるローカルHTTPサーバー。
 * 127.0.0.1バインドのみ（外部ネットワークには公開しない）。
 *
 * POST /event  … Claude Codeのhookペイロード（JSON）を受信 → onEvent(payload)
 * GET  /status … 現在の状態を返す（デバッグ用）
 */
function startServer({ onEvent, onNotify, getStatus, port = DEFAULT_PORT }) {
  const readBody = (req, handler) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) req.destroy(); // 異常に大きいボディは切断
    });
    req.on('end', () => handler(body));
  };

  const server = http.createServer((req, res) => {
    // Claude Code等のhookイベント（状態マシンを通す）
    if (req.method === 'POST' && req.url === '/event') {
      readBody(req, (body) => {
        try {
          onEvent(JSON.parse(body));
        } catch (_) {
          // 壊れたJSONは無視（hook側は結果を見ないため応答は同じ）
        }
        res.writeHead(204);
        res.end();
      });
      return;
    }

    // 汎用イベント口: 任意の駆動源が状態・吹き出し・OS通知を直接指定
    if (req.method === 'POST' && req.url === '/notify') {
      readBody(req, (body) => {
        try {
          onNotify(JSON.parse(body));
        } catch (_) {
          // 無視
        }
        res.writeHead(204);
        res.end();
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(getStatus()));
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { startServer, DEFAULT_PORT };
