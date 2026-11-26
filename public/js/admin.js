'use strict';

const $ = (id) => document.getElementById(id);
const TOKEN_KEY = 'em.admin.token';
const numberFormat = new Intl.NumberFormat('zh-CN');

const state = {
  token: sessionStorage.getItem(TOKEN_KEY) || '',
  date: todayKey(),
  game: '',
  games: [],
  query: '',
  page: 1,
  pageSize: 50,
  total: 0,
  loading: false,
  pendingReload: false,
  toastTimer: null,
};

function todayKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function formatNumber(value) {
  return numberFormat.format(Number(value) || 0);
}

function formatTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return '—';
  }
}

function toast(message, type = '') {
  const node = $('toast');
  node.textContent = message;
  node.className = `toast show ${type}`.trim();
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    node.className = 'toast';
  }, 3200);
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
    throw Object.assign(new Error('网络连接失败，请检查服务器是否运行'), {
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

function showLogin(message = '', isError = false) {
  $('adminLoginView').classList.remove('hidden');
  $('adminDashView').classList.add('hidden');
  $('adminLogout').classList.add('hidden');
  const note = $('adminLoginNote');
  note.textContent =
    message || '首次启动时密码会自动生成，保存在服务器 data/admin-password.txt。';
  note.classList.toggle('error', isError);
}

function showDash() {
  $('adminLoginView').classList.add('hidden');
  $('adminDashView').classList.remove('hidden');
  $('adminLogout').classList.remove('hidden');
}

function authFailed(error) {
  if (error.status === 401) {
    state.token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    showLogin('登录已过期，请重新输入管理员密码。', true);
    return true;
  }
  return false;
}

function updateDateButtons() {
  $('todayBtn').classList.toggle('active', state.date === todayKey());
  $('allBtn').classList.toggle('active', state.date === '');
  $('filterDate').value = state.date;
}

function renderStats(data) {
  const stats = data.stats || {};
  $('statParticipants').textContent = formatNumber(stats.participants);
  $('statAttempts').textContent = formatNumber(stats.attempts);
  $('statAvg').textContent = formatNumber(stats.avgScore);
  $('statHigh').textContent = formatNumber(stats.highScore);

  $('statParticipantsNote').textContent = `累计登记 ${formatNumber(stats.totalEmployees)} 人`;
  $('statAttemptsNote').textContent = `已完成 ${formatNumber(stats.finished)} 局`;
  $('statAvgNote').textContent = `累计成绩 ${formatNumber(stats.totalRecords)} 条`;
  $('statHighNote').textContent =
    stats.highScore > 0
      ? `${stats.highScorer}${stats.highGame && stats.highGame !== '—' ? ` · ${stats.highGame}` : ''}`
      : '暂无成绩';

  const range = state.date || '全部日期';
  const gameName = state.game ? gameLabel(state.game) : '全部游戏';
  $('adminSubtitle').textContent = `${range} · ${gameName} · 每日挑战数据与成绩导出`;
}

function gameLabel(key) {
  return state.games.find((game) => game.key === key)?.name || key;
}

function renderRows(rows) {
  const body = $('recordsBody');
  body.innerHTML = '';
  $('recordsEmpty').classList.toggle('hidden', rows.length > 0);
  $('recordsBody').closest('.table-wrap').classList.toggle('hidden', rows.length === 0);
  if (!rows.length) {
    $('recordsEmpty').textContent = '没有符合条件的成绩记录';
    return;
  }

  for (const row of rows) {
    const tr = document.createElement('tr');

    const time = document.createElement('td');
    time.className = 'mono';
    time.textContent = formatTime(row.submittedAt);

    const game = document.createElement('td');
    game.className = 'game-cell';
    game.textContent = row.gameName;

    const no = document.createElement('td');
    no.className = 'mono';
    no.textContent = row.employeeNo;

    const name = document.createElement('td');
    name.className = 'name';
    name.textContent = row.name;

    const score = document.createElement('td');
    score.className = 'score';
    score.textContent = formatNumber(row.score);

    const detail = document.createElement('td');
    detail.className = 'detail-cell';
    detail.textContent = row.detailText || '—';

    const attempt = document.createElement('td');
    attempt.className = 'mono';
    attempt.textContent = row.attemptNo ? `第 ${row.attemptNo} 次` : '—';

    const rank = document.createElement('td');
    rank.className = `rank${row.rank > 3 || !row.rank ? ' muted-rank' : ''}`;
    rank.textContent = row.rank ? `#${row.rank}` : '—';

    tr.append(time, game, no, name, score, detail, attempt, rank);
    body.append(tr);
  }
}

function updatePager() {
  const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
  $('pageInfo').textContent = `第 ${state.page} / ${pages} 页 · 共 ${state.total} 条`;
  $('prevBtn').disabled = state.page <= 1;
  $('nextBtn').disabled = state.page >= pages;
  const gameName = state.game ? gameLabel(state.game) : '全部游戏';
  $('recordSummary').textContent = `${state.date || '全部日期'} · ${gameName} · ${state.total} 条`;
}

async function loadOverview() {
  const params = new URLSearchParams();
  params.set('date', state.date || 'all');
  if (state.game) params.set('game', state.game);
  const data = await api(`/api/admin/overview?${params.toString()}`);
  renderStats(data);
}

async function loadRecords() {
  const params = new URLSearchParams();
  if (state.date) params.set('date', state.date);
  if (state.game) params.set('game', state.game);
  params.set('page', String(state.page));
  params.set('pageSize', String(state.pageSize));
  if (state.query) params.set('q', state.query);

  const data = await api(`/api/admin/records?${params.toString()}`);
  state.total = data.total;
  state.page = data.page;
  renderRows(data.rows || []);
  updatePager();
}

async function loadAll() {
  if (state.loading) {
    state.pendingReload = true;
    return;
  }
  state.loading = true;
  state.pendingReload = false;
  $('refreshBtn').disabled = true;
  $('recordsBody').innerHTML = '';
  $('recordsBody').closest('.table-wrap').classList.add('hidden');
  $('recordsEmpty').textContent = '加载中…';
  $('recordsEmpty').classList.remove('hidden');
  try {
    await Promise.all([loadOverview(), loadRecords()]);
  } catch (error) {
    if (!authFailed(error)) {
      $('recordsEmpty').textContent = '加载失败，请稍后重试';
      toast(error.message, 'error');
    }
  } finally {
    state.loading = false;
    $('refreshBtn').disabled = false;
    if (state.pendingReload) {
      state.pendingReload = false;
      loadAll();
    }
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const password = $('adminPassword').value;
  if (!password) {
    showLogin('请输入管理员密码。', true);
    $('adminPassword').focus();
    return;
  }

  const button = $('adminLoginBtn');
  const label = button.querySelector('span');
  button.disabled = true;
  button.classList.add('is-loading');
  label.textContent = '验证中';

  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      auth: false,
      body: { password },
    });
    state.token = data.token;
    sessionStorage.setItem(TOKEN_KEY, data.token);
    $('adminPassword').value = '';
    showDash();
    await loadAll();
    toast('已进入成绩控制台', 'success');
  } catch (error) {
    showLogin(error.message, true);
  } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
    label.textContent = '进入控制台';
  }
}

function handleLogout() {
  state.token = '';
  sessionStorage.removeItem(TOKEN_KEY);
  showLogin('已退出登录。');
}

async function exportCsv() {
  const button = $('exportBtn');
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = '正在导出…';

  try {
    const params = new URLSearchParams();
    if (state.date) params.set('date', state.date);
    if (state.game) params.set('game', state.game);
    if (state.query) params.set('q', state.query);

    const response = await fetch(`/api/admin/export.csv?${params.toString()}`, {
      headers: { Authorization: `Bearer ${state.token}` },
      credentials: 'same-origin',
    });

    if (!response.ok) {
      let message = `导出失败（${response.status}）`;
      try {
        const data = await response.json();
        message = data.message || message;
      } catch {
        /* ignore */
      }
      if (response.status === 401) {
        state.token = '';
        sessionStorage.removeItem(TOKEN_KEY);
        showLogin('登录已过期，请重新登录。', true);
      }
      throw new Error(message);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `scores-${state.date || 'all'}-${state.game || 'all-games'}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`已导出 ${state.total} 条记录`, 'success');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
    button.innerHTML = original;
  }
}

async function handleRename(event) {
  event.preventDefault();
  const employeeNo = $('renameNo').value.trim();
  const name = $('renameName').value.trim();
  if (!employeeNo || !name) {
    toast('请填写工号和新姓名', 'error');
    return;
  }

  const button = $('renameBtn');
  button.disabled = true;
  try {
    const data = await api('/api/admin/employees/rename', {
      method: 'POST',
      body: { employeeNo, name },
    });
    toast(`已将 ${data.player.no} 的姓名修正为「${data.player.name}」`, 'success');
    $('renameName').value = '';
    await loadAll();
  } catch (error) {
    if (!authFailed(error)) toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function resetToPageOne() {
  state.page = 1;
}

function bindEvents() {
  $('adminForm').addEventListener('submit', handleLogin);
  $('adminLogout').addEventListener('click', handleLogout);
  $('refreshBtn').addEventListener('click', loadAll);
  $('exportBtn').addEventListener('click', exportCsv);
  $('renameForm').addEventListener('submit', handleRename);

  $('todayBtn').addEventListener('click', () => {
    state.date = todayKey();
    resetToPageOne();
    updateDateButtons();
    loadAll();
  });

  $('allBtn').addEventListener('click', () => {
    state.date = '';
    resetToPageOne();
    updateDateButtons();
    loadAll();
  });

  $('filterDate').addEventListener('change', (event) => {
    state.date = event.target.value || '';
    resetToPageOne();
    updateDateButtons();
    loadAll();
  });

  $('gameFilter').addEventListener('change', (event) => {
    state.game = event.target.value || '';
    resetToPageOne();
    loadAll();
  });

  const applySearch = () => {
    state.query = $('searchInput').value.trim();
    resetToPageOne();
    loadAll();
  };
  $('searchBtn').addEventListener('click', applySearch);
  $('searchInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applySearch();
    }
  });

  $('prevBtn').addEventListener('click', () => {
    if (state.page <= 1) return;
    state.page -= 1;
    loadAll();
  });

  $('nextBtn').addEventListener('click', () => {
    const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
    if (state.page >= pages) return;
    state.page += 1;
    loadAll();
  });
}

async function loadGameOptions() {
  try {
    const data = await api('/api/games', { auth: false });
    state.games = data.games || [];
    const select = $('gameFilter');
    select.innerHTML = '<option value="">全部游戏</option>';
    for (const game of state.games) {
      const option = document.createElement('option');
      option.value = game.key;
      option.textContent = game.name;
      select.append(option);
    }
    select.value = state.game;
  } catch {
    /* 保留“全部游戏”选项即可 */
  }
}

async function init() {
  bindEvents();
  updateDateButtons();
  await loadGameOptions();

  if (state.token) {
    showDash();
    await loadAll();
    return;
  }
  showLogin();
}

init();
