'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const { Store } = require('./lib/store');
const { signToken, verifyToken, passwordMatches, randomPassword } = require('./lib/auth');
const {
  TIMEZONE,
  dateKey,
  formatDateTime,
  isDateKey,
  normalizeName,
  normalizeEmployeeNo,
  nameLength,
  toInt,
  httpError,
  csvLine,
} = require('./lib/util');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);

function envInt(name, fallback, min, max) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(raw)));
}

const DAILY_LIMIT = envInt('DAILY_LIMIT', 3, 1, 20);

/**
 * Four active games for the Molex annual-meeting warm-up. Retired games stay in
 * the definition list so historical scores can still be reviewed and exported.
 */
const GAME_DEFS = {
  jump: {
    key: 'jump',
    name: '跳一跳',
    kicker: 'JUMP',
    tagline: '蓄力起跳，步步高升',
    durationSeconds: envInt('JUMP_DURATION_SECONDS', 90, 1, 600),
    maxScore: 5000,
    active: true,
  },
  flappy: {
    key: 'flappy',
    name: '鲤跃龙门',
    kicker: 'FLAPPY',
    tagline: '点击起飞，穿过柱阵',
    durationSeconds: envInt('FLAPPY_DURATION_SECONDS', 90, 1, 300),
    maxScore: 1000,
    active: true,
  },
  g2048: {
    key: 'g2048',
    name: '2048',
    kicker: '2048',
    tagline: '滑动合并，数字翻倍',
    durationSeconds: envInt('G2048_DURATION_SECONDS', 120, 30, 600),
    maxScore: 200000,
    active: true,
  },
  snake: {
    key: 'snake',
    name: '贪吃蛇',
    kicker: 'SNAKE',
    tagline: '吃满加分，越长越快',
    durationSeconds: envInt('SNAKE_DURATION_SECONDS', 90, 30, 300),
    maxScore: 10000,
    active: true,
  },
  matrix: {
    key: 'matrix',
    name: '能量矩阵（旧版）',
    kicker: 'LEGACY',
    tagline: '旧版游戏',
    durationSeconds: 60,
    maxScore: 48000,
    active: false,
  },
};

const ACTIVE_GAMES = Object.values(GAME_DEFS).filter((game) => game.active);
const EMPLOYEE_TOKEN_TTL = 30 * 24 * 60 * 60;
const ADMIN_TOKEN_TTL = 12 * 60 * 60;
const BODY_LIMIT = 16 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

let store;
let adminPassword = '';
let employeeById = new Map();
let employeeByNo = new Map();
let server;

function reindex() {
  employeeById = new Map();
  employeeByNo = new Map();
  for (const employee of store.data.employees) {
    employeeById.set(employee.id, employee);
    employeeByNo.set(employee.noKey, employee);
  }
}

/* -------------------------------------------------------------------------- */
/* Game metadata / scoring                                                    */
/* -------------------------------------------------------------------------- */

function publicGame(def) {
  return {
    key: def.key,
    name: def.name,
    kicker: def.kicker,
    tagline: def.tagline,
    durationSeconds: def.durationSeconds,
    limit: DAILY_LIMIT,
  };
}

function gameName(key) {
  return GAME_DEFS[key]?.name || key || '未知游戏';
}

function detailText(game, detail) {
  const d = detail && typeof detail === 'object' ? detail : {};
  if (game === 'jump') return `跳跃 ${d.jumps || 0} · 完美 ${d.perfects || 0}`;
  if (game === 'flappy') return `穿柱 ${d.pipes || 0} · 点击 ${d.flaps || 0}`;
  if (game === 'g2048') return `最大 ${d.maxTile || 0} · 步数 ${d.moves || 0}`;
  if (game === 'snake') return `长度 ${d.length || 0} · 食物 ${d.food || 0}`;
  if (game === 'matrix') return `连击 ${d.maxCombo || 0} · 命中 ${d.hits || 0}`;
  return '—';
}

function todayUsage(employee, game) {
  const today = dateKey();
  const runs = store.data.runs.filter(
    (run) => run.employeeId === employee.id && run.game === game && run.date === today,
  );
  const best = runs
    .filter((run) => run.status === 'finished')
    .reduce((value, run) => Math.max(value, run.score), 0);
  return {
    date: today,
    limit: DAILY_LIMIT,
    used: runs.length,
    remaining: Math.max(0, DAILY_LIMIT - runs.length),
    best,
  };
}

function personalBest(employeeId, game) {
  return store.data.runs
    .filter(
      (run) => run.employeeId === employeeId && run.game === game && run.status === 'finished',
    )
    .reduce((best, run) => Math.max(best, run.score), 0);
}

function bestRunsByEmployee(runs) {
  const best = new Map();
  for (const run of runs) {
    const current = best.get(run.employeeId);
    if (
      !current ||
      run.score > current.score ||
      (run.score === current.score && String(run.submittedAt) < String(current.submittedAt))
    ) {
      best.set(run.employeeId, run);
    }
  }
  return best;
}

function sortBestRuns(runs) {
  return [...bestRunsByEmployee(runs).values()].sort(
    (a, b) =>
      b.score - a.score || String(a.submittedAt || '').localeCompare(String(b.submittedAt || '')),
  );
}

function buildLeaderboard(scope = 'today', game = 'jump', limit = 10) {
  const today = dateKey();
  const pool = store.data.runs.filter(
    (run) =>
      run.status === 'finished' &&
      run.game === game &&
      (scope !== 'today' || run.date === today),
  );
  return sortBestRuns(pool)
    .slice(0, limit)
    .map((run, index) => ({
      rank: index + 1,
      name: run.name,
      score: run.score,
      date: run.date,
    }));
}

function dailyRankFor(employeeId, game) {
  const today = dateKey();
  const pool = store.data.runs.filter(
    (run) => run.status === 'finished' && run.game === game && run.date === today,
  );
  const sorted = sortBestRuns(pool);
  const index = sorted.findIndex((run) => run.employeeId === employeeId);
  return { rank: index >= 0 ? index + 1 : 0, total: sorted.length };
}

function gameState(employee, game) {
  const def = GAME_DEFS[game];
  if (!def) return null;
  const usage = todayUsage(employee, game);
  const ranking = dailyRankFor(employee.id, game);
  const top = buildLeaderboard('today', game, 1)[0];
  return {
    ...publicGame(def),
    used: usage.used,
    remaining: usage.remaining,
    best: usage.best,
    rank: ranking.rank,
    players: ranking.total,
    topScore: top ? top.score : 0,
    personalBest: personalBest(employee.id, game),
  };
}

function publicGames(employee) {
  return ACTIVE_GAMES.map((def) => gameState(employee, def.key));
}

function buildRunResult(run, duplicate = false) {
  const def = GAME_DEFS[run.game] || GAME_DEFS.matrix;
  const bestToday = store.data.runs
    .filter(
      (item) =>
        item.employeeId === run.employeeId &&
        item.game === run.game &&
        item.date === run.date &&
        item.status === 'finished',
    )
    .reduce((best, item) => Math.max(best, item.score), 0);
  const otherBest = store.data.runs
    .filter(
      (item) =>
        item.employeeId === run.employeeId &&
        item.game === run.game &&
        item.status === 'finished' &&
        item.id !== run.id,
    )
    .reduce((best, item) => Math.max(best, item.score), 0);
  const ranking = dailyRankFor(run.employeeId, run.game);
  const usage = todayUsage(employeeById.get(run.employeeId), run.game);
  return {
    runId: run.id,
    game: run.game,
    gameName: def.name,
    score: run.score,
    detail: run.detail || {},
    detailText: detailText(run.game, run.detail),
    bestToday,
    personalBest: personalBest(run.employeeId, run.game),
    isNewBest: run.score > otherBest,
    rank: ranking.rank,
    totalPlayers: ranking.total,
    remaining: usage.remaining,
    duplicate,
  };
}

function employeeProfile(employee) {
  return { no: employee.no, name: employee.name };
}

function publicHistory(employeeId, limit = 12) {
  return store.data.runs
    .filter((run) => run.employeeId === employeeId && run.status === 'finished')
    .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')))
    .slice(0, limit)
    .map((run) => ({
      id: run.id,
      game: run.game,
      gameName: gameName(run.game),
      score: run.score,
      detail: run.detail || {},
      detailText: detailText(run.game, run.detail),
      date: run.date,
      startedAt: run.startedAt,
      submittedAt: run.submittedAt,
    }));
}

function leaderboardBundle() {
  const bundle = {};
  for (const def of ACTIVE_GAMES) {
    bundle[def.key] = {
      today: buildLeaderboard('today', def.key),
      all: buildLeaderboard('all', def.key),
    };
  }
  return bundle;
}

function sessionPayload(employee) {
  return {
    token: signToken({ sub: employee.id, role: 'employee' }, store.data.secret, EMPLOYEE_TOKEN_TTL),
    player: employeeProfile(employee),
    games: publicGames(employee),
    history: publicHistory(employee.id),
    leaderboard: leaderboardBundle(),
    config: {
      dailyLimit: DAILY_LIMIT,
      timezone: TIMEZONE,
    },
    serverTime: new Date().toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* Admin helpers                                                              */
/* -------------------------------------------------------------------------- */

function decorateRun(run, rankMap, attemptMap) {
  return {
    id: run.id,
    employeeNo: run.employeeNo,
    name: run.name,
    game: run.game,
    gameName: gameName(run.game),
    date: run.date,
    score: run.score,
    detail: run.detail || {},
    detailText: detailText(run.game, run.detail),
    startedAt: run.startedAt,
    submittedAt: run.submittedAt,
    attemptNo: attemptMap.get(run.id) || null,
    rank: rankMap.get(`${run.date}:${run.game}:${run.employeeId}`) || null,
  };
}

function buildAttemptMap() {
  const groups = new Map();
  for (const run of store.data.runs) {
    const key = `${run.employeeId}:${run.date}:${run.game}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  const map = new Map();
  for (const runs of groups.values()) {
    runs
      .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
      .forEach((run, index) => map.set(run.id, index + 1));
  }
  return map;
}

function buildRankMap() {
  const byGameDate = new Map();
  for (const run of store.data.runs) {
    if (run.status !== 'finished') continue;
    const key = `${run.date}:${run.game}`;
    if (!byGameDate.has(key)) byGameDate.set(key, []);
    byGameDate.get(key).push(run);
  }
  const map = new Map();
  for (const [key, runs] of byGameDate) {
    sortBestRuns(runs).forEach((run, index) => {
      map.set(`${key}:${run.employeeId}`, index + 1);
    });
  }
  return map;
}

function filterRuns({ date, query, game }) {
  const q = String(query || '').trim().toLowerCase();
  return store.data.runs
    .filter((run) => run.status === 'finished')
    .filter((run) => !date || run.date === date)
    .filter((run) => !game || run.game === game)
    .filter(
      (run) =>
        !q ||
        String(run.employeeNo).toLowerCase().includes(q) ||
        String(run.name).toLowerCase().includes(q),
    )
    .sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
}

function parseGameParam(value, { allowAll = true } = {}) {
  const game = String(value || '').trim();
  if (!game || game === 'all') {
    if (allowAll) return '';
    throw httpError(400, '缺少游戏参数', 'BAD_GAME');
  }
  if (!GAME_DEFS[game]) throw httpError(400, '游戏不存在', 'BAD_GAME');
  return game;
}

/* -------------------------------------------------------------------------- */
/* HTTP plumbing                                                              */
/* -------------------------------------------------------------------------- */

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

async function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(httpError(413, '请求内容过大', 'TOO_LARGE'));
      if (size === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(httpError(400, '请求格式不正确', 'BAD_JSON'));
        }
        resolve(parsed);
      } catch {
        reject(httpError(400, '请求格式不正确', 'BAD_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function authPayload(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  return verifyToken(header.slice(7).trim(), store.data.secret);
}

function requireEmployee(req) {
  const payload = authPayload(req);
  if (!payload || payload.role !== 'employee') {
    throw httpError(401, '登录状态已失效，请重新登录', 'UNAUTHORIZED');
  }
  const employee = employeeById.get(payload.sub);
  if (!employee) throw httpError(401, '账号不存在，请重新登录', 'UNAUTHORIZED');
  return employee;
}

function requireAdmin(req) {
  const payload = authPayload(req);
  if (!payload || payload.role !== 'admin') {
    throw httpError(401, '管理员登录已失效', 'UNAUTHORIZED');
  }
  return payload;
}

function requestIp(req) {
  return req.socket.remoteAddress || 'unknown';
}

const rateBuckets = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count > limit;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (now - bucket.start > 30 * 60 * 1000) rateBuckets.delete(key);
  }
}, 10 * 60 * 1000).unref();

/* -------------------------------------------------------------------------- */
/* API routes                                                                 */
/* -------------------------------------------------------------------------- */

async function handleLogin(req, res) {
  if (rateLimited(`login:${requestIp(req)}`, 300, 10 * 60 * 1000)) {
    throw httpError(429, '操作过于频繁，请稍后再试', 'RATE_LIMITED');
  }
  const body = await readJson(req);
  const no = normalizeEmployeeNo(body.employeeNo);
  const name = normalizeName(body.name);

  if (!/^[A-Za-z0-9_-]{1,32}$/.test(no)) {
    throw httpError(400, '工号只能包含字母、数字、下划线或短横线（1-32 位）', 'BAD_EMPLOYEE_NO');
  }
  const length = nameLength(name);
  if (length < 2 || length > 20) {
    throw httpError(400, '姓名长度需为 2-20 个字符', 'BAD_NAME');
  }
  if (!/^[\p{L}\p{M}·.\s-]+$/u.test(name)) {
    throw httpError(400, '姓名包含不支持的字符', 'BAD_NAME');
  }

  const noKey = no.toUpperCase();
  let employee = employeeByNo.get(noKey);
  if (employee) {
    if (employee.name.toLocaleLowerCase('zh-CN') !== name.toLocaleLowerCase('zh-CN')) {
      throw httpError(
        409,
        `工号 ${no} 已登记为「${employee.name}」，请核对工号与姓名`,
        'NAME_MISMATCH',
      );
    }
    employee.lastLoginAt = new Date().toISOString();
  } else {
    employee = {
      id: crypto.randomUUID(),
      no,
      noKey,
      name,
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
    };
    store.data.employees.push(employee);
    employeeById.set(employee.id, employee);
    employeeByNo.set(employee.noKey, employee);
  }

  await store.flush();
  sendJson(res, 200, { ok: true, ...sessionPayload(employee) });
}

async function handleMe(req, res) {
  const employee = requireEmployee(req);
  sendJson(res, 200, { ok: true, ...sessionPayload(employee) });
}

async function handleGames(req, res) {
  sendJson(res, 200, {
    ok: true,
    games: ACTIVE_GAMES.map(publicGame),
    dailyLimit: DAILY_LIMIT,
  });
}

async function handleLeaderboard(req, res, url) {
  const scope = url.searchParams.get('scope') === 'all' ? 'all' : 'today';
  const game = url.searchParams.get('game') || 'jump';
  if (!GAME_DEFS[game] || !GAME_DEFS[game].active) {
    throw httpError(400, '游戏不存在', 'BAD_GAME');
  }
  sendJson(res, 200, { ok: true, scope, game, rows: buildLeaderboard(scope, game, 20) });
}

async function handleStartRun(req, res) {
  const employee = requireEmployee(req);
  const body = await readJson(req);
  const game = String(body.game || '');
  const def = GAME_DEFS[game];
  if (!def || !def.active) throw httpError(400, '请选择有效的游戏', 'BAD_GAME');

  const result = await withLock(async () => {
    const now = Date.now();
    let changed = false;

    // Abandoned tabs must not count forever as "playing".
    for (const run of store.data.runs) {
      if (
        run.employeeId === employee.id &&
        run.status === 'playing' &&
        now - Date.parse(run.startedAt) > (run.durationSeconds || 300) * 1000 + 5 * 60 * 1000
      ) {
        run.status = 'abandoned';
        run.abandonedAt = new Date(now).toISOString();
        changed = true;
      }
    }

    const usage = todayUsage(employee, game);
    if (usage.remaining <= 0) {
      if (changed) await store.flush();
      throw httpError(
        429,
        `今天的「${def.name}」${DAILY_LIMIT} 次挑战已经用完了，明天再来！`,
        'NO_ATTEMPTS',
      );
    }

    const run = {
      id: crypto.randomUUID(),
      employeeId: employee.id,
      employeeNo: employee.no,
      name: employee.name,
      game,
      date: dateKey(),
      durationSeconds: def.durationSeconds,
      status: 'playing',
      startedAt: new Date(now).toISOString(),
      submittedAt: null,
      score: 0,
      detail: null,
    };
    store.data.runs.push(run);
    await store.flush();

    return {
      run: {
        id: run.id,
        game,
        startedAt: run.startedAt,
        durationMs: def.durationSeconds * 1000,
        endsAt: new Date(now + def.durationSeconds * 1000).toISOString(),
      },
      game: gameState(employee, game),
      attemptNumber: usage.used + 1,
    };
  });

  sendJson(res, 201, { ok: true, ...result });
}

function isPowerOfTwo(value) {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

function validateSubmission(game, body) {
  const score = toInt(body.score);
  const detail =
    body.detail && typeof body.detail === 'object'
      ? body.detail
      : game === 'matrix'
        ? body
        : {};
  const def = GAME_DEFS[game] || GAME_DEFS.matrix;

  if (!Number.isFinite(score) || score < 0 || score > def.maxScore) {
    throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
  }

  if (game === 'jump') {
    const jumps = toInt(detail.jumps);
    const perfects = toInt(detail.perfects);
    if (
      !Number.isFinite(jumps) ||
      !Number.isFinite(perfects) ||
      jumps < 0 ||
      perfects < 0 ||
      perfects > jumps ||
      jumps > def.durationSeconds * 2 + 5
    ) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    if (score !== jumps + perfects * 2) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    return { score, detail: { jumps, perfects } };
  }

  if (game === 'flappy') {
    const pipes = toInt(detail.pipes);
    const flaps = toInt(detail.flaps);
    if (
      !Number.isFinite(pipes) ||
      !Number.isFinite(flaps) ||
      pipes < 0 ||
      pipes > def.durationSeconds * 2 + 5 ||
      flaps < 0 ||
      flaps > def.durationSeconds * 10 + 20 ||
      score !== pipes * 10
    ) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    return { score, detail: { pipes, flaps } };
  }

  if (game === 'g2048') {
    const maxTile = toInt(detail.maxTile);
    const moves = toInt(detail.moves);
    const merges = toInt(detail.merges);
    if (
      !Number.isFinite(maxTile) ||
      maxTile < 2 ||
      maxTile > 131072 ||
      !isPowerOfTwo(maxTile) ||
      !Number.isFinite(moves) ||
      moves < 0 ||
      moves > 100000 ||
      !Number.isFinite(merges) ||
      merges < 0 ||
      merges > 100000
    ) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    if (score > 0 && score % 4 !== 0) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    return { score, detail: { maxTile, moves, merges } };
  }

  if (game === 'snake') {
    const food = toInt(detail.food);
    const length = toInt(detail.length);
    if (
      !Number.isFinite(food) ||
      !Number.isFinite(length) ||
      food < 0 ||
      food > def.durationSeconds * 10 + 10 ||
      length !== food + 3 ||
      score !== food * 10
    ) {
      throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
    }
    return { score, detail: { food, length } };
  }

  // Legacy v1 runs: keep the old matrix validation so an unfinished old round
  // can still be submitted after an upgrade.
  const hits = toInt(detail.hits);
  const goldHits = toInt(detail.goldHits);
  const bombs = toInt(detail.bombs);
  const maxCombo = toInt(detail.maxCombo);
  if (
    ![hits, goldHits, bombs, maxCombo].every(Number.isFinite) ||
    hits < 0 ||
    goldHits < 0 ||
    bombs < 0 ||
    maxCombo < 0 ||
    goldHits > hits ||
    maxCombo > hits ||
    hits > def.durationSeconds * 8 + 10 ||
    bombs > def.durationSeconds * 4 + 10
  ) {
    throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
  }
  const rawPoints = (hits - goldHits) * 10 + goldHits * 30;
  if (score > rawPoints * 5) throw httpError(400, '成绩数据不合法', 'BAD_SCORE');
  return { score, detail: { hits, goldHits, bombs, maxCombo } };
}

async function handleSubmitRun(req, res) {
  const employee = requireEmployee(req);
  const body = await readJson(req);
  const runId = String(body.runId || '');
  if (!runId) throw httpError(400, '缺少成绩编号', 'BAD_RUN');

  const result = await withLock(async () => {
    const run = store.data.runs.find((item) => item.id === runId);
    if (!run || run.employeeId !== employee.id) {
      throw httpError(404, '找不到这一局游戏', 'RUN_NOT_FOUND');
    }
    if (run.status === 'finished') {
      return buildRunResult(run, true);
    }
    if (run.status !== 'playing') {
      throw httpError(409, '这一局已经结束', 'RUN_CLOSED');
    }

    const stats = validateSubmission(run.game, body);
    const elapsed = Date.now() - Date.parse(run.startedAt);
    if (elapsed < 800) {
      throw httpError(400, '成绩提交过快，未通过校验', 'TOO_FAST');
    }
    const durationMs = (run.durationSeconds || 60) * 1000;
    if (elapsed > durationMs + 180 * 1000) {
      run.status = 'abandoned';
      run.abandonedAt = new Date().toISOString();
      await store.flush();
      throw httpError(409, '本局已超时，成绩未能记录', 'RUN_EXPIRED');
    }

    run.status = 'finished';
    run.score = stats.score;
    run.detail = stats.detail;
    run.submittedAt = new Date().toISOString();
    run.elapsedMs = elapsed;
    await store.flush();
    return buildRunResult(run, false);
  });

  sendJson(res, 200, { ok: true, ...result });
}

async function handleHistory(req, res) {
  const employee = requireEmployee(req);
  sendJson(res, 200, {
    ok: true,
    history: publicHistory(employee.id, 20),
    games: publicGames(employee),
    personalBest: Object.fromEntries(
      ACTIVE_GAMES.map((game) => [game.key, personalBest(employee.id, game.key)]),
    ),
  });
}

async function handleAdminLogin(req, res) {
  if (rateLimited(`admin-login:${requestIp(req)}`, 20, 15 * 60 * 1000)) {
    throw httpError(429, '尝试次数过多，请稍后再试', 'RATE_LIMITED');
  }
  const body = await readJson(req);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!passwordMatches(password, adminPassword)) {
    throw httpError(401, '管理员密码不正确', 'BAD_PASSWORD');
  }
  const token = signToken({ sub: 'admin', role: 'admin' }, store.data.secret, ADMIN_TOKEN_TTL);
  sendJson(res, 200, {
    ok: true,
    token,
    expiresAt: new Date(Date.now() + ADMIN_TOKEN_TTL * 1000).toISOString(),
  });
}

async function handleAdminOverview(req, res, url) {
  requireAdmin(req);
  const dateParam = url.searchParams.get('date') || dateKey();
  const allDates = dateParam === 'all';
  const date = allDates ? '' : dateParam;
  if (!allDates && !isDateKey(date)) throw httpError(400, '日期格式不正确', 'BAD_DATE');
  const game = parseGameParam(url.searchParams.get('game'));

  const dayRuns = store.data.runs
    .filter((run) => (allDates ? true : run.date === date))
    .filter((run) => !game || run.game === game);
  const finished = dayRuns.filter((run) => run.status === 'finished');
  const totalScore = finished.reduce((sum, run) => sum + run.score, 0);
  const high = finished.reduce((best, run) => (run.score > best.score ? run : best), {
    score: 0,
    name: '',
    game: '',
  });

  sendJson(res, 200, {
    ok: true,
    date,
    allDates,
    game,
    stats: {
      participants: new Set(dayRuns.map((run) => run.employeeId)).size,
      completedPlayers: new Set(finished.map((run) => run.employeeId)).size,
      attempts: dayRuns.length,
      finished: finished.length,
      avgScore: finished.length ? Math.round(totalScore / finished.length) : 0,
      highScore: high.score,
      highScorer: high.name || '—',
      highGame: high.game ? gameName(high.game) : '—',
      totalEmployees: store.data.employees.length,
      totalRecords: store.data.runs.filter(
        (run) => run.status === 'finished' && (!game || run.game === game),
      ).length,
    },
    config: {
      dailyLimit: DAILY_LIMIT,
      timezone: TIMEZONE,
    },
  });
}

async function handleAdminRecords(req, res, url) {
  requireAdmin(req);
  const dateParam = url.searchParams.get('date') || '';
  const date = dateParam && dateParam !== 'all' ? dateParam : '';
  if (date && !isDateKey(date)) throw httpError(400, '日期格式不正确', 'BAD_DATE');
  const game = parseGameParam(url.searchParams.get('game'));
  const query = String(url.searchParams.get('q') || '').slice(0, 50);
  const pageParam = Number(url.searchParams.get('page'));
  const page = Number.isFinite(pageParam) ? Math.max(1, Math.trunc(pageParam)) : 1;
  const sizeParam = Number(url.searchParams.get('pageSize'));
  const pageSize = Number.isFinite(sizeParam)
    ? Math.min(200, Math.max(10, Math.trunc(sizeParam)))
    : 50;

  const rows = filterRuns({ date, query, game });
  const rankMap = buildRankMap();
  const attemptMap = buildAttemptMap();
  const total = rows.length;
  const start = (page - 1) * pageSize;

  sendJson(res, 200, {
    ok: true,
    total,
    page,
    pageSize,
    rows: rows.slice(start, start + pageSize).map((run) => decorateRun(run, rankMap, attemptMap)),
  });
}

async function handleAdminExport(req, res, url) {
  requireAdmin(req);
  const dateParam = url.searchParams.get('date') || '';
  const date = dateParam && dateParam !== 'all' ? dateParam : '';
  if (date && !isDateKey(date)) throw httpError(400, '日期格式不正确', 'BAD_DATE');
  const game = parseGameParam(url.searchParams.get('game'));
  const query = String(url.searchParams.get('q') || '').slice(0, 50);

  const rows = filterRuns({ date, query, game });
  const rankMap = buildRankMap();
  const attemptMap = buildAttemptMap();

  const header = [
    '工号',
    '姓名',
    '游戏',
    '日期',
    '当日第几次',
    '当日排名',
    '得分',
    '详情',
    '开始时间',
    '提交时间',
  ];
  const lines = [csvLine(header)];
  for (const run of rows) {
    const decorated = decorateRun(run, rankMap, attemptMap);
    lines.push(
      csvLine([
        decorated.employeeNo,
        decorated.name,
        decorated.gameName,
        decorated.date,
        decorated.attemptNo ?? '',
        decorated.rank ?? '',
        decorated.score,
        decorated.detailText,
        formatDateTime(decorated.startedAt),
        formatDateTime(decorated.submittedAt),
      ]),
    );
  }

  const suffix = [date || 'all', game || 'all-games'].join('-');
  const filename = `scores-${suffix}.csv`;
  const body = `\uFEFF${lines.join('\r\n')}\r\n`;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

async function handleAdminRename(req, res) {
  requireAdmin(req);
  const body = await readJson(req);
  const no = normalizeEmployeeNo(body.employeeNo);
  const name = normalizeName(body.name);
  if (nameLength(name) < 2 || nameLength(name) > 20) {
    throw httpError(400, '姓名长度需为 2-20 个字符', 'BAD_NAME');
  }
  if (!/^[\p{L}\p{M}·.\s-]+$/u.test(name)) {
    throw httpError(400, '姓名包含不支持的字符', 'BAD_NAME');
  }
  const employee = employeeByNo.get(no.toUpperCase());
  if (!employee) throw httpError(404, '找不到该工号', 'EMPLOYEE_NOT_FOUND');

  employee.name = name;
  for (const run of store.data.runs) {
    if (run.employeeId === employee.id) run.name = name;
  }
  await store.flush();
  sendJson(res, 200, { ok: true, player: employeeProfile(employee) });
}

/* Serialize quota-sensitive mutations (start / submit) to close race windows. */
let mutationLock = Promise.resolve();
function withLock(fn) {
  const result = mutationLock.then(fn, fn);
  mutationLock = result.catch(() => {});
  return result;
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method || 'GET';

  if (pathname === '/api/health' && method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      uptime: Math.round(process.uptime()),
      version: '2.1.0',
    });
  }
  if (pathname === '/api/games' && method === 'GET') return handleGames(req, res);
  if (pathname === '/api/login' && method === 'POST') return handleLogin(req, res);
  if (pathname === '/api/me' && method === 'GET') return handleMe(req, res);
  if (pathname === '/api/leaderboard' && method === 'GET') return handleLeaderboard(req, res, url);
  if (pathname === '/api/runs/start' && method === 'POST') return handleStartRun(req, res);
  if (pathname === '/api/runs/submit' && method === 'POST') return handleSubmitRun(req, res);
  if (pathname === '/api/runs/me' && method === 'GET') return handleHistory(req, res);

  if (pathname === '/api/admin/login' && method === 'POST') return handleAdminLogin(req, res);
  if (pathname === '/api/admin/overview' && method === 'GET') {
    return handleAdminOverview(req, res, url);
  }
  if (pathname === '/api/admin/records' && method === 'GET') {
    return handleAdminRecords(req, res, url);
  }
  if (pathname === '/api/admin/export.csv' && method === 'GET') {
    return handleAdminExport(req, res, url);
  }
  if (pathname === '/api/admin/employees/rename' && method === 'POST') {
    return handleAdminRename(req, res);
  }

  throw httpError(404, '接口不存在', 'NOT_FOUND');
}

/* -------------------------------------------------------------------------- */
/* Static files                                                               */
/* -------------------------------------------------------------------------- */

async function serveStatic(req, res, url) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    throw httpError(405, '请求方法不支持', 'METHOD_NOT_ALLOWED');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    throw httpError(400, '路径不正确', 'BAD_PATH');
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  if (pathname === '/admin' || pathname === '/admin/') pathname = '/admin.html';

  const filePath = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    throw httpError(403, '禁止访问', 'FORBIDDEN');
  }
  if (path.basename(filePath).startsWith('.')) throw httpError(404, '页面不存在', 'NOT_FOUND');

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    throw httpError(404, '页面不存在', 'NOT_FOUND');
  }
  if (!stat.isFile()) throw httpError(404, '页面不存在', 'NOT_FOUND');

  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`);

  if (req.headers['if-none-match'] === res.getHeader('ETag')) {
    res.statusCode = 304;
    res.removeHeader('Content-Length');
    return res.end();
  }
  if (method === 'HEAD') return res.end();

  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('end', resolve);
    stream.pipe(res);
  });
}

function handleError(res, error, context = '') {
  const status = Number(error.status) || 500;
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (status >= 500) console.error(`[server] ${context}`, error);
  const message = status >= 500 ? '服务器开小差了，请稍后再试' : error.message || '请求失败';
  sendJson(res, status, { ok: false, code: error.code || 'INTERNAL_ERROR', message });
}

async function handleRequest(req, res) {
  setSecurityHeaders(res);
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  let url;
  try {
    url = new URL(req.url || '/', `http://${host}`);
  } catch {
    return handleError(res, httpError(400, '请求地址不正确', 'BAD_URL'));
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url);
    }
  } catch (error) {
    handleError(res, error, `${req.method} ${url.pathname}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

async function loadAdminPassword() {
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (fromEnv && fromEnv.trim()) {
    return { password: fromEnv.trim(), source: 'env', generated: false };
  }
  const file = path.join(DATA_DIR, 'admin-password.txt');
  try {
    const saved = (await fsp.readFile(file, 'utf8')).trim();
    if (saved) return { password: saved, source: file, generated: false };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const password = randomPassword(12);
  await fsp.writeFile(file, `${password}\n`, { mode: 0o600 });
  return { password, source: file, generated: true };
}

function localAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) addresses.push(entry.address);
    }
  }
  return addresses;
}

async function migrateData() {
  let changed = false;
  if (store.data.version !== 2) {
    store.data.version = 2;
    changed = true;
  }
  for (const run of store.data.runs) {
    if (!run.game) {
      run.game = 'matrix';
      changed = true;
    }
    if (!run.detail || typeof run.detail !== 'object') {
      run.detail =
        run.game === 'matrix'
          ? {
              hits: run.hits || 0,
              goldHits: run.goldHits || 0,
              bombs: run.bombs || 0,
              maxCombo: run.maxCombo || 0,
            }
          : {};
      changed = true;
    }
  }
  if (changed) await store.flush();
}

async function main() {
  store = await new Store(DATA_DIR).init();
  await migrateData();
  reindex();
  const admin = await loadAdminPassword();
  adminPassword = admin.password;

  server = http.createServer(handleRequest);
  server.requestTimeout = 30 * 1000;
  server.headersTimeout = 20 * 1000;

  server.on('error', (error) => {
    console.error('[server] 启动失败:', error.message);
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : PORT;
    console.log('');
    console.log('  ╔══════════════════════════════════════════════╗');
    console.log('  ║     Molex 年会初试 · 四款游戏挑战  ANNUAL GAMES    ║');
    console.log('  ╚══════════════════════════════════════════════╝');
    console.log(`  本机访问   http://127.0.0.1:${actualPort}`);
    for (const ip of localAddresses()) {
      console.log(`  局域网访问 http://${ip}:${actualPort}`);
    }
    console.log(`  管理后台   http://127.0.0.1:${actualPort}/admin`);
    console.log(`  数据目录   ${DATA_DIR}`);
    console.log(
      `  游戏配置   ${ACTIVE_GAMES.map((game) => `${game.name} ${game.durationSeconds}s`).join(' / ')}`,
    );
    console.log(`  每日次数   每个游戏 ${DAILY_LIMIT} 次 · 时区 ${TIMEZONE}`);
    if (admin.generated) {
      console.log('');
      console.log('  ┌─ 管理员密码（首次自动生成）──────────────────');
      console.log(`  │  ${admin.password}`);
      console.log(`  │  已保存到 ${admin.source}`);
      console.log('  └──────────────────────────────────────────────');
    } else if (admin.source === 'env') {
      console.log('  管理员密码 已通过 ADMIN_PASSWORD 环境变量设置');
    } else {
      console.log(`  管理员密码 已从 ${admin.source} 读取`);
    }
    console.log('');
    console.log(`[ready] http://${HOST}:${actualPort}`);
  });

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[server] 收到 ${signal}，正在关闭…`);
    const force = setTimeout(() => process.exit(0), 4000);
    force.unref();
    server.close(async () => {
      await store.flush();
      process.exit(0);
    });
  }
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[server] 启动失败:', error);
  process.exit(1);
});
