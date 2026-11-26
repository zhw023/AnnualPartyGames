'use strict';

import { sound } from '../sound.js';

const W = 900;
const H = 520;
const GROUND = 56;
const GRAVITY = 1380;
const FLAP_VY = -430;
const PIPE_SPEED = 190;
const PIPE_WIDTH = 84;
const PIPE_GAP = 174;
const PIPE_INTERVAL = 1.42;
const BIRD_X = 235;
const BIRD_R = 18;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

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

function circleRect(cx, cy, r, x, y, w, h) {
  const nx = clamp(cx, x, x + w);
  const ny = clamp(cy, y, y + h);
  const dx = cx - nx;
  const dy = cy - ny;
  return dx * dx + dy * dy < r * r;
}

export class FlappyGame {
  constructor({ stage, durationMs, onScore, onTick, onEnd }) {
    this.stage = stage;
    this.durationMs = durationMs;
    this.onScore = onScore || (() => {});
    this.onTick = onTick || (() => {});
    this.onEnd = onEnd || (() => {});

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas flappy-canvas';
    this.canvas.setAttribute('aria-label', '鲤跃龙门游戏区域');
    stage.innerHTML = '';
    stage.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.running = false;
    this.ended = false;
    this.ready = true;
    this.dead = false;
    this.raf = null;
    this.startedAt = 0;
    this.endsAt = 0;
    this.last = 0;
    this.pipeClock = 0;
    this.spawnCooldown = 0;
    this.birdY = H / 2;
    this.birdVy = 0;
    this.birdAngle = 0;
    this.pipes = [];
    this.pipesPassed = 0;
    this.flaps = 0;
    this.score = 0;
    this.deathAt = 0;
    this.deathTimer = null;
    this.lanterns = Array.from({ length: 10 }, (_, i) => ({
      x: 40 + i * 92,
      y: 66 + (i % 3) * 26,
      scale: 0.45 + (i % 4) * 0.08,
      speed: 0.3 + (i % 5) * 0.12,
    }));

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onPointerDown = this.onPointerDown.bind(this);
    this.onResize = this.resize.bind(this);
    window.addEventListener('keydown', this.onKeyDown);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('resize', this.onResize);
    this.resize();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.aspectRatio = `${W} / ${H}`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  reset() {
    this.ready = true;
    this.dead = false;
    this.pipeClock = 0;
    this.spawnCooldown = 0.55;
    this.birdY = H / 2;
    this.birdVy = 0;
    this.birdAngle = 0;
    this.pipes = [];
    this.pipesPassed = 0;
    this.flaps = 0;
    this.score = 0;
    this.deathAt = 0;
    this.notify();
  }

  start() {
    if (this.running) return;
    this.reset();
    this.running = true;
    this.startedAt = performance.now();
    this.endsAt = this.startedAt + this.durationMs;
    this.last = this.startedAt;
    this.onTick(this.durationMs, this.durationMs);
    this.raf = requestAnimationFrame(this.loop);
  }

  loop = (now) => {
    if (!this.running) return;
    const dt = Math.min(0.032, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.update(dt, now);
    this.draw(now);
    const remaining = Math.max(0, this.endsAt - now);
    this.onTick(remaining, this.durationMs);
    if (remaining <= 0) {
      this.end();
      return;
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  update(dt, now) {
    if (this.ready) return;

    this.birdVy = Math.min(720, this.birdVy + GRAVITY * dt);
    this.birdY += this.birdVy * dt;
    this.birdAngle = clamp(this.birdVy / 720, -0.5, 1.1);

    if (this.birdY + BIRD_R > H - GROUND || this.birdY - BIRD_R < 0) {
      this.die(now);
      return;
    }

    this.spawnCooldown -= dt;
    if (this.spawnCooldown <= 0) {
      this.spawnPipe();
      this.spawnCooldown += PIPE_INTERVAL;
    }

    for (const pipe of this.pipes) pipe.x -= PIPE_SPEED * dt;

    for (const pipe of this.pipes) {
      if (
        circleRect(this.birdX(), this.birdY, BIRD_R, pipe.x, 0, PIPE_WIDTH, pipe.gapY) ||
        circleRect(
          this.birdX(),
          this.birdY,
          BIRD_R,
          pipe.x,
          pipe.gapY + PIPE_GAP,
          PIPE_WIDTH,
          H - GROUND - pipe.gapY - PIPE_GAP,
        )
      ) {
        this.die(now);
        return;
      }

      if (!pipe.passed && pipe.x + PIPE_WIDTH < this.birdX() - BIRD_R) {
        pipe.passed = true;
        this.pipesPassed += 1;
        this.score = this.pipesPassed * 10;
        sound.eat();
        this.notify();
      }
    }

    this.pipes = this.pipes.filter((pipe) => pipe.x + PIPE_WIDTH > -40);
  }

  birdX() {
    return BIRD_X;
  }

  spawnPipe() {
    const minGapY = 95;
    const maxGapY = H - GROUND - PIPE_GAP - 70;
    const gapY = minGapY + Math.random() * (maxGapY - minGapY);
    this.pipes.push({ x: W + 40, gapY, passed: false });
  }

  flap() {
    if (!this.running) return;
    if (this.ready) {
      this.ready = false;
      this.birdVy = FLAP_VY;
      this.flaps = 1;
      this.spawnCooldown = 0.7;
      sound.jump();
      this.notify();
      return;
    }
    this.birdVy = FLAP_VY;
    this.flaps += 1;
    sound.jump();
    this.notify();
  }

  onPointerDown(event) {
    event.preventDefault();
    this.flap();
  }

  onKeyDown(event) {
    if (event.code !== 'Space' && event.key !== ' ') return;
    const tag = event.target && event.target.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.repeat) return;
    event.preventDefault();
    this.flap();
  }

  notify() {
    this.onScore({
      score: this.score,
      primary: `穿柱 ${this.pipesPassed}`,
      secondary: `点击 ${this.flaps}`,
    });
  }

  die(now) {
    if (!this.running) return;
    this.running = false;
    this.dead = true;
    this.deathAt = now;
    sound.bomb();
    this.draw(now);
    this.deathTimer = setTimeout(() => this.end(), 520);
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    this.running = false;
    clearTimeout(this.deathTimer);
    cancelAnimationFrame(this.raf);
    this.onTick(0, this.durationMs);
    this.onEnd({
      score: this.score,
      detail: { pipes: this.pipesPassed, flaps: this.flaps },
    });
  }

  draw(now) {
    const ctx = this.ctx;
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b0711');
    bg.addColorStop(0.55, '#4b0d1b');
    bg.addColorStop(1, '#1c040b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const moon = ctx.createRadialGradient(750, 100, 4, 750, 100, 90);
    moon.addColorStop(0, 'rgba(255, 218, 130, 0.65)');
    moon.addColorStop(0.5, 'rgba(255, 190, 90, 0.18)');
    moon.addColorStop(1, 'rgba(255, 190, 90, 0)');
    ctx.fillStyle = moon;
    ctx.fillRect(640, 0, 240, 220);
    ctx.fillStyle = '#ffdf9d';
    ctx.beginPath();
    ctx.arc(750, 100, 32, 0, Math.PI * 2);
    ctx.fill();

    // Distant lanterns and golden clouds.
    for (const lantern of this.lanterns) {
      const bob = Math.sin(now / 1000 + lantern.x) * 3;
      const x = lantern.x;
      const y = lantern.y + bob;
      const s = lantern.scale;
      ctx.fillStyle = 'rgba(255, 79, 98, 0.35)';
      ctx.beginPath();
      ctx.ellipse(x, y, 9 * s, 12 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 211, 105, 0.45)';
      ctx.fillRect(x - 6 * s, y - 15 * s, 12 * s, 2 * s);
      ctx.fillRect(x - 6 * s, y + 13 * s, 12 * s, 2 * s);
    }

    ctx.strokeStyle = 'rgba(255, 209, 102, 0.13)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      const y = 160 + i * 55;
      ctx.moveTo(0, y);
      for (let x = 0; x <= W; x += 30) {
        ctx.lineTo(x, y + Math.sin((x + now * 0.02) / 90 + i) * 5);
      }
      ctx.stroke();
    }

    for (const pipe of this.pipes) this.drawPipe(pipe);

    // Ground
    const groundGrad = ctx.createLinearGradient(0, H - GROUND, 0, H);
    groundGrad.addColorStop(0, '#8e2438');
    groundGrad.addColorStop(0.2, '#651426');
    groundGrad.addColorStop(1, '#26050d');
    ctx.fillStyle = groundGrad;
    ctx.fillRect(0, H - GROUND, W, GROUND);
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(0, H - GROUND, W, 3);
    for (let x = 0; x < W; x += 36) {
      ctx.fillStyle = 'rgba(255, 209, 102, 0.18)';
      ctx.beginPath();
      ctx.arc(x + ((now * 0.02) % 36), H - GROUND + 18, 8, Math.PI, 0);
      ctx.fill();
    }

    this.drawBird(now);

    if (this.ready) {
      ctx.fillStyle = 'rgba(20, 2, 7, 0.45)';
      ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffe6b0';
      ctx.font = '800 38px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillText('点击起飞', W / 2, H / 2 - 10);
      ctx.fillStyle = 'rgba(255, 226, 170, 0.8)';
      ctx.font = '15px "Microsoft YaHei", sans-serif';
      ctx.fillText('穿过龙门柱 +10 分 · 点击屏幕 / 空格', W / 2, H / 2 + 28);
    }

    if (this.deathAt && now - this.deathAt < 600) {
      ctx.fillStyle = `rgba(255, 60, 60, ${0.3 * (1 - (now - this.deathAt) / 600)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  drawPipe(pipe) {
    const ctx = this.ctx;
    const body = ctx.createLinearGradient(pipe.x, 0, pipe.x + PIPE_WIDTH, 0);
    body.addColorStop(0, '#7d1728');
    body.addColorStop(0.45, '#d8384a');
    body.addColorStop(0.75, '#a51f33');
    body.addColorStop(1, '#5a0c1b');
    ctx.fillStyle = body;
    ctx.fillRect(pipe.x, 0, PIPE_WIDTH, pipe.gapY);
    ctx.fillRect(pipe.x, pipe.gapY + PIPE_GAP, PIPE_WIDTH, H - GROUND - pipe.gapY - PIPE_GAP);

    ctx.fillStyle = '#ffd166';
    ctx.fillRect(pipe.x - 5, pipe.gapY - 16, PIPE_WIDTH + 10, 16);
    ctx.fillRect(pipe.x - 5, pipe.gapY + PIPE_GAP, PIPE_WIDTH + 10, 16);
    ctx.fillStyle = 'rgba(255, 240, 190, 0.55)';
    ctx.fillRect(pipe.x - 5, pipe.gapY - 16, PIPE_WIDTH + 10, 3);
    ctx.fillRect(pipe.x - 5, pipe.gapY + PIPE_GAP, PIPE_WIDTH + 10, 3);

    ctx.fillStyle = 'rgba(255, 220, 150, 0.12)';
    for (let y = 28; y < H - GROUND; y += 44) {
      ctx.fillRect(pipe.x + 12, y, PIPE_WIDTH - 24, 2);
    }
  }

  drawBird(now) {
    const ctx = this.ctx;
    const x = this.birdX();
    const y = this.birdY;
    const angle = this.birdAngle;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 38);
    glow.addColorStop(0, 'rgba(255, 209, 102, 0.32)');
    glow.addColorStop(1, 'rgba(255, 209, 102, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-45, -45, 90, 90);

    // Tail
    ctx.fillStyle = '#e23a4f';
    ctx.beginPath();
    ctx.moveTo(-24, 0);
    ctx.lineTo(-42, -13);
    ctx.lineTo(-40, 14);
    ctx.closePath();
    ctx.fill();

    // Body
    const body = ctx.createLinearGradient(-20, -20, 20, 20);
    body.addColorStop(0, '#fff1c2');
    body.addColorStop(0.45, '#ffd166');
    body.addColorStop(1, '#ef8f2f');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.ellipse(0, 0, 24, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 247, 220, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Fin
    ctx.fillStyle = 'rgba(226, 58, 79, 0.75)';
    ctx.beginPath();
    ctx.ellipse(-2, -13, 9, 5, -0.6, 0, Math.PI * 2);
    ctx.fill();

    // Eye
    ctx.fillStyle = '#2b0711';
    ctx.beginPath();
    ctx.arc(11, -5, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(12, -6, 1.2, 0, Math.PI * 2);
    ctx.fill();

    // Beak
    ctx.fillStyle = '#ff8b3d';
    ctx.beginPath();
    ctx.moveTo(21, 0);
    ctx.lineTo(33, 3);
    ctx.lineTo(21, 7);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  destroy() {
    this.running = false;
    this.ended = true;
    clearTimeout(this.deathTimer);
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.stage.innerHTML = '';
  }
}
