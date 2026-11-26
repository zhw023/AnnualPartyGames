'use strict';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    let stored = false;
    try {
      stored = localStorage.getItem('em.muted') === '1';
    } catch {
      stored = false;
    }
    this.muted = stored;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return;
        this.ctx = new Ctor();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    try {
      localStorage.setItem('em.muted', this.muted ? '1' : '0');
    } catch {
      /* storage can be disabled */
    }
    if (!this.muted) this.unlock();
  }

  tone({ freq, endFreq, duration = 0.1, type = 'sine', volume = 0.035, delay = 0 }) {
    if (this.muted || !this.ctx) return;
    try {
      const start = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), start + duration);
      }
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    } catch {
      /* audio is a nice-to-have */
    }
  }

  hit(combo = 0) {
    const freq = clamp(480 + combo * 18, 480, 980);
    this.tone({ freq, endFreq: freq * 1.35, duration: 0.08, type: 'triangle', volume: 0.03 });
  }

  gold() {
    this.tone({ freq: 760, endFreq: 1180, duration: 0.12, type: 'triangle', volume: 0.04 });
    this.tone({ freq: 1180, endFreq: 1560, duration: 0.12, type: 'sine', volume: 0.03, delay: 0.07 });
  }

  bomb() {
    this.tone({ freq: 190, endFreq: 55, duration: 0.28, type: 'sawtooth', volume: 0.05 });
  }

  jump() {
    this.tone({ freq: 280, endFreq: 620, duration: 0.16, type: 'triangle', volume: 0.045 });
  }

  land(perfect = false) {
    if (perfect) {
      this.tone({ freq: 620, endFreq: 990, duration: 0.12, type: 'triangle', volume: 0.04 });
      this.tone({ freq: 990, endFreq: 1320, duration: 0.14, type: 'sine', volume: 0.03, delay: 0.06 });
    } else {
      this.tone({ freq: 440, endFreq: 560, duration: 0.09, type: 'triangle', volume: 0.03 });
    }
  }

  eat() {
    this.tone({ freq: 660, endFreq: 990, duration: 0.09, type: 'square', volume: 0.025 });
  }

  merge(value = 2) {
    const freq = clamp(360 + Math.log2(value) * 55, 360, 1200);
    this.tone({ freq, endFreq: freq * 1.2, duration: 0.07, type: 'triangle', volume: 0.03 });
  }

  start() {
    this.tone({ freq: 330, endFreq: 660, duration: 0.18, type: 'sine', volume: 0.04 });
    this.tone({ freq: 660, endFreq: 990, duration: 0.2, type: 'sine', volume: 0.035, delay: 0.12 });
  }

  end() {
    this.tone({ freq: 660, endFreq: 440, duration: 0.18, type: 'triangle', volume: 0.04 });
    this.tone({ freq: 440, endFreq: 330, duration: 0.3, type: 'triangle', volume: 0.035, delay: 0.16 });
  }
}

export const sound = new SoundEngine();
