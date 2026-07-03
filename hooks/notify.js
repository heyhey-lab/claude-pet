#!/usr/bin/env node
// claude-pet bridge — Claude Codeのhookイベントをペットレンダラーへ転送する（Node版・OS非依存）。
// Claude Codeを絶対にブロックしない: timeout 1秒・結果を問わず常に exit 0。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

// どんな異常があっても正常終了する（hookとしての絶対条件）
process.on('uncaughtException', () => process.exit(0));
// 保険: 何かが刺さっても1.5秒で必ず終了する（unrefで通常時の終了は妨げない）
setTimeout(() => process.exit(0), 1500).unref();

const DEFAULT_PORT = 45931;
let port = DEFAULT_PORT;
try {
  const filePort = parseInt(fs.readFileSync(path.join(os.homedir(), '.claude-pets', 'bridge.port'), 'utf8'), 10);
  if (filePort > 0) port = filePort;
} catch (_) {}

const chunks = [];
let size = 0;
process.stdin.on('data', (chunk) => {
  size += chunk.length;
  if (size > 1e6) process.exit(0); // server.jsと同じ1MB上限
  chunks.push(chunk);
});
process.stdin.on('error', () => process.exit(0));
process.stdin.on('end', () => {
  const req = http.request(
    {
      host: '127.0.0.1',
      port,
      path: '/event',
      method: 'POST',
      timeout: 1000,
      headers: { 'Content-Type': 'application/json' },
    },
    (res) => {
      res.resume();
      res.on('end', () => process.exit(0));
    }
  );
  req.on('error', () => process.exit(0));
  req.on('timeout', () => {
    req.destroy();
    process.exit(0);
  });
  req.end(Buffer.concat(chunks));
});
