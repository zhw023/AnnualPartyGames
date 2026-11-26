'use strict';

import { sound } from '../sound.js';

const W = 900;
const H = 520;
const GRAVITY = 1600;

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

export class JumpGame {
  constructor({ stage, durationMs, onScore, onTick, onEnd }) {
    this.stage = stage;
    this.durationMs = durationMs;
    this.onScore = onScore || (() => {});
    this.onTick = onTick || (() => {});
    this.onEnd = onEnd || (() => {});

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas jump-canvas';
    this.canvas.setAttribute('aria-label', '跳一跳游戏区域');
    stage.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');

    this.running = false;
    this.ended = false;
    this.state = 'idle';
    this.raf = null;
    this.startedAt = 0;
    this.endsAt = 0;
    this.last = 0;
    this.chargeStart = 0;
    this.power = 0;
    this.camera = 0;
    this.score = 0;
    this.jumps = 0;
    this.perfects = 0;
    this.current = 0;
    this.platforms = [];
    this.char = { x: 0, y: 0, vx: 0, vy: 0 };
    this.flash = null;
    this.stars = Array.from({ length: 70 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H * 0.75,
      size: Math.random() * 1.8 + 0.5,
      depth: Math.random() * 0.6 + 0.2,
    }));

    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onBlur = this.onBlur.bind(this);
    this.onResize = this.resize.bind(this);

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    this.resize();
    this.resetWorld();
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.aspectRatio = `${W} / ${H}`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  resetWorld() {
    this.platforms = [{ x: 105, w: 150, top: 410, index: 0 }];
    this.current = 0;
    this.char = { x: 180, y: 410, vx: 0, vy: 0 };
    this.camera = 0;
    this.score = 0;
    this.jumps = 0;
    this.perfects = 0;
    this.power = 0;
    this.state = 'idle';
    this.flash = null;
    while (this.platforms.length < 5) this.spawnNext();
    this.notify();
  }

  spawnNext() {
    const prev = this.platforms[this.platforms.length - 1];
    const gap = 58 + Math.random() * 78;
    const width = 68 + Math.random() * 50;
    const top = clamp(prev.top + (Math.random() * 80 - 45), 285, 430);
    this.platforms.push({
      x: prev.x + prev.w + gap,
      w: width,
      top,
      index: this.platforms.length,
    });
  }

  start() {
    if (this.running) return;
    this.ended = false;
    this.running = true;
    this.startedAt = performance.now();
    this.endsAt = this.startedAt + this.durationMs;
    this.last = this.startedAt;
    this.resetWorld();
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
    if (this.state === 'charging') {
      const raw = (now - this.chargeStart) / 1000;
      this.power = clamp(raw / JumpGame.MAX_CHARGE, 0, 1);
    }

    if (this.state === 'air') {
      const prevY = this.char.y;
      this.char.x += this.char.vx * dt;
      this.char.y += this.char.vy * dt;
      this.char.vy += GRAVITY * dt;

      for (const platform of this.platforms) {
        if (
          this.char.vy > 0 &&
          prevY <= platform.top &&
          this.char.y >= platform.top &&
          this.char.x > platform.x + 9 &&
          this.char.x < platform.x + platform.w - 9
        ) {
          this.land(platform, now);
          break;
        }
      }

      if (this.char.y > H + 120 && this.state === 'air') {
        this.state = 'falling';
        this.fallAt = now;
      }
    } else if (this.state === 'falling') {
      this.char.y += 650 * dt;
      if (now - this.fallAt > 650) this.end();
    }

    const target = Math.max(0, this.char.x - W * 0.32);
    this.camera += (target - this.camera) * Math.min(1, dt * 5);

    if (this.flash && now - this.flash.at > 900) this.flash = null;
  }

  beginCharge() {
    if (!this.running || this.state !== 'idle') return;
    this.state = 'charging';
    this.chargeStart = performance.now();
    this.power = 0;
  }

  // 蓄力时长上限（秒）：拉到这个时长即满力。
  static get MAX_CHARGE() {
    return 1.1;
  }

  // 起跳初速度随蓄力（0~1）线性增长：轻点只小跳，满蓄力才远跳。
  launchVelocity(power) {
    const p = clamp(power, 0, 1);
    const vx = 70 + p * 360;
    const vy = -(300 + p * 360);
    return { vx, vy };
  }

  release() {
    if (!this.running || this.state !== 'charging') return;
    const raw = (performance.now() - this.chargeStart) / 1000;
    // 极短点击也保留一个最小比例，避免“按一下没反应”，但只小跳。
    const power = clamp(raw / JumpGame.MAX_CHARGE, 0, 1);
    this.power = Math.max(0.06, power);
    const { vx, vy } = this.launchVelocity(this.power);
    this.state = 'air';
    this.char.vx = vx;
    this.char.vy = vy;
    sound.jump();
  }

  onPointerDown(event) {
    event.preventDefault();
    this.beginCharge();
  }

  onPointerUp(event) {
    if (event && event.type === 'pointercancel') {
      this.cancelCharge();
      return;
    }
    this.release();
  }

  onKeyDown(event) {
    if (event.code !== 'Space' && event.key !== ' ') return;
    const tag = event.target && event.target.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.repeat) return;
    event.preventDefault();
    this.beginCharge();
  }

  onKeyUp(event) {
    if (event.code !== 'Space' && event.key !== ' ') return;
    event.preventDefault();
    this.release();
  }

  onBlur() {
    this.cancelCharge();
  }

  cancelCharge() {
    if (this.state === 'charging') {
      this.state = 'idle';
      this.power = 0;
    }
  }

  land(platform, now) {
    this.char.y = platform.top;
    this.char.vx = 0;
    this.char.vy = 0;
    this.state = 'idle';
    this.power = 0;

    if (platform.index > this.current) {
      const center = platform.x + platform.w / 2;
      const perfect = Math.abs(this.char.x - center) < 15;
      this.jumps += 1;
      if (perfect) this.perfects += 1;
      this.score = this.jumps + this.perfects * 2;
      this.current = platform.index;
      this.flash = {
        at: now,
        x: this.char.x,
        y: platform.top - 62,
        text: perfect ? '完美 +3' : '+1',
        perfect,
      };
      sound.land(perfect);
      this.notify();
      while (this.platforms.length < this.current + 5) this.spawnNext();
    }
  }

  notify() {
    this.onScore({
      score: this.score,
      primary: `跳跃 ${this.jumps}`,
      secondary: `完美 ${this.perfects}`,
    });
  }

  end() {
    if (!this.running) return;
    this.running = false;
    this.ended = true;
    cancelAnimationFrame(this.raf);
    this.onTick(0, this.durationMs);
    this.onEnd({ score: this.score, detail: { jumps: this.jumps, perfects: this.perfects } });
  }

  draw(now) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);

    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b0711');
    bg.addColorStop(0.55, '#4b0d1b');
    bg.addColorStop(1, '#160309');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    for (const star of this.stars) {
      const x = (star.x - this.camera * star.depth * 0.12 + W) % W;
      ctx.globalAlpha = 0.25 + star.depth * 0.55;
      ctx.fillStyle = '#ffe3a0';
      ctx.fillRect(x, star.y, star.size, star.size);
    }
    ctx.globalAlpha = 1;

    const horizon = ctx.createLinearGradient(0, 320, 0, H);
    horizon.addColorStop(0, 'rgba(150, 38, 48, 0.2)');
    horizon.addColorStop(1, 'rgba(20, 3, 8, 0)');
    ctx.fillStyle = horizon;
    ctx.fillRect(0, 300, W, H - 300);

    ctx.save();
    ctx.translate(-this.camera, 0);

    for (const platform of this.platforms) {
      if (platform.x + platform.w - this.camera < -40 || platform.x - this.camera > W + 40) continue;
      const color = platform.index % 2 === 0 ? '#ffd166' : '#ff6b7d';
      const body = ctx.createLinearGradient(0, platform.top, 0, H + 50);
      body.addColorStop(0, 'rgba(92, 18, 32, 0.95)');
      body.addColorStop(1, 'rgba(24, 4, 9, 0.98)');
      ctx.fillStyle = body;
      roundRect(ctx, platform.x, platform.top, platform.w, H - platform.top + 80, 14);
      ctx.fill();

      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 18;
      ctx.fillStyle = color;
      roundRect(ctx, platform.x + 8, platform.top - 5, platform.w - 16, 7, 4);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = 'rgba(255, 209, 102, 0.18)';
      ctx.lineWidth = 1;
      roundRect(ctx, platform.x + 0.5, platform.top + 0.5, platform.w - 1, H - platform.top + 79, 14);
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 220, 160, 0.28)';
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(platform.index + 1), platform.x + platform.w / 2, platform.top + 22);
    }

    if (this.state === 'charging') {
      this.drawTrajectory();
    }

    this.drawCharacter(now);

    if (this.flash) {
      const age = (now - this.flash.at) / 900;
      ctx.globalAlpha = Math.max(0, 1 - age);
      ctx.fillStyle = this.flash.perfect ? '#ffd166' : '#ffe8c4';
      ctx.font = '800 22px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(this.flash.text, this.flash.x, this.flash.y - age * 34);
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    if (this.jumps === 0 && this.state === 'idle') {
      ctx.fillStyle = 'rgba(255, 220, 160, 0.5)';
      ctx.font = '12px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('按住屏幕或空格蓄力，松手起跳', W / 2, H - 28);
    }
  }

  drawCharacter(now) {
    const ctx = this.ctx;
    const x = this.char.x;
    const feet = this.char.y;
    const squash = this.state === 'charging' ? this.power * 0.24 : 0;
    const w = 40 * (1 + squash * 0.45);
    const h = 44 * (1 - squash);
    const top = feet - h;

    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.ellipse(x, feet + 5, 25, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const glow = ctx.createRadialGradient(x, top + h / 2, 2, x, top + h / 2, 45);
    glow.addColorStop(0, 'rgba(255, 209, 102, 0.4)');
    glow.addColorStop(1, 'rgba(255, 209, 102, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - 50, top - 50, 100, 100);

    const body = ctx.createLinearGradient(x - w / 2, top, x + w / 2, feet);
    body.addColorStop(0, '#fff1c2');
    body.addColorStop(0.45, '#ffd166');
    body.addColorStop(1, '#ef8f2f');
    ctx.fillStyle = body;
    roundRect(ctx, x - w / 2, top, w, h, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 247, 220, 0.8)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, x - w / 2, top, w, h, 12);
    ctx.stroke();

    ctx.fillStyle = '#2b0711';
    const eyeY = top + h * 0.42;
    ctx.beginPath();
    ctx.arc(x - 8, eyeY, 3, 0, Math.PI * 2);
    ctx.arc(x + 8, eyeY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(x, eyeY + 6, 6, 0.18, Math.PI - 0.18);
    ctx.stroke();

    if (this.state === 'charging') {
      const meterW = 86;
      const meterX = x - meterW / 2;
      const meterY = top - 30;
      ctx.fillStyle = 'rgba(28, 4, 9, 0.85)';
      roundRect(ctx, meterX, meterY, meterW, 8, 4);
      ctx.fill();
      const fill = ctx.createLinearGradient(meterX, 0, meterX + meterW, 0);
      fill.addColorStop(0, '#ffe3a0');
      fill.addColorStop(0.65, '#ffd166');
      fill.addColorStop(1, '#ff4f6d');
      ctx.fillStyle = fill;
      roundRect(ctx, meterX, meterY, meterW * this.power, 8, 4);
      ctx.fill();
      ctx.fillStyle = '#ffe8c4';
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(this.power * 100)}%`, x, meterY - 7);
    }
  }

  drawTrajectory() {
    const { vx } = this.launchVelocity(this.power);
    let vy = this.launchVelocity(this.power).vy;
    let x = this.char.x;
    let y = this.char.y - 22;
    let prevY = y;
    const dt = 0.045;
    const ctx = this.ctx;
    let landing = null;

    ctx.save();
    for (let i = 0; i < 34; i += 1) {
      vy += GRAVITY * dt;
      x += vx * dt;
      y += vy * dt;

      if (vy > 0 && !landing) {
        for (const platform of this.platforms) {
          if (
            prevY <= platform.top &&
            y >= platform.top &&
            x > platform.x + 9 &&
            x < platform.x + platform.w - 9
          ) {
            landing = { x, y: platform.top };
            break;
          }
        }
      }

      if (y > H + 50) break;
      if (i % 2 === 0) {
        ctx.globalAlpha = Math.max(0.06, 0.38 - i * 0.009);
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      prevY = y;
      if (landing) break;
    }

    if (landing) {
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = '#ffc84a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(landing.x, landing.y - 3, 13, 5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#ffc84a';
      ctx.beginPath();
      ctx.ellipse(landing.x, landing.y - 3, 9, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    this.stage.innerHTML = '';
  }
}


