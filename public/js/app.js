'use strict';

import { sound } from './sound.js';
import { JumpGame } from './games/jump.js';
import { FlappyGame } from './games/flappy.js';
import { Game2048 } from './games/game2048.js';
import { SnakeGame } from './games/snake.js';

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'em.token';

const GAME_CLASSES = { jump: JumpGame, flappy: FlappyGame, g2048: Game2048, snake: SnakeGame };
const GAME_UI = {
  jump: {
    tip: '按住屏幕 / 空格蓄力，松手起跳',
    stageClass: 'stage-jump',
    fallbackName: '跳一跳',
  },
  flappy: {
    tip: '点击屏幕 / 空格起飞，穿过龙门柱',
    stageClass: 'stage-flappy',
    fallbackName: '鲤跃龙门',
  },
  g2048: {
    tip: '滑动屏幕或按方向键 / WASD 合并数字',
    stageClass: 'stage-2048',
    fallbackName: '2048',
  },
  snake: {
    tip: '方向键 / WASD / 滑动屏幕控制蛇的方向',
    stageClass: 'stage-snake',
    fallbackName: '贪吃蛇',
  },
};

function readToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

function saveToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage can be disabled */
  }
}

const state = {
  token: readToken(),
  player: null,
  games: [],
  history: [],
  leaderboard: {},
  config: { dailyLimit: 3, timezone: 'Asia/Shanghai' },
  boardGame: 'jump',
  scope: 'today',
  loginGame: 'jump',
  loginBoards: {},
  currentRun: null,
  lastGame: 'jump',
  game: null,
  pending: null,
  submitting: false,
  starting: false,
  roundStartedAt: 0,
  lastScore: 0,
  lastSecond: null,
  toastTimer: null,
};

const numberFormat = new Intl.NumberFormat('zh-CN');
const clockFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatNumber(value) {
  return numberFormat.format(Number(value) || 0);
}

function formatTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: state.config.timezone || 'Asia/Shanghai',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return clockFormat.format(new Date(iso));
  }
}

function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatDuration(seconds) {
  if (seconds >= 120 && seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

function initials(name) {
  return [...String(name || '员')][0] || '员';
}

async function api(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (auth && state.token) headers.Authorization = `Bearer ${state.token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw Object.assign(new Error('网络连接失败，请检查网络后重试'), {
      status: 0,
      code: 'NETWORK',
    });
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.message || `请求失败（${response.status}）`);
    error.status = response.status;
    error.code = data.code || 'ERROR';
    throw error;
  }
  return data;
}

/* -------------------------------------------------------------------------- */
/* UI helpers                                                                 */
/* -------------------------------------------------------------------------- */

function toast(message, type = '') {
  const node = $('toast');
  node.textContent = message;
  node.className = `toast show ${type}`.trim();
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    node.className = 'toast';
  }, 3200);
}

function hideToast() {
  clearTimeout(state.toastTimer);
  $('toast').className = 'toast';
}

function showScreen(name) {
  for (const screen of ['login', 'lobby', 'game', 'result']) {
    $(`screen-${screen}`).classList.toggle('active', screen === name);
  }
  document.body.classList.toggle('in-game', name === 'game');
  window.scrollTo(0, 0);
  $('logoutBtn').classList.toggle('hidden', name === 'login' || name === 'game');
}

function setLoginNote(message, isError = false) {
  const note = $('loginNote');
  note.textContent = message;
  note.classList.toggle('error', isError);
}

function setLoginLoading(loading) {
  const button = $('loginBtn');
  const label = button.querySelector('span');
  button.disabled = loading;
  button.classList.toggle('is-loading', loading);
  label.textContent = loading ? '验证中' : '进入游戏厅';
}

function updateSoundButton() {
  $('soundBtn').setAttribute('aria-pressed', sound.muted ? 'false' : 'true');
  $('soundBtn').setAttribute('aria-label', sound.muted ? '开启音效' : '关闭音效');
}

function renderBoard(list, rows, { limit = 10, showDate = false } = {}) {
  list.innerHTML = '';
  if (!rows || !rows.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = '暂无成绩，等你来占榜';
    list.append(empty);
    return;
  }

  rows.slice(0, limit).forEach((row) => {
    const item = document.createElement('li');
    item.className = `rank-row${row.rank <= 3 ? ` top-${row.rank}` : ''}`;

    const rank = document.createElement('span');
    rank.className = 'rank-no';
    rank.textContent = String(row.rank).padStart(2, '0');

    const name = document.createElement('span');
    name.className = 'rank-name';
    name.textContent = row.name;
    if (showDate && row.date) {
      const date = document.createElement('span');
      date.className = 'rank-date';
      date.textContent = row.date;
      name.append(date);
    }

    const score = document.createElement('span');
    score.className = 'rank-score';
    score.textContent = formatNumber(row.score);

    item.append(rank, name, score);
    list.append(item);
  });
}

function gameInfo(key) {
  return state.games.find((game) => game.key === key) || null;
}

function setTabState(selector, activeKey, attribute) {
  document.querySelectorAll(`${selector} [data-${attribute}]`).forEach((tab) => {
    const active = tab.dataset[attribute] === activeKey;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

function renderGameCards() {
  document.querySelectorAll('[data-game-card]').forEach((card) => {
    const key = card.dataset.gameCard;
    const info = gameInfo(key);
    if (!info) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');

    const duration = card.querySelector('[data-duration]');
    const best = card.querySelector('[data-best]');
    const remaining = card.querySelector('[data-remaining]');
    const button = card.querySelector('[data-start]');
    const label = button?.querySelector('span');
    const empty = info.remaining <= 0;

    if (duration) duration.textContent = formatDuration(info.durationSeconds);
    if (best) best.textContent = formatNumber(info.best);
    if (remaining) remaining.textContent = String(info.remaining);
    card.classList.toggle('is-empty', empty);

    if (button) {
      button.disabled = empty || state.starting;
      if (label) label.textContent = empty ? '今日已用完' : '开始挑战';
    }
  });

  const used = state.games.reduce((sum, game) => sum + game.used, 0);
  const remaining = state.games.reduce((sum, game) => sum + game.remaining, 0);
  if ($('totalPlays')) $('totalPlays').textContent = String(used);
  if ($('lobbyRemaining')) $('lobbyRemaining').textContent = String(remaining);
}

function renderLoginBoard() {
  renderBoard($('loginBoard'), state.loginBoards[state.loginGame] || [], { limit: 5 });
  setTabState('#loginGameTabs', state.loginGame, 'game');
}

function renderLobbyBoard() {
  const board = state.leaderboard[state.boardGame] || { today: [], all: [] };
  renderBoard($('lobbyBoard'), board[state.scope] || [], {
    limit: 10,
    showDate: state.scope === 'all',
  });
  setTabState('#lobbyGameTabs', state.boardGame, 'game');
  setTabState('#screen-lobby', state.scope, 'scope');
}

function renderHistory() {
  const body = $('historyBody');
  body.innerHTML = '';
  const rows = state.history || [];
  $('historyCount').textContent = rows.length ? `最近 ${rows.length} 条` : '';
  $('historyEmpty').classList.toggle('hidden', rows.length > 0);
  $('historyTable').classList.toggle('hidden', rows.length === 0);

  for (const row of rows) {
    const tr = document.createElement('tr');
    const values = [
      formatTime(row.submittedAt || row.startedAt),
      row.gameName || GAME_UI[row.game]?.fallbackName || row.game,
      formatNumber(row.score),
      row.detailText || '—',
    ];
    values.forEach((value, index) => {
      const td = document.createElement('td');
      td.textContent = value;
      if (index === 0) td.className = 'dim';
      if (index === 2) td.className = 'score';
      tr.append(td);
    });
    body.append(tr);
  }
}

function renderLobby() {
  if (!state.player) return;

  $('avatar').textContent = initials(state.player.name);
  $('lobbyName').textContent = state.player.name;
  $('lobbyNo').textContent = state.player.no;

  renderGameCards();
  renderLobbyBoard();
  renderHistory();
}

function applySession(data) {
  if (data.token) {
    state.token = data.token;
    saveToken(data.token);
  }
  state.player = data.player || state.player;
  state.games = data.games || [];
  state.history = data.history || [];
  state.leaderboard = data.leaderboard || {};
  state.config = data.config || state.config;

  const keys = state.games.map((game) => game.key);
  if (!keys.includes(state.boardGame)) state.boardGame = keys[0] || 'jump';
  if (!keys.includes(state.loginGame)) state.loginGame = keys[0] || 'jump';

  renderGameCards();
  renderLobbyBoard();
  renderHistory();
  renderLoginBoard();
}

function clearSession() {
  state.token = '';
  state.player = null;
  state.games = [];
  state.history = [];
  state.leaderboard = {};
  state.currentRun = null;
  state.pending = null;
  saveToken('');
}

async function refreshSession(silent = false) {
  if (!state.token) return false;
  try {
    const data = await api('/api/me');
    applySession(data);
    if (!silent) renderLobby();
    return true;
  } catch (error) {
    if (error.status === 401) {
      clearSession();
      showScreen('login');
      if (!silent) toast('登录状态已失效，请重新登录', 'error');
    } else if (!silent) {
      toast(error.message, 'error');
    }
    return false;
  }
}

async function loadLoginBoard(game) {
  state.loginGame = game;
  renderLoginBoard();
  try {
    const data = await api(`/api/leaderboard?game=${encodeURIComponent(game)}&scope=today`, {
      auth: false,
    });
    state.loginBoards[game] = data.rows || [];
    if (state.loginGame === game) renderLoginBoard();
  } catch {
    if (state.loginGame === game) {
      $('loginBoard').innerHTML = '<li class="empty">排行榜暂时无法加载</li>';
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Game HUD / result                                                          */
/* -------------------------------------------------------------------------- */

function resetHud(durationMs) {
  state.lastScore = 0;
  state.lastSecond = null;
  $('hudScore').textContent = '0';
  $('hudPrimary').textContent = '准备';
  $('hudSecondary').textContent = GAME_UI[state.lastGame]?.fallbackName || '';
  $('hudClock').textContent = formatClock(durationMs);
  $('timebarFill').style.transform = 'scaleX(1)';
  document.querySelector('.timebar').classList.remove('danger');
}

function updateHud(stats) {
  $('hudScore').textContent = formatNumber(stats.score);
  if (stats.primary) $('hudPrimary').textContent = stats.primary;
  if (stats.secondary) $('hudSecondary').textContent = stats.secondary;

  if (stats.score > state.lastScore) {
    const node = $('hudScore');
    node.classList.remove('score-pop');
    void node.offsetWidth;
    node.classList.add('score-pop');
  }
  state.lastScore = stats.score;
}

function updateTimer(remainingMs, totalMs) {
  const fraction = Math.max(0, Math.min(1, remainingMs / Math.max(1, totalMs)));
  $('timebarFill').style.transform = `scaleX(${fraction})`;
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  if (seconds !== state.lastSecond) {
    state.lastSecond = seconds;
    $('hudClock').textContent = formatClock(remainingMs);
  }
  document.querySelector('.timebar').classList.toggle('danger', remainingMs <= 10000);
}

function animateScore(node, target, duration = 780) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || target <= 0) {
    node.textContent = formatNumber(target);
    return;
  }
  const start = performance.now();
  function frame(now) {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - progress) ** 3;
    node.textContent = formatNumber(Math.round(target * eased));
    if (progress < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function statItems(game, detail, elapsedMs) {
  const d = detail || {};
  if (game === 'jump') {
    const jumps = d.jumps || 0;
    const perfects = d.perfects || 0;
    return [
      { label: '成功跳跃', value: jumps },
      { label: '完美落地', value: perfects },
      { label: '完美率', value: jumps ? `${Math.round((perfects / jumps) * 100)}%` : '0%' },
    ];
  }
  if (game === 'flappy') {
    return [
      { label: '穿越龙门柱', value: d.pipes || 0 },
      { label: '点击次数', value: d.flaps || 0 },
      { label: '存活时间', value: `${Math.max(0, Math.round((elapsedMs || 0) / 1000))} 秒` },
    ];
  }
  if (game === 'g2048') {
    return [
      { label: '最大数字', value: d.maxTile || 0 },
      { label: '移动步数', value: d.moves || 0 },
      { label: '合并次数', value: d.merges || 0 },
    ];
  }
  if (game === 'snake') {
    return [
      { label: '吃到食物', value: d.food || 0 },
      { label: '蛇身长度', value: d.length || 0 },
      { label: '存活时间', value: `${Math.max(0, Math.round((elapsedMs || 0) / 1000))} 秒` },
    ];
  }
  return [
    { label: '命中节点', value: d.hits || 0 },
    { label: '最高连击', value: d.maxCombo || 0 },
    { label: '误触病毒', value: d.bombs || 0 },
  ];
}

function showResult(stats, gameKey) {
  const info = gameInfo(gameKey);
  const ui = GAME_UI[gameKey] || { fallbackName: gameKey };
  const name = info?.name || ui.fallbackName;

  $('resultGameName').textContent = name;
  $('resultGameName').className = `result-badge result-${gameKey}`;
  $('resultStatus').textContent = '成绩上传中…';
  $('resultStatus').classList.remove('error');
  $('resultRankLabel').textContent = `今日${name}排名`;
  $('resultRank').textContent = '—';
  $('resultRank').classList.remove('rank-gold');
  $('resultBest').textContent = formatNumber(info?.best || 0);
  $('resultRemaining').textContent = `${info?.remaining ?? 0} 次`;
  $('resultNote').textContent = '成绩提交后不可修改，排名按该游戏今日最高分计算。';
  $('retryBtn').classList.add('hidden');
  $('againBtn').classList.remove('hidden');
  $('againBtn').disabled = true;
  $('againBtn').textContent = '再玩一次';

  const items = statItems(gameKey, stats.detail, stats.elapsedMs);
  const container = $('resultStats');
  container.innerHTML = '';
  for (const item of items) {
    const wrap = document.createElement('div');
    const value = document.createElement('b');
    value.textContent = String(item.value);
    const label = document.createElement('span');
    label.textContent = item.label;
    wrap.append(value, label);
    container.append(wrap);
  }

  animateScore($('resultScore'), stats.score);
  showScreen('result');
}

async function submitPending() {
  if (!state.pending || state.submitting) return;
  state.submitting = true;
  $('retryBtn').disabled = true;
  $('resultStatus').textContent = '成绩上传中…';
  $('resultStatus').classList.remove('error');

  try {
    const payload = state.pending;
    const result = await api('/api/runs/submit', {
      method: 'POST',
      body: {
        runId: payload.runId,
        score: payload.score,
        detail: payload.detail,
      },
    });

    state.pending = null;
    state.lastGame = result.game;
    const info = gameInfo(result.game);
    if (info) {
      info.remaining = result.remaining;
      info.best = result.bestToday;
      info.personalBest = result.personalBest;
      info.rank = result.rank;
      info.players = result.totalPlayers;
      info.used = Math.max(0, (info.limit || 3) - result.remaining);
    }

    $('resultStatus').textContent = result.duplicate ? '成绩已记录（重复提交已忽略）' : '成绩已记录';
    $('resultRank').textContent = result.rank ? `#${result.rank} / ${result.totalPlayers}` : '—';
    $('resultRank').classList.toggle('rank-gold', result.rank > 0 && result.rank <= 3);
    $('resultBest').textContent = formatNumber(result.bestToday);
    $('resultRemaining').textContent = `${result.remaining} 次`;
    $('retryBtn').classList.add('hidden');
    $('againBtn').classList.remove('hidden');
    $('againBtn').disabled = result.remaining <= 0;
    $('againBtn').textContent = result.remaining > 0 ? '再玩一次' : '今日次数已用完';
    $('resultNote').textContent =
      result.remaining > 0
        ? `「${result.gameName}」今日还可挑战 ${result.remaining} 次，成绩提交后不可修改。`
        : `「${result.gameName}」今天的次数已用完，明天 00:00 重置。`;

    if (result.isNewBest && result.score > 0) toast('新纪录！', 'success');
    else toast('成绩已记录', 'success');

    await refreshSession(true);
    renderLobby();
  } catch (error) {
    const unrecoverable = [400, 404, 409].includes(error.status) && error.code !== 'NETWORK';
    $('resultStatus').textContent = `成绩上传失败：${error.message}`;
    $('resultStatus').classList.add('error');
    $('againBtn').disabled = true;

    if (unrecoverable) {
      $('retryBtn').classList.add('hidden');
      $('resultNote').textContent = '这一局未能记录，次数已经消耗。可以返回大厅查看今日成绩。';
    } else {
      $('retryBtn').classList.remove('hidden');
      $('retryBtn').disabled = false;
      $('resultNote').textContent = '这一局已经消耗了一次机会，请点击“重新提交成绩”。';
    }
    toast(unrecoverable ? '本局成绩未能记录' : '成绩未上传，请重试', 'error');
  } finally {
    state.submitting = false;
  }
}

async function handleRoundEnd(stats) {
  const run = state.currentRun;
  const finishedGame = state.game;
  state.game = null;
  sound.end();
  if (finishedGame) finishedGame.destroy();
  if (!run) {
    toast('本局信息丢失，请返回大厅重新开始', 'error');
    showScreen('lobby');
    return;
  }
  stats.elapsedMs = Math.max(0, performance.now() - state.roundStartedAt);
  state.pending = {
    runId: run.id,
    game: run.game,
    score: stats.score,
    detail: stats.detail,
  };
  showResult(stats, run.game);
  await submitPending();
}

/* -------------------------------------------------------------------------- */
/* Actions                                                                    */
/* -------------------------------------------------------------------------- */

async function startGame(gameKey) {
  if (state.starting) return;
  if (!state.player) {
    showScreen('login');
    return;
  }
  const info = gameInfo(gameKey);
  if (!info) {
    toast('游戏不存在，请刷新页面', 'error');
    return;
  }
  if (info.remaining <= 0) {
    toast(`今天「${info.name}」的挑战次数已用完，明天再来`, 'error');
    return;
  }

  state.starting = true;
  state.lastGame = gameKey;
  hideToast();
  sound.unlock();
  document.querySelectorAll('[data-start]').forEach((button) => {
    button.disabled = true;
  });

  try {
    const data = await api('/api/runs/start', { method: 'POST', body: { game: gameKey } });
    state.currentRun = data.run;
    const index = state.games.findIndex((game) => game.key === gameKey);
    if (index >= 0) state.games[index] = data.game;

    const ui = GAME_UI[gameKey] || { tip: '', stageClass: '' };
    const gameInfoData = gameInfo(gameKey);
    $('gameBadge').textContent = gameInfoData?.name || ui.fallbackName || '游戏';
    $('gameSub').textContent = gameInfoData?.tagline || '';
    $('gameTip').textContent = ui.tip || '';
    $('stageWrap').dataset.game = gameKey;
    $('gameStage').className = `game-stage ${ui.stageClass || ''}`.trim();
    $('gameStage').innerHTML = '';
    resetHud(data.run.durationMs);
    showScreen('game');

    if (state.game) {
      state.game.destroy();
      state.game = null;
    }

    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const GameClass = GAME_CLASSES[gameKey];
    if (!GameClass) throw new Error('该游戏暂不可用');
    state.game = new GameClass({
      stage: $('gameStage'),
      durationMs: data.run.durationMs,
      onScore: updateHud,
      onTick: updateTimer,
      onEnd: handleRoundEnd,
    });
    state.roundStartedAt = performance.now();
    sound.start();
    state.game.start();
  } catch (error) {
    if (state.game) {
      state.game.destroy();
      state.game = null;
    }
    toast(error.message, 'error');
    if (error.code === 'NO_ATTEMPTS') {
      const infoNow = gameInfo(gameKey);
      if (infoNow) infoNow.remaining = 0;
    }
    showScreen('lobby');
    renderLobby();
  } finally {
    state.starting = false;
    renderGameCards();
  }
}

async function handleLogin(event) {
  event.preventDefault();
  setLoginNote('首次登录将自动创建档案，工号与姓名需保持一致。');
  const no = $('employeeNo').value.trim();
  const name = $('playerName').value.trim();

  if (!no) {
    setLoginNote('请输入工号', true);
    $('employeeNo').focus();
    return;
  }
  if (!name) {
    setLoginNote('请输入姓名', true);
    $('playerName').focus();
    return;
  }

  setLoginLoading(true);
  try {
    const data = await api('/api/login', {
      method: 'POST',
      auth: false,
      body: { employeeNo: no, name },
    });
    applySession(data);
    $('loginForm').reset();
    setLoginNote('首次登录将自动创建档案，工号与姓名需保持一致。');
    state.boardGame = state.games[0]?.key || 'jump';
    state.scope = 'today';
    renderLobby();
    showScreen('lobby');
    toast(`欢迎，${data.player.name}`, 'success');
  } catch (error) {
    setLoginNote(error.message, true);
  } finally {
    setLoginLoading(false);
  }
}

function openRules() {
  $('rulesModal').classList.remove('hidden');
  document.body.classList.add('modal-open');
  $('rulesModal').querySelector('.modal-close')?.focus();
}

function closeRules() {
  $('rulesModal').classList.add('hidden');
  document.body.classList.remove('modal-open');
}

function destroyGame() {
  if (state.game) {
    state.game.destroy();
    state.game = null;
  }
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  $('loginForm').addEventListener('submit', handleLogin);
  $('employeeNo').addEventListener('input', () =>
    setLoginNote('首次登录将自动创建档案，工号与姓名需保持一致。'),
  );
  $('playerName').addEventListener('input', () =>
    setLoginNote('首次登录将自动创建档案，工号与姓名需保持一致。'),
  );

  document.querySelectorAll('[data-start]').forEach((button) => {
    button.addEventListener('click', () => startGame(button.dataset.start));
  });

  $('againBtn').addEventListener('click', () => {
    if (state.pending) return;
    const info = gameInfo(state.lastGame);
    if (!info || info.remaining <= 0) {
      toast('这个游戏的次数已用完，换一个试试', 'error');
      return;
    }
    startGame(state.lastGame);
  });

  $('backBtn').addEventListener('click', async () => {
    state.currentRun = null;
    state.pending = null;
    if (state.lastGame) state.boardGame = state.lastGame;
    await refreshSession(true);
    renderLobby();
    showScreen('lobby');
  });

  $('retryBtn').addEventListener('click', submitPending);

  $('logoutBtn').addEventListener('click', () => {
    destroyGame();
    clearSession();
    showScreen('login');
    setLoginNote('已退出登录，可重新输入工号与姓名。');
    loadLoginBoard(state.loginGame);
  });

  document.querySelectorAll('#loginGameTabs [data-game]').forEach((tab) => {
    tab.addEventListener('click', () => loadLoginBoard(tab.dataset.game));
  });

  document.querySelectorAll('#lobbyGameTabs [data-game]').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.boardGame = tab.dataset.game;
      renderLobbyBoard();
    });
  });

  document.querySelectorAll('[data-scope]').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.scope = tab.dataset.scope === 'all' ? 'all' : 'today';
      renderLobbyBoard();
    });
  });

  $('soundBtn').addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    updateSoundButton();
    if (!sound.muted) sound.tone({ freq: 660, duration: 0.08, type: 'triangle', volume: 0.03 });
  });

  $('rulesBtn').addEventListener('click', openRules);
  document.querySelectorAll('[data-close]').forEach((node) => {
    node.addEventListener('click', closeRules);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('rulesModal').classList.contains('hidden')) closeRules();
  });

  $('rulesModal').addEventListener('click', (event) => {
    if (event.target === $('rulesModal')) closeRules();
  });

  // 游戏内（尤其跳一跳需要长时间按住屏幕）禁止浏览器弹出长按菜单 / 框选文字。
  const inGame = () => document.body.classList.contains('in-game');
  document.addEventListener('contextmenu', (event) => {
    if (inGame()) event.preventDefault();
  });
  document.addEventListener('selectstart', (event) => {
    if (inGame()) event.preventDefault();
  });
  document.addEventListener(
    'touchstart',
    (event) => {
      if (inGame() && event.touches.length > 1) event.preventDefault();
    },
    { passive: false },
  );
}

async function init() {
  bindEvents();
  updateSoundButton();
  renderBoard($('lobbyBoard'), [], {});
  loadLoginBoard('jump');

  if (state.token) {
    const ok = await refreshSession(true);
    if (ok && state.player) {
      renderLobby();
      showScreen('lobby');
      return;
    }
  }
  clearSession();
  showScreen('login');
}

init();
