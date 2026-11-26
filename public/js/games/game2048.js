'use strict';

import { sound } from '../sound.js';

const SIZE = 4;
const VECTORS = {
  left: { dr: 0, dc: -1 },
  right: { dr: 0, dc: 1 },
  up: { dr: -1, dc: 0 },
  down: { dr: 1, dc: 0 },
};

function emptyGrid() {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
}

function inBounds(row, col) {
  return row >= 0 && row < SIZE && col >= 0 && col < SIZE;
}

function valueClass(value) {
  if (value <= 2048) return `v${value}`;
  return 'v-big';
}

export class Game2048 {
  constructor({ stage, durationMs, onScore, onTick, onEnd }) {
    this.stage = stage;
    this.durationMs = durationMs;
    this.onScore = onScore || (() => {});
    this.onTick = onTick || (() => {});
    this.onEnd = onEnd || (() => {});

    this.board = document.createElement('div');
    this.board.className = 'board2048';
    this.board.setAttribute('aria-label', '2048 游戏区域');
    this.grid = document.createElement('div');
    this.grid.className = 'grid2048';
    for (let i = 0; i < SIZE * SIZE; i += 1) {
      const cell = document.createElement('div');
      cell.className = 'cell2048';
      this.grid.append(cell);
    }
    this.layer = document.createElement('div');
    this.layer.className = 'tiles2048';
    this.board.append(this.grid, this.layer);
    stage.innerHTML = '';
    stage.append(this.board);

    this.tiles = [];
    this.nextId = 1;
    this.score = 0;
    this.moves = 0;
    this.merges = 0;
    this.maxTile = 2;
    this.running = false;
    this.ended = false;
    this.animating = false;
    this.pendingFinish = null;
    this.metrics = null;
    this.timer = null;
    this.endTimer = null;
    this.startedAt = 0;
    this.endsAt = 0;
    this.pointer = null;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onResize = this.resize.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    this.board.addEventListener('pointerdown', this.onPointerDown);
    this.board.addEventListener('pointerup', this.onPointerUp);
    this.board.addEventListener('pointercancel', () => {
      this.pointer = null;
    });

    this.resize();
  }

  resize() {
    const size = this.board.clientWidth || 480;
    const pad = Math.max(9, Math.round(size * 0.026));
    const gap = Math.max(8, Math.round(size * 0.026));
    const cell = (size - pad * 2 - gap * 3) / SIZE;
    this.metrics = { size, pad, gap, cell };
    this.board.style.padding = `${pad}px`;
    this.grid.style.gap = `${gap}px`;
    for (const tile of this.tiles) this.positionTile(tile, false);
  }

  positionTile(tile, animate = true) {
    if (!this.metrics) return;
    const { pad, gap, cell } = this.metrics;
    const x = pad + tile.col * (cell + gap);
    const y = pad + tile.row * (cell + gap);
    tile.el.style.width = `${cell}px`;
    tile.el.style.height = `${cell}px`;
    tile.el.style.fontSize = `${Math.max(18, cell * 0.36)}px`;
    if (!animate) tile.el.style.transition = 'none';
    tile.el.style.transform = `translate(${x}px, ${y}px)`;
    if (!animate) {
      void tile.el.offsetWidth;
      tile.el.style.transition = '';
    }
  }

  start() {
    if (this.running) return;
    this.resize();
    this.running = true;
    this.ended = false;
    this.animating = false;
    this.pendingFinish = null;
    this.score = 0;
    this.moves = 0;
    this.merges = 0;
    this.maxTile = 2;
    this.tiles = [];
    this.layer.innerHTML = '';
    this.startedAt = performance.now();
    this.endsAt = this.startedAt + this.durationMs;
    this.spawnTile();
    this.spawnTile();
    this.notify();
    this.onTick(this.durationMs, this.durationMs);
    this.timer = setInterval(() => {
      if (!this.running) return;
      const remaining = Math.max(0, this.endsAt - performance.now());
      this.onTick(remaining, this.durationMs);
      if (remaining <= 0) this.finish();
    }, 200);
  }

  spawnTile() {
    const occupied = new Set(this.tiles.map((tile) => `${tile.row}:${tile.col}`));
    const free = [];
    for (let row = 0; row < SIZE; row += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        if (!occupied.has(`${row}:${col}`)) free.push({ row, col });
      }
    }
    if (!free.length) return null;
    const spot = free[Math.floor(Math.random() * free.length)];
    const value = Math.random() < 0.9 ? 2 : 4;
    const tile = this.createTile(spot.row, spot.col, value, true);
    this.maxTile = Math.max(this.maxTile, value);
    return tile;
  }

  createTile(row, col, value, isNew = false) {
    const el = document.createElement('div');
    el.className = `tile2048 ${valueClass(value)}`;
    el.textContent = String(value);
    if (isNew) el.classList.add('tile-new');
    this.layer.append(el);
    const tile = { id: this.nextId++, row, col, value, el };
    this.tiles.push(tile);
    this.positionTile(tile, false);
    if (isNew) setTimeout(() => el.classList.remove('tile-new'), 200);
    return tile;
  }

  updateTileVisual(tile) {
    tile.el.textContent = String(tile.value);
    tile.el.className = `tile2048 ${valueClass(tile.value)}`;
    tile.el.classList.add('tile-merged');
    setTimeout(() => tile.el.classList.remove('tile-merged'), 230);
  }

  notify() {
    this.onScore({
      score: this.score,
      primary: `最大 ${this.maxTile}`,
      secondary: `步数 ${this.moves}`,
    });
  }

  onPointerDown(event) {
    if (!this.running) return;
    event.preventDefault();
    this.pointer = { x: event.clientX, y: event.clientY };
  }

  onPointerUp(event) {
    if (!this.pointer || !this.running) {
      this.pointer = null;
      return;
    }
    const dx = event.clientX - this.pointer.x;
    const dy = event.clientY - this.pointer.y;
    this.pointer = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    if (Math.abs(dx) > Math.abs(dy)) this.move(dx > 0 ? 'right' : 'left');
    else this.move(dy > 0 ? 'down' : 'up');
  }

  onKeyDown(event) {
    if (!this.running) return;
    const tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const map = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
      a: 'left',
      d: 'right',
      w: 'up',
      s: 'down',
    };
    const direction = map[event.key] || map[event.key.toLowerCase()];
    if (!direction) return;
    event.preventDefault();
    this.move(direction);
  }

  move(direction) {
    if (!this.running || this.animating) return;
    const { dr, dc } = VECTORS[direction];
    const grid = emptyGrid();
    for (const tile of this.tiles) grid[tile.row][tile.col] = tile;

    const targetGrid = emptyGrid();
    const rowOrder = dr > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3];
    const colOrder = dc > 0 ? [3, 2, 1, 0] : [0, 1, 2, 3];
    let moved = false;

    for (const row of rowOrder) {
      for (const col of colOrder) {
        const tile = grid[row][col];
        if (!tile) continue;
        let nextRow = row;
        let nextCol = col;
        while (
          inBounds(nextRow + dr, nextCol + dc) &&
          !targetGrid[nextRow + dr][nextCol + dc]
        ) {
          nextRow += dr;
          nextCol += dc;
        }

        const mergeRow = nextRow + dr;
        const mergeCol = nextCol + dc;
        const neighbor = inBounds(mergeRow, mergeCol)
          ? targetGrid[mergeRow][mergeCol]
          : null;

        if (neighbor && neighbor.value === tile.value && !neighbor.mergedThisMove) {
          tile.target = { row: mergeRow, col: mergeCol };
          tile.removing = true;
          neighbor.target = { row: mergeRow, col: mergeCol };
          neighbor.mergedThisMove = true;
          neighbor.mergeWith = tile;
          moved = true;
        } else {
          targetGrid[nextRow][nextCol] = tile;
          tile.target = { row: nextRow, col: nextCol };
          if (nextRow !== row || nextCol !== col) moved = true;
        }
      }
    }

    if (!moved) {
      sound.tone({ freq: 180, duration: 0.05, type: 'sine', volume: 0.015 });
      return;
    }

    this.moves += 1;
    this.animating = true;
    let mergeSound = 0;
    for (const tile of this.tiles) {
      if (tile.target) {
        tile.el.style.zIndex = tile.removing ? '1' : '2';
        tile.el.style.transform = this.transformFor(tile.target);
      }
      if (tile.mergeWith) mergeSound = Math.max(mergeSound, tile.value * 2);
    }

    setTimeout(() => this.commitMove(), 115);
    if (mergeSound) sound.merge(mergeSound);
  }

  transformFor(position) {
    const { pad, gap, cell } = this.metrics;
    return `translate(${pad + position.col * (cell + gap)}px, ${pad + position.row * (cell + gap)}px)`;
  }

  commitMove() {
    let gained = 0;
    for (const tile of [...this.tiles]) {
      if (tile.removing) {
        tile.el.remove();
        this.tiles.splice(this.tiles.indexOf(tile), 1);
        continue;
      }
      if (!tile.target) continue;
      tile.row = tile.target.row;
      tile.col = tile.target.col;
      this.positionTile(tile, false);
      if (tile.mergeWith) {
        tile.value *= 2;
        gained += tile.value;
        this.maxTile = Math.max(this.maxTile, tile.value);
        this.updateTileVisual(tile);
        tile.mergeWith = null;
        this.merges += 1;
      }
    }

    for (const tile of this.tiles) {
      tile.mergedThisMove = false;
      tile.target = null;
      tile.el.style.zIndex = '';
      tile.el.style.transition = '';
    }

    this.score += gained;
    this.animating = false;
    this.spawnTile();
    this.notify();

    if (!this.canMove()) {
      this.finish(true);
      return;
    }
    if (this.pendingFinish) {
      const pending = this.pendingFinish;
      this.pendingFinish = null;
      this.finish(pending.boardFull);
    }
  }

  canMove() {
    const grid = emptyGrid();
    for (const tile of this.tiles) grid[tile.row][tile.col] = tile;
    for (let row = 0; row < SIZE; row += 1) {
      for (let col = 0; col < SIZE; col += 1) {
        if (!grid[row][col]) return true;
        const right = col + 1 < SIZE ? grid[row][col + 1] : null;
        const down = row + 1 < SIZE ? grid[row + 1][col] : null;
        if (right && right.value === grid[row][col].value) return true;
        if (down && down.value === grid[row][col].value) return true;
      }
    }
    return false;
  }

  finish(boardFull = false) {
    if (!this.running) return;
    if (this.animating) {
      this.pendingFinish = { boardFull };
      return;
    }
    this.running = false;
    clearInterval(this.timer);
    this.timer = null;
    this.onTick(0, this.durationMs);
    this.ended = true;
    this.endTimer = setTimeout(() => {
      this.onEnd({
        score: this.score,
        detail: { maxTile: this.maxTile, moves: this.moves, merges: this.merges },
      });
    }, boardFull ? 320 : 80);
  }

  destroy() {
    this.running = false;
    clearInterval(this.timer);
    clearTimeout(this.endTimer);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.board.removeEventListener('pointerdown', this.onPointerDown);
    this.board.removeEventListener('pointerup', this.onPointerUp);
    this.stage.innerHTML = '';
  }
}
