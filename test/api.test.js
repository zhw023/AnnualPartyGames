'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const JUMP_SECONDS = 2;
const FLAPPY_SECONDS = 2;
let child;
let base;
let dataDir;
let stdout = '';
let stderr = '';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function call(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  return { status: response.status, data, response };
}

async function login(employeeNo, name) {
  return call('/api/login', { method: 'POST', body: { employeeNo, name } });
}

async function startRun(token, game) {
  return call('/api/runs/start', { method: 'POST', body: { game }, token });
}

async function submitRun(token, runId, score, detail) {
  return call('/api/runs/submit', {
    method: 'POST',
    token,
    body: { runId, score, detail },
  });
}

before(async () => {
  dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'staff-arcade-test-'));
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: '0',
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      ADMIN_PASSWORD: 'test-admin-password',
      DAILY_LIMIT: '3',
      JUMP_DURATION_SECONDS: String(JUMP_SECONDS),
      FLAPPY_DURATION_SECONDS: String(FLAPPY_SECONDS),
      GAME_TIMEZONE: 'Asia/Shanghai',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`server start timeout\n${stdout}\n${stderr}`));
    }, 15000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const match = stdout.match(/\[ready\] http:\/\/[^:]+:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited with ${code}\n${stdout}\n${stderr}`));
    });
  });

  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([once(child, 'exit'), sleep(4000)]);
  }
  await fs.rm(dataDir, { recursive: true, force: true });
});

test('serves the Molex game hub, admin page and game metadata', async () => {
  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /Molex 年会初试/);
  assert.match(html, /data-game-card="jump"/);
  assert.match(html, /data-game-card="flappy"/);
  assert.match(html, /data-game-card="g2048"/);
  assert.match(html, /data-game-card="snake"/);

  const admin = await fetch(`${base}/admin`);
  assert.equal(admin.status, 200);
  assert.match(await admin.text(), /成绩控制台/);

  const health = await call('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.version, '2.1.0');

  const games = await call('/api/games');
  assert.equal(games.status, 200);
  assert.deepEqual(
    games.data.games.map((game) => game.key),
    ['jump', 'flappy', 'g2048', 'snake'],
  );
  assert.equal(games.data.dailyLimit, 3);

  const traversal = await fetch(`${base}/%2e%2e/server.js`);
  assert.ok([403, 404].includes(traversal.status), `unexpected ${traversal.status}`);
});

test('registers players and rejects invalid identities', async () => {
  const created = await login('T1001', '测试员工');
  assert.equal(created.status, 200);
  assert.equal(created.data.player.no, 'T1001');
  assert.equal(created.data.player.name, '测试员工');
  assert.equal(created.data.games.length, 4);
  assert.ok(created.data.games.every((game) => game.remaining === 3));
  assert.deepEqual(Object.keys(created.data.leaderboard).sort(), ['flappy', 'g2048', 'jump', 'snake']);
  assert.ok(created.data.token);

  const mismatch = await login('T1001', '别人');
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.data.code, 'NAME_MISMATCH');

  const badName = await login('T1002', '<script>');
  assert.equal(badName.status, 400);
  assert.equal(badName.data.code, 'BAD_NAME');

  const badNo = await login('bad id!', '正常姓名');
  assert.equal(badNo.status, 400);
  assert.equal(badNo.data.code, 'BAD_EMPLOYEE_NO');

  const badGame = await startRun(created.data.token, 'not-a-game');
  assert.equal(badGame.status, 400);
  assert.equal(badGame.data.code, 'BAD_GAME');
});

test('enforces three attempts per game while keeping the other game available', async () => {
  const account = await login('T2002', '李小明');
  assert.equal(account.status, 200);
  const token = account.data.token;

  for (let index = 1; index <= 3; index += 1) {
    const started = await startRun(token, 'jump');
    assert.equal(started.status, 201, JSON.stringify(started.data));
    assert.equal(started.data.game.remaining, 3 - index);

    await sleep(900);
    const submitted = await submitRun(token, started.data.run.id, index, {
      jumps: index,
      perfects: 0,
    });
    assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
    assert.equal(submitted.data.score, index);
    assert.equal(submitted.data.game, 'jump');
    assert.equal(submitted.data.gameName, '跳一跳');
    assert.equal(submitted.data.remaining, 3 - index);
  }

  const blocked = await startRun(token, 'jump');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.code, 'NO_ATTEMPTS');

  const flappy = await startRun(token, 'flappy');
  assert.equal(flappy.status, 201);
  await sleep(900);
  const flappySubmit = await submitRun(token, flappy.data.run.id, 20, { pipes: 2, flaps: 7 });
  assert.equal(flappySubmit.status, 200);
  assert.equal(flappySubmit.data.remaining, 2);
  assert.equal(flappySubmit.data.gameName, '鲤跃龙门');

  const me = await call('/api/me', { token });
  const jump = me.data.games.find((game) => game.key === 'jump');
  const flappyGame = me.data.games.find((game) => game.key === 'flappy');
  assert.equal(jump.remaining, 0);
  assert.equal(jump.best, 3);
  assert.equal(flappyGame.remaining, 2);
  assert.equal(flappyGame.best, 20);
  assert.equal(me.data.history.length, 4);
});

test('serializes concurrent starts per game', async () => {
  const account = await login('T3003', '并发测试');
  const token = account.data.token;

  const results = await Promise.all(Array.from({ length: 6 }, () => startRun(token, 'flappy')));
  assert.equal(results.filter((result) => result.status === 201).length, 3);
  assert.equal(results.filter((result) => result.data.code === 'NO_ATTEMPTS').length, 3);

  const me = await call('/api/me', { token });
  assert.equal(me.data.games.find((game) => game.key === 'flappy').remaining, 0);
  assert.equal(me.data.games.find((game) => game.key === 'jump').remaining, 3);
});

test('validates game-specific score details', async () => {
  const account = await login('T4004', '校验测试');
  const token = account.data.token;

  const jump = await startRun(token, 'jump');
  assert.equal(jump.status, 201);
  const fakeJump = await submitRun(token, jump.data.run.id, 99, { jumps: 2, perfects: 0 });
  assert.equal(fakeJump.status, 400);
  assert.equal(fakeJump.data.code, 'BAD_SCORE');

  await sleep(900);
  const realJump = await submitRun(token, jump.data.run.id, 2, { jumps: 2, perfects: 0 });
  assert.equal(realJump.status, 200);

  const duplicate = await submitRun(token, jump.data.run.id, 2, { jumps: 2, perfects: 0 });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.duplicate, true);

  const flappy = await startRun(token, 'flappy');
  assert.equal(flappy.status, 201);
  const fakeFlappy = await submitRun(token, flappy.data.run.id, 30, { pipes: 2, flaps: 7 });
  assert.equal(fakeFlappy.status, 400);
  assert.equal(fakeFlappy.data.code, 'BAD_SCORE');

  const fakeFlaps = await submitRun(token, flappy.data.run.id, 20, { pipes: 2, flaps: -1 });
  assert.equal(fakeFlaps.status, 400);

  const unauth = await call('/api/runs/start', { method: 'POST', body: { game: 'jump' } });
  assert.equal(unauth.status, 401);
});

test('admin can filter by game, rename players and export a BOM CSV', async () => {
  const admin = await call('/api/admin/login', {
    method: 'POST',
    body: { password: 'test-admin-password' },
  });
  assert.equal(admin.status, 200);
  const token = admin.data.token;

  const bad = await call('/api/admin/login', {
    method: 'POST',
    body: { password: 'wrong-password' },
  });
  assert.equal(bad.status, 401);

  const overview = await call('/api/admin/overview?date=all&game=jump', { token });
  assert.equal(overview.status, 200);
  assert.equal(overview.data.game, 'jump');
  assert.equal(overview.data.stats.totalRecords, 4);

  const records = await call('/api/admin/records?date=all&game=jump&page=1&pageSize=50', {
    token,
  });
  assert.equal(records.status, 200);
  assert.equal(records.data.total, 4);
  assert.ok(records.data.rows.every((row) => row.game === 'jump'));
  assert.ok(records.data.rows.every((row) => row.gameName === '跳一跳'));
  assert.ok(records.data.rows.some((row) => row.detailText.includes('跳跃')));

  const csvResponse = await fetch(`${base}/api/admin/export.csv?date=all&game=jump`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(csvResponse.status, 200);
  assert.match(csvResponse.headers.get('content-type'), /text\/csv/);
  const buffer = Buffer.from(await csvResponse.arrayBuffer());
  assert.deepEqual([...buffer.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const text = buffer.toString('utf8');
  assert.match(text, /工号,姓名,游戏,日期,当日第几次,当日排名,得分,详情/);
  assert.match(text, /跳一跳/);
  assert.match(text, /跳跃 1 · 完美 0/);

  const flappyCsv = await fetch(`${base}/api/admin/export.csv?date=all&game=flappy`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const flappyText = Buffer.from(await flappyCsv.arrayBuffer()).toString('utf8');
  assert.match(flappyText, /鲤跃龙门/);
  assert.match(flappyText, /穿柱 2 · 点击 7/);

  const unauthorized = await fetch(`${base}/api/admin/export.csv`);
  assert.equal(unauthorized.status, 401);

  const renamed = await call('/api/admin/employees/rename', {
    method: 'POST',
    token,
    body: { employeeNo: 'T2002', name: '李晓明' },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.player.name, '李晓明');

  const afterRename = await call('/api/admin/records?q=T2002&page=1&pageSize=50', { token });
  assert.equal(afterRename.data.rows.length, 4);
  assert.ok(afterRename.data.rows.every((row) => row.name === '李晓明'));
});
