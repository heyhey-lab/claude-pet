'use strict';

const { EventEmitter } = require('events');

// スプライト行: 0=idle / 1=wave / 2=run / 3=failed / 4=review / 5=jump / 6-8=予備

function trunc(s, n = 24) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n - 1) + '…';
}

function baseName(p) {
  return typeof p === 'string' ? p.split('/').pop() : '';
}

/** tool_name / tool_input から「今何をしているか」の吹き出し文を作る */
function describeTool(toolName, toolInput = {}) {
  const input = toolInput || {};
  switch (toolName) {
    case 'Bash':
      return `実行中: ${trunc(input.command || 'コマンド')}`;
    case 'Edit':
    case 'MultiEdit':
      return `${baseName(input.file_path) || 'ファイル'} を編集中`;
    case 'Write':
      return `${baseName(input.file_path) || 'ファイル'} を書き込み中`;
    case 'Read':
      return `${baseName(input.file_path) || 'ファイル'} を読んでるよ`;
    case 'NotebookEdit':
      return `${baseName(input.notebook_path) || 'ノート'} を編集中`;
    case 'Glob':
      return `探し物中: ${trunc(input.pattern || '')}`;
    case 'Grep':
      return `検索中: ${trunc(input.pattern || '')}`;
    case 'WebFetch':
      return '調べ物中…';
    case 'WebSearch':
      return `検索中: ${trunc(input.query || '')}`;
    case 'Task':
      return 'サブエージェント起動';
    case 'TodoWrite':
      return 'タスク整理中';
    default:
      if (typeof toolName === 'string' && toolName.startsWith('mcp__')) {
        return `${toolName.split('__')[1] || 'MCP'} を実行中`;
      }
      return `${toolName || 'ツール'} を実行中`;
  }
}

/**
 * PostToolUseのtool_responseから失敗を検出するヒューリスティック。
 * 汎用のエラーフラグは存在しないため、誤検知しない側（=失敗と判定しない側）に倒す。
 */
function detectFailure(toolName, toolResponse) {
  if (toolResponse == null) return false;

  if (typeof toolResponse === 'string') {
    return /^Error/i.test(toolResponse.trim());
  }
  if (typeof toolResponse !== 'object') return false;

  if (toolResponse.is_error === true) return true;
  if (toolResponse.isError === true) return true; // MCPツールの慣例
  if (typeof toolResponse.error === 'string' && toolResponse.error.length > 0) return true;

  // Bash: {stdout, stderr, interrupted} — exit codeは来ない。
  // stderr非空だけでは警告と区別できないので、中断のみ失敗扱いにする。
  if (toolName === 'Bash') {
    return toolResponse.interrupted === true;
  }

  return false;
}

/**
 * Claude Codeのhookイベントをアニメ状態に変換するステートマシン。
 * - sticky状態（run/review）はイベントで明示的に解除されるまで維持
 * - transient状態（wave/jump/failed）は保持時間後にsticky→idleへ戻る
 * - 状態変化時に 'state' イベント {state, bubble} をemitする
 */
class PetStateMachine extends EventEmitter {
  constructor() {
    super();
    this.current = 'idle';
    this.sticky = null; // 'run' | 'review' | null
    this.timer = null;
    this.fidgetTimer = null;
    this.turnHadError = false;
    this._scheduleFidget();
  }

  /** idleが続いたとき、たまに手を振る等の小芝居を入れて「生きてる感」を出す */
  _scheduleFidget() {
    clearTimeout(this.fidgetTimer);
    const delay = 9000 + Math.floor(Math.random() * 12000); // 9〜21秒間隔
    this.fidgetTimer = setTimeout(() => {
      if (this.current === 'idle' && !this.sticky) {
        // 吹き出しなしで短く動くだけ（通知もしない）
        this.current = 'wave';
        this.emit('state', { state: 'wave', bubble: null, notify: null });
        setTimeout(() => {
          if (this.current === 'wave' && !this.sticky) {
            this.current = 'idle';
            this.emit('state', { state: 'idle', bubble: null, notify: null });
          }
        }, 1400);
      }
      this._scheduleFidget();
    }, delay);
  }

  handleEvent(payload) {
    const event = payload.hook_event_name;
    switch (event) {
      case 'SessionStart':
        this.turnHadError = false;
        this._transient('wave', 2000, 'こんにちは！');
        break;

      case 'UserPromptSubmit':
        // 新しいターン開始: 前ターンのfailed/reviewをクリア
        this.turnHadError = false;
        this._setSticky(null);
        this._apply('idle', null);
        break;

      case 'PreToolUse':
        this._setSticky('run');
        this._apply('run', describeTool(payload.tool_name, payload.tool_input));
        break;

      case 'PostToolUse': {
        const failed = detectFailure(payload.tool_name, payload.tool_response);
        this._setSticky(null);
        if (failed) {
          this.turnHadError = true;
          this._transient('failed', 2500, 'エラーが出たみたい', { title: 'Claude Code', body: 'エラーが出たみたい' });
        } else {
          this._transient('jump', 1500, null);
        }
        break;
      }

      case 'Notification': {
        const message = typeof payload.message === 'string' ? payload.message : '';
        this._setSticky('review');
        const bubble = /permission|許可/i.test(message) ? '許可待ちだよ' : (message || '確認してほしいな');
        // 「あなた待ち」= 席を外している可能性が高いのでOS通知を出す
        this._apply('review', bubble, { title: 'Claude Code', body: bubble });
        break;
      }

      case 'Stop':
        this._setSticky(null);
        if (this.turnHadError) {
          this._apply('idle', '終わったよ（エラーあり）', { title: 'Claude Code', body: '終わったよ（エラーあり）' });
        } else {
          this._transient('jump', 2000, '完了したよ！', { title: 'Claude Code', body: '完了したよ！' });
        }
        this.turnHadError = false;
        break;

      case 'SubagentStop':
        // 親エージェントはまだ動作中の可能性があるため、吹き出しなしの控えめな反応に留める
        if (this.sticky !== 'review') this._transient('jump', 1000, null);
        break;

      case 'SessionEnd':
        // 常時表示仕様のためウィンドウは消さず、idleに戻すだけ
        this._setSticky(null);
        this._apply('idle', 'おつかれさま！');
        break;

      default:
        // PreCompact等は無視
        break;
    }
  }

  /** ユーザーがペットに触れたときの反応。level 1=poke / 2=はしゃぐ / 4=大はしゃぎ */
  poke(level = 1) {
    if (this.sticky) return; // run/review中は邪魔しない
    if (level >= 4) {
      this._transient('jump', 2400, null); // flail: 長めに跳ねる
    } else if (level >= 2) {
      this._transient('jump', 1200, null);
    } else {
      this._transient('wave', 1400, null);
    }
  }

  /**
   * 汎用イベント口から任意の状態・吹き出しを再生する（Claude Code以外の駆動源用）。
   * @param {{state?:string, bubble?:string|null, holdMs?:number, notify?:{title,body}|null}} opts
   */
  custom({ state = 'wave', bubble = null, holdMs = 4000, notify = null } = {}) {
    this._transient(state, holdMs, bubble, notify);
  }

  _setSticky(state) {
    this.sticky = state;
  }

  _transient(state, holdMs, bubble, notify = null) {
    this._apply(state, bubble, notify);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this._apply(this.sticky || 'idle', null);
    }, holdMs);
  }

  _apply(state, bubble, notify = null) {
    clearTimeout(this.timer);
    this.timer = null;
    this.current = state;
    this.emit('state', { state, bubble, notify });
  }
}

module.exports = { PetStateMachine, detectFailure };
