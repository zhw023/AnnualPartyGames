'use strict';

import { sound } from '../sound.js';

const W = 720;
const H = 720;
const COLS = 20;
const ROWS = 20;
const CELL = W / COLS;

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export class SnakeGame {
  constructor({ stage, durationMs, onScore, onTick, onEnd }) {
    this.stage = stage;
    this.durationMs = durationMs;
    this.onScore = onScore || (() => {});
    this.onTick = onTick || (() => {});
    this.onEnd = onEnd || (() => {});

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas snake-canvas';
    this.canvas.setAttribute('aria-label', '贪吃蛇游戏区域');
    stage.innerHTML = '';
    stage.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.running = false;
    this.finishing = false;
    this.raf = null;
    this.startedAt = 0;
    this.endsAt = 0;
    this.readyUntil = 0;
    this.last = 0;
    this.acc = 0;
    this.stepMs = 150;
    this.acc = 0;
    this.snake = [];
    this.dir = { x: 1, y: 0 };
    this.pendingDirs = [];
    this.food = null;
    this.eaten = 0;
    this.score = 0;
    this.finished = false;
    this.endTimer = null;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onResize = this.resize.bind(this);
    this.pointer = null;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', () => {
      this.pointer = null;
    });

    this.resize();
    this.reset();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.aspectRatio = '1 / 1';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  reset() {
    this.snake = [
      { x: 10, y: 10 },
      { x: 9, y: 10 },
      { x: 8, y: 10 },
    ];
    this.dir = { x: 1, y: 0 };
    this.pendingDirs = [];
    this.eaten = 0;
    this.score = 0;
    this.stepMs = 150;
    this.acc = 0;
    this.food = this.randomFood();
    this.finishing = false;
    this.finished = false;
    this.deathAt = 0;
    this.notify();
  }

  randomFood() {
    const occupied = new Set(this.snake.map((segment) => `${segment.x}:${segment.y}`));
    const free = [];
    for (let y = 0; y < ROWS; y += 1) {
      for (let x = 0; x < COLS; x += 1) {
        if (!occupied.has(`${x}:${y}`)) free.push({ x, y });
      }
    }
    if (!free.length) return null;
    return free[Math.floor(Math.random() * free.length)];
  }

  start() {
    if (this.running) return;
    this.reset();
    this.running = true;
    this.startedAt = performance.now();
    this.endsAt = this.startedAt + this.durationMs;
    this.readyUntil = this.startedAt + 900;
    this.last = this.startedAt;
    this.onTick(this.durationMs, this.durationMs);
    this.raf = requestAnimationFrame(this.loop);
  }

  loop = (now) => {
    if (!this.running) return;
    const dt = Math.min(0.08, Math.max(0, (now - this.last) / 1000));
    this.last = now;

    if (now >= this.readyUntil) {
      this.acc += dt;
      while (this.acc >= this.stepMs / 1000) {
        this.acc -= this.stepMs / 1000;
        this.step(now);
        if (!this.running) return;
      }
    }

    this.draw(now);
    const remaining = Math.max(0, this.endsAt - now);
    this.onTick(remaining, this.durationMs);
    if (remaining <= 0) {
      this.end();
      return;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  step(now) {
    if (this.pendingDirs.length) {
      const next = this.pendingDirs.shift();
      if (!(next.x === -this.dir.x && next.y === -this.dir.y)) this.dir = next;
    }

    const head = this.snake[0];
    const nextHead = { x: head.x + this.dir.x, y: head.y + this.dir.y };

    if (
      nextHead.x < 0 ||
      nextHead.x >= COLS ||
      nextHead.y < 0 ||
      nextHead.y >= ROWS ||
      this.snake.some((segment, index) => {
        if (index === this.snake.length - 1) return false;
        return segment.x === nextHead.x && segment.y === nextHead.y;
      })
    ) {
      this.die(now);
      return;
    }

    this.snake.unshift(nextHead);
    if (this.food && nextHead.x === this.food.x && nextHead.y === this.food.y) {
      this.eaten += 1;
      this.score += 10;
      this.stepMs = Math.max(82, this.stepMs - 4);
      sound.eat();
      this.food = this.randomFood();
      if (!this.food) {
        this.end();
        return;
      }
    } else {
      this.snake.pop();
    }
    this.notify();
  }

  notify() {
    this.onScore({
      score: this.score,
      primary: `长度 ${this.snake.length}`,
      secondary: `食物 ${this.eaten}`,
    });
  }

  queueDirection(x, y) {
    if (!this.running) return;
    const last = this.pendingDirs.length
      ? this.pendingDirs[this.pendingDirs.length - 1]
      : this.dir;
    if (x === -last.x && y === -last.y) return;
    if (x === last.x && y === last.y) return;
    if (this.pendingDirs.length < 2) this.pendingDirs.push({ x, y });
  }

  onKeyDown(event) {
    if (!this.running) return;
    const tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const map = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      a: [-1, 0],
      d: [1, 0],
      w: [0, -1],
      s: [0, 1],
    };
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const vector = map[key];
    if (!vector) return;
    event.preventDefault();
    this.queueDirection(vector[0], vector[1]);
  }

  onPointerDown(event) {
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
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
    if (Math.abs(dx) > Math.abs(dy)) this.queueDirection(dx > 0 ? 1 : -1, 0);
    else this.queueDirection(0, dy > 0 ? 1 : -1);
  }

  die(now) {
    if (!this.running) return;
    this.running = false;
    this.finishing = true;
    this.deathAt = now;
    this.draw(now);
    sound.bomb();
    this.endTimer = setTimeout(() => this.end(true), 420);
  }

  end(fromDeath = false) {
    if (this.finishing && !fromDeath) {
      // Timer expired while the death animation is playing.
      return;
    }
    if (this.finishing && fromDeath) {
      this.finishing = false;
    }
    if (!this.running && this.finished) return;
    if (!this.running && !fromDeath && !this.finishing) return;
    this.running = false;
    this.finished = true;
    clearTimeout(this.endTimer);
    cancelAnimationFrame(this.raf);
    this.onTick(0, this.durationMs);
    this.onEnd({
      score: this.score,
      detail: { food: this.eaten, length: this.snake.length },
    });
  }

  draw(now) {
    const ctx = this.ctx;
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#071327');
    bg.addColorStop(1, '#040a16');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(95, 160, 220, 0.07)';
    ctx.lineWidth = 1;
    for (let i = 1; i < COLS; i += 1) {
      ctx.beginPath();
      ctx.moveTo(i * CELL, 0);
      ctx.lineTo(i * CELL, H);
      ctx.stroke();
    }
    for (let i = 1; i < ROWS; i += 1) {
      ctx.beginPath();
      ctx.moveTo(0, i * CELL);
      ctx.lineTo(W, i * CELL);
      ctx.stroke();
    }

    if (this.food) {
      const pulse = 1 + Math.sin(now / 160) * 0.1;
      const cx = this.food.x * CELL + CELL / 2;
      const cy = this.food.y * CELL + CELL / 2;
      const glow = ctx.createRadialGradient(cx, cy, 1, cx, cy, CELL * 0.9);
      glow.addColorStop(0, 'rgba(255, 200, 74, 0.65)');
      glow.addColorStop(1, 'rgba(255, 200, 74, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(cx - CELL, cy - CELL, CELL * 2, CELL * 2);
      ctx.fillStyle = '#ffc84a';
      ctx.beginPath();
      ctx.arc(cx, cy, CELL * 0.26 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff1c2';
      ctx.beginPath();
      ctx.arc(cx - 3, cy - 3, CELL * 0.08, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let index = this.snake.length - 1; index >= 0; index -= 1) {
      const segment = this.snake[index];
      const inset = index === 0 ? 3 : 4;
      const x = segment.x * CELL + inset;
      const y = segment.y * CELL + inset;
      const size = CELL - inset * 2;
      const t = index / Math.max(1, this.snake.length - 1);
      const color = index === 0 ? '#b8fbff' : `rgba(${67 + t * 20}, ${231 - t * 90}, ${255 - t * 70}, 0.95)`;
      ctx.save();
      if (index === 0) {
        ctx.shadowColor = '#43e7ff';
        ctx.shadowBlur = 18;
      }
      ctx.fillStyle = color;
      roundRect(ctx, x, y, size, size, index === 0 ? 12 : 9);
      ctx.fill();
      ctx.restore();
    }

    if (this.snake.length) {
      const head = this.snake[0];
      const cx = head.x * CELL + CELL / 2;
      const cy = head.y * CELL + CELL / 2;
      const ex = this.dir.x * 5;
      const ey = this.dir.y * 5;
      ctx.fillStyle = '#03202c';
      ctx.beginPath();
      ctx.arc(cx - 6 + ex, cy - 5 + ey, 2.6, 0, Math.PI * 2);
      ctx.arc(cx + 6 + ex, cy - 5 + ey, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    if (now < this.readyUntil) {
      ctx.fillStyle = 'rgba(3, 8, 18, 0.48)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#dff8ff';
      ctx.font = '800 46px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('准备', W / 2, H / 2 - 6);
      ctx.fillStyle = 'rgba(160, 200, 235, 0.7)';
      ctx.font = '14px "Microsoft YaHei", sans-serif';
      ctx.fillText('方向键 / WASD / 滑动控制', W / 2, H / 2 + 34);
    }

    if (this.deathAt && now - this.deathAt < 500) {
      ctx.fillStyle = `rgba(255, 77, 109, ${0.35 * (1 - (now - this.deathAt) / 500)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  destroy() {
    this.running = false;
    clearTimeout(this.endTimer);
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.stage.innerHTML = '';
  }
}
