const WHITE = '#F4F2EC';
const INK = '#0A0B0C';
const TAU = Math.PI * 2;
const BEAT = 0.45;
const PICKUP = 2 * BEAT;
const CLOUD_RADIUS = 0.8;
const CLOUD_COUNT = 260;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const POINTS = Array.from({ length: CLOUD_COUNT }, (_, i) => {
  const r = CLOUD_RADIUS * Math.sqrt((i + 0.5) / CLOUD_COUNT);
  const depth = r / CLOUD_RADIUS;
  return { r, angle: i * GOLDEN_ANGLE, size: 0.024 - 0.012 * depth, alpha: 1 - 0.5 * depth, index: i };
});

const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOutCubic = (x) => 1 - Math.pow(1 - x, 3);
const easeInCubic = (x) => x * x * x;
const easeInOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOutBack = (x, s) => { const y = x - 1; return 1 + (s + 1) * y * y * y + s * y * y; };
const easeInBack = (x, s) => (s + 1) * x * x * x - s * x * x;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const spring = (t) => 1 - Math.exp(-5.2 * t) * Math.cos(9.5 * t);

const DURATION = { on: 1.6, hold: 2, ret: 1.4 };
const FOLLOW = { on: 'idle', hold: 'pairing', offing: 'off', ret: 'idle' };
const SEQUENCE = [
  { mode: 'off', duration: 0.9 },
  { mode: 'on' },
  { mode: 'idle', duration: 1.8 },
  { mode: 'hold' },
  { mode: 'pairing', duration: 16 * BEAT },
  { mode: 'paired', duration: 3.6 },
  { mode: 'ret' },
  { mode: 'idle', duration: 1.2 },
  { mode: 'offing' },
];
const GROUP = { off: 'off', offing: 'off', on: 'on', idle: 'on', ret: 'on', hold: 'pair', pairing: 'pair', paired: 'paired' };
const LABEL = {
  off: ['Aus', ''],
  on: ['Einschalten', '1,6 s'],
  idle: ['Bereit', 'Loop'],
  hold: ['Halten', '2,0 s'],
  pairing: ['Koppeln', 'Loop'],
  paired: ['Gekoppelt', '0,9 s'],
  ret: ['Bereit', '1,4 s'],
  offing: ['Ausschalten', '1,7 s'],
};
const SOUNDS = ['on', 'off', 'hold', 'ping1', 'ping2', 'trans', 'win', 'settle'];

class Painter {
  constructor(canvas, minRadius) {
    this.canvas = canvas;
    this.minRadius = minRadius;
  }

  begin(pixelRatio) {
    const size = Math.round(this.canvas.clientWidth * pixelRatio);
    if (!size) return false;
    if (this.canvas.width !== size) {
      this.canvas.width = size;
      this.canvas.height = size;
    }
    this.ctx = this.canvas.getContext('2d');
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, size, size);
    this.ctx.setTransform(1, 0, 0, 1, size / 2, size / 2);
    this.R = size / 2;
    this.min = this.minRadius * pixelRatio;
    return true;
  }

  end() {
    this.ctx.globalAlpha = 1;
  }

  dot(x, y, r, color, alpha) {
    if (alpha <= 0.004 || r <= 0) return;
    const { ctx, R } = this;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x * R, y * R, Math.max(r * R, this.min), 0, TAU);
    ctx.fill();
  }

  ring(r, width, color, alpha) {
    if (alpha <= 0.004 || r <= 0) return;
    const { ctx, R } = this;
    ctx.globalAlpha = Math.min(1, alpha);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(width * R, this.min);
    ctx.beginPath();
    ctx.arc(0, 0, r * R, 0, TAU);
    ctx.stroke();
  }

  arc(x, y, r, from, to, width, color) {
    if (r <= 0 || to <= from) return;
    const { ctx, R } = this;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(width * R, this.min);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x * R, y * R, r * R, from, to);
    ctx.stroke();
  }
}

class Sound {
  constructor() {
    this.buffers = {};
    this.voices = [];
    this.muted = false;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.output = this.ctx.createGain();
    this.output.gain.value = 0.9;
    this.output.connect(this.ctx.destination);
    for (const name of SOUNDS) {
      fetch(`audio/${name}.wav`)
        .then((response) => response.arrayBuffer())
        .then((data) => new Promise((resolve, reject) => this.ctx.decodeAudioData(data, resolve, reject)))
        .then((buffer) => { this.buffers[name] = buffer; })
        .catch(() => {});
    }
  }

  get live() {
    return Boolean(this.ctx && this.ctx.state === 'running' && !this.muted);
  }

  unlock() {
    if (!this.ctx || this.muted || this.ctx.state === 'running') return Promise.resolve();
    return this.ctx.resume();
  }

  latency() {
    const ctx = this.ctx;
    let latency = NaN;
    if (ctx.getOutputTimestamp) {
      const stamp = ctx.getOutputTimestamp();
      if (stamp && stamp.performanceTime > 0) {
        latency = ctx.currentTime - (stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000);
      }
    }
    if (!(latency >= 0 && latency < 0.5)) latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return Math.min(0.3, Math.max(0, latency));
  }

  timeAt(seconds) {
    return this.ctx.currentTime + (seconds - performance.now() / 1000) - this.latency();
  }

  play(name, at, offset = 0, gain = 1) {
    const buffer = this.buffers[name];
    if (!buffer) return false;
    const now = this.ctx.currentTime;
    let when = this.timeAt(at - offset);
    let position = 0;
    if (when < now) {
      position = now - when;
      when = now;
    }
    if (position > buffer.duration - 0.05) return true;
    const source = this.ctx.createBufferSource();
    const level = this.ctx.createGain();
    source.buffer = buffer;
    source.connect(level);
    level.connect(this.output);
    level.gain.value = gain;
    if (position > 0.02) {
      level.gain.setValueAtTime(0, when);
      level.gain.linearRampToValueAtTime(gain, when + 0.03);
    }
    source.start(when, position);
    const voice = { source, level };
    this.voices.push(voice);
    source.onended = () => {
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
    return true;
  }

  fadeAll() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const { source, level } of this.voices) {
      try {
        level.gain.cancelScheduledValues(now);
        level.gain.setValueAtTime(level.gain.value, now);
        level.gain.linearRampToValueAtTime(0, now + 0.12);
        source.stop(now + 0.15);
      } catch (error) {}
    }
    this.voices = [];
  }
}

class Display {
  constructor({ video }) {
    this.video = video;
    this.large = new Painter(document.getElementById('screen-large'), 0.7);
    this.small = new Painter(document.getElementById('screen-small'), 0.45);
    this.glow = document.getElementById('screen-glow');
    this.stage = document.getElementById('stage');
    this.title = document.getElementById('state-title');
    this.time = document.getElementById('state-time');
    this.soundButton = document.getElementById('sound');
    this.loopButton = document.getElementById('loop');
    this.actionButtons = [...document.querySelectorAll('[data-action]')];
    this.pressables = [...document.querySelectorAll('[data-press]')];
    this.sound = video ? { live: false, fadeAll() {} } : new Sound();
    this.looping = false;
    this.sequence = video ? SEQUENCE : [{ mode: 'off' }];
    this.index = 0;
    this.rotation = 0;
    this.scale = 1;
    this.fit();
    window.addEventListener('resize', () => this.fit());
    if (!video) this.bind();
  }

  fit() {
    const portrait = !this.video && window.innerWidth < window.innerHeight && window.innerWidth < 900;
    document.documentElement.classList.toggle('portrait', portrait);
    const [width, height] = portrait ? [720, 1210] : [1440, 900];
    const scale = Math.min(window.innerWidth / width, window.innerHeight / height);
    this.scale = scale;
    this.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }

  bind() {
    const run = (fn) => () => { this.sound.unlock().then(() => this.update()); fn(); };
    for (const button of this.actionButtons) button.addEventListener('click', run(() => this.go(button.dataset.action)));
    this.loopButton.addEventListener('click', run(() => this.toggleLoop()));
    this.soundButton.addEventListener('click', () => this.toggleSound());
    for (const power of document.querySelectorAll('[data-power]')) {
      power.addEventListener('pointerdown', run(() => this.press()));
      power.addEventListener('pointerup', () => this.release());
      power.addEventListener('pointerleave', () => this.release());
      power.addEventListener('pointercancel', () => this.release());
      power.addEventListener('contextmenu', (event) => event.preventDefault());
    }
  }

  now() {
    return performance.now() / 1000;
  }

  start() {
    this.enter(this.sequence[0], this.video ? 0 : this.now(), true);
    if (this.video) return;
    const frame = (ms) => {
      requestAnimationFrame(frame);
      this.tick(ms / 1000);
    };
    requestAnimationFrame(frame);
  }

  enter(step, now, natural) {
    const prev = this.state;
    const from = prev ? prev.mode : 'off';
    const prevDuration = prev ? (prev.duration != null ? prev.duration : DURATION[prev.mode]) : null;
    const chained = natural && prev && prevDuration != null && now - (prev.start + prevDuration) < 0.25;
    const state = {
      mode: step.mode,
      duration: step.duration,
      start: chained ? prev.start + prevDuration : now + (this.sound.live ? this.sound.latency() : 0),
      from,
      rotation: this.rotation,
      settleFrom: step.settleFrom != null ? step.settleFrom : null,
      pairElapsed: from === 'pairing' ? this.pairElapsed || 0 : 0,
      coreFrom: from === 'pairing' ? this.coreRadius || 0.12 : 0.12,
      nextBeat: chained && prev.pingScheduled ? 1 : 0,
      faceFrom: from === 'paired' ? this.faceRadius || 0.62 : 0.12,
      cloudScale: from === 'hold' ? this.holdScale || 1 : 1,
    };
    if (step.mode === 'offing') {
      const circle = from === 'pairing' || from === 'paired';
      state.kind = circle ? 'circle' : 'cloud';
      state.duration = circle ? 1.2 : 1.7;
    }
    this.state = state;
    if (!natural) this.sound.fadeAll();
    state.cued = chained && prev.cueScheduled ? true : this.cue(state);
    this.update();
  }

  cueFor(mode, kind) {
    switch (mode) {
      case 'on': return { name: 'on', offset: 0, gain: 1 };
      case 'ret': return { name: 'settle', offset: 0, gain: 1 };
      case 'hold': return { name: 'hold', offset: 0, gain: 1 };
      case 'paired': return { name: 'win', offset: 0, gain: 1 };
      case 'offing': return { name: 'off', offset: kind === 'circle' ? 0.5 : 0, gain: 1 };
      default: return null;
    }
  }

  cue(state) {
    const cue = this.cueFor(state.mode, state.kind);
    if (!cue) return true;
    if (!this.sound.live) return false;
    return this.sound.play(cue.name, state.start, cue.offset, cue.gain);
  }

  ping(beat, at) {
    this.sound.play(beat % 4 === 0 ? 'ping1' : 'ping2', at);
  }

  schedulePairing(state) {
    const ctx = this.sound.ctx;
    const end = state.duration != null ? state.duration - PICKUP : Infinity;
    while (state.nextBeat * BEAT < end - 1e-6) {
      const at = state.start + state.nextBeat * BEAT;
      const when = this.sound.timeAt(at);
      if (when > ctx.currentTime + 0.12) break;
      if (when >= ctx.currentTime - 0.02) this.ping(state.nextBeat, at);
      state.nextBeat++;
    }
    if (state.duration != null && !state.pickup && this.sound.timeAt(state.start + state.duration - PICKUP) < ctx.currentTime + 0.25) {
      state.pickup = true;
      this.sound.play('trans', state.start + state.duration - PICKUP);
    }
  }

  peek() {
    if (this.index + 1 < this.sequence.length) return this.sequence[this.index + 1];
    if (this.looping) return this.sequence[0];
    return FOLLOW[this.state.mode] ? { mode: FOLLOW[this.state.mode] } : null;
  }

  next(now) {
    const mode = this.state.mode;
    let step = null;
    if (this.index + 1 < this.sequence.length) step = this.sequence[++this.index];
    else if (this.looping) step = this.sequence[(this.index = 0)];
    else if (FOLLOW[mode]) {
      this.sequence = [{ mode: FOLLOW[mode] }];
      this.index = 0;
      step = this.sequence[0];
    }
    if (step) this.enter(step, now, true);
    else this.state.duration = null;
  }

  run(steps, now) {
    this.looping = false;
    this.sequence = steps;
    this.index = 0;
    this.enter(steps[0], now, false);
  }

  go(target) {
    const now = this.now();
    const mode = this.state.mode;
    const off = mode === 'off' || mode === 'offing';
    const circle = mode === 'pairing' || mode === 'paired' || mode === 'ret';
    if (target === 'on') return this.run(off ? [{ mode: 'on' }] : [{ mode: 'offing' }, { mode: 'off', duration: 0.35 }, { mode: 'on' }], now);
    if (target === 'off') return off ? undefined : this.run([{ mode: 'offing' }], now);
    if (target === 'paired' && mode === 'paired') return;
    if (target === 'pair' && (mode === 'pairing' || mode === 'hold')) return;
    if (target === 'paired' && mode === 'pairing') {
      const state = this.state;
      if (state.preScheduled || state.pickup) return;
      state.duration = Math.ceil((now - state.start + 0.15) / BEAT) * BEAT + PICKUP;
      this.looping = false;
      this.sequence = [{ mode: 'pairing' }, { mode: 'paired' }];
      this.index = 0;
      this.update();
      return;
    }
    const steps = off ? [{ mode: 'on' }, { mode: 'idle', duration: 0.5 }] : circle ? [{ mode: 'ret' }, { mode: 'idle', duration: 0.4 }] : [];
    steps.push({ mode: 'hold' });
    if (target === 'paired') steps.push({ mode: 'pairing', duration: 4 * BEAT }, { mode: 'paired' });
    this.run(steps, now);
  }

  toggleLoop() {
    if (this.looping) {
      this.looping = false;
      this.sequence = [this.sequence[this.index]];
      this.index = 0;
      const { mode, pickup } = this.state;
      if (mode === 'idle' || mode === 'paired' || mode === 'off' || (mode === 'pairing' && !pickup)) this.state.duration = null;
      this.update();
    } else {
      this.looping = true;
      this.sequence = SEQUENCE;
      this.index = 0;
      this.enter(SEQUENCE[0], this.now(), false);
    }
  }

  resync() {
    const state = this.state;
    if (!state) return;
    state.cued = false;
    state.preScheduled = false;
    state.cueScheduled = false;
  }

  toggleSound() {
    const sound = this.sound;
    if (!sound.muted && !sound.live) {
      sound.unlock().then(() => this.update());
      this.resync();
      return;
    }
    if (sound.muted) {
      sound.muted = false;
      sound.unlock().then(() => this.update());
      this.resync();
    } else {
      sound.fadeAll();
      sound.muted = true;
    }
    this.update();
  }

  press() {
    const now = this.now();
    this.pressedAt = now;
    this.setPressed(true);
    if (this.state.mode === 'idle') this.run([{ mode: 'hold' }], now);
  }

  release() {
    if (this.pressedAt == null) return;
    const now = this.now();
    const held = now - this.pressedAt;
    const mode = this.state.mode;
    this.pressedAt = null;
    this.setPressed(false);
    if (mode === 'hold') {
      if (held < 0.3) this.go('off');
      else this.run([{ mode: 'idle', settleFrom: this.holdScale }], now);
      return;
    }
    if (held < 0.6) this.go(mode === 'off' || mode === 'offing' ? 'on' : 'off');
  }

  setPressed(pressed) {
    for (const el of this.pressables) el.classList.toggle('is-pressed', pressed);
  }

  update() {
    if (this.video) return;
    const [title, time] = LABEL[this.state.mode];
    this.title.textContent = title;
    this.time.textContent = time;
    const group = GROUP[this.state.mode];
    for (const button of this.actionButtons) button.classList.toggle('is-active', button.dataset.action === group);
    this.loopButton.classList.toggle('is-on', this.looping);
    this.soundButton.classList.toggle('is-on', this.sound.live);
  }

  tick(now) {
    const state = this.state;
    const duration = state.duration != null ? state.duration : DURATION[state.mode];
    if (duration != null && !state.preScheduled && this.sound.live && state.start + duration - now < 0.15) {
      state.preScheduled = true;
      const upcoming = this.peek();
      if (upcoming) {
        const cue = this.cueFor(upcoming.mode, state.mode === 'pairing' || state.mode === 'paired' ? 'circle' : 'cloud');
        state.cueScheduled = cue ? this.sound.play(cue.name, state.start + duration, cue.offset, cue.gain) : true;
        if (upcoming.mode === 'pairing') {
          state.pingScheduled = true;
          this.ping(0, state.start + duration);
        }
      }
    }
    if (state.mode === 'pairing' && this.sound.live) this.schedulePairing(state);
    if (duration != null && now - state.start >= duration) this.next(now);
    if (!this.state.cued) this.state.cued = this.cue(this.state);
    this.paint(now);
  }

  paint(now) {
    const ratio = Math.min(2, window.devicePixelRatio || 1) * Math.max(1, this.scale);
    if (this.large.begin(ratio)) {
      this.draw(this.large, now);
      this.large.end();
      if (this.glow.width !== this.large.canvas.width) {
        this.glow.width = this.large.canvas.width;
        this.glow.height = this.large.canvas.height;
      }
      const glow = this.glow.getContext('2d');
      glow.clearRect(0, 0, this.glow.width, this.glow.height);
      glow.drawImage(this.large.canvas, 0, 0);
    }
    if (this.small.begin(ratio)) {
      this.draw(this.small, now);
      this.small.end();
    }
  }

  twinkle(point, now) {
    return 0.86 + 0.14 * Math.sin(now * 1.7 + point.index * 1.3);
  }

  cloud(p, scale, rotation, alpha, size, now) {
    if (alpha <= 0) return;
    for (const point of POINTS) {
      const angle = point.angle + rotation;
      p.dot(Math.cos(angle) * point.r * scale, Math.sin(angle) * point.r * scale, point.size * size, WHITE, point.alpha * alpha * this.twinkle(point, now));
    }
  }

  spread(p, t, now) {
    for (const point of POINTS) {
      const q = clamp((t - 0.2 - (point.r / CLOUD_RADIUS) * 0.6) / 0.8);
      if (q <= 0) continue;
      const angle = point.angle - (1 - easeOutCubic(q)) * 1.2;
      const r = point.r * easeOutBack(q, 1.3);
      p.dot(Math.cos(angle) * r, Math.sin(angle) * r, point.size * (0.5 + 0.5 * clamp(q * 2)), WHITE, point.alpha * clamp(q * 2.5) * this.twinkle(point, now));
    }
  }

  gather(p, t, now) {
    for (const point of POINTS) {
      const q = clamp((t - (point.r / CLOUD_RADIUS) * 0.5) / 0.5);
      if (q <= 0) continue;
      const r = point.r * (0.85 + 0.15 * easeOutCubic(q));
      p.dot(Math.cos(point.angle) * r, Math.sin(point.angle) * r, point.size, WHITE, point.alpha * q * this.twinkle(point, now));
    }
  }

  wave(p, progress, from, to, alpha) {
    if (progress <= 0 || progress >= 1) return;
    p.ring(from + (to - from) * easeOutCubic(progress), 0.003 + 0.012 * (1 - progress), WHITE, alpha * Math.pow(1 - progress, 1.4));
  }

  implode(p, progress, alpha) {
    if (progress <= 0 || progress >= 1) return;
    p.ring(0.95 - 0.88 * easeInCubic(progress), 0.003 + 0.01 * progress, WHITE, alpha * Math.pow(progress, 1.2));
  }

  rings(p, t, alpha) {
    if (alpha <= 0) return;
    const newest = Math.floor(t / BEAT);
    for (let j = newest; j >= 0 && j >= newest - 3; j--) {
      const age = t - j * BEAT;
      if (age < 0 || age > 1.35) continue;
      const q = age / 1.35;
      const r = 0.15 + 0.8 * easeOutCubic(q);
      const twist = j * 0.35 + age * 0.3;
      for (let k = 0; k < 44; k++) {
        const angle = twist + (k / 44) * TAU;
        p.dot(Math.cos(angle) * r, Math.sin(angle) * r, 0.017 * (1 - 0.55 * q), WHITE, Math.pow(1 - q, 1.3) * alpha);
      }
    }
  }

  wreath(p, progress, alpha) {
    if (alpha <= 0) return;
    for (let k = 0; k < 40; k++) {
      const f = k / 40;
      const angle = -Math.PI / 2 + f * TAU;
      const lit = f < progress;
      const pop = lit ? Math.max(0, 1 - (progress - f) * 14) : 0;
      p.dot(Math.cos(angle) * 0.92, Math.sin(angle) * 0.92, 0.015 * (1 + 0.7 * pop), WHITE, (lit ? 1 : 0.13) * alpha);
    }
  }

  face(p, R, eyes, mouth, bob) {
    if (R <= 0) return;
    p.dot(0, 0, R, WHITE, 1);
    const k = R / 0.62;
    const width = 0.03 * k;
    const quarter = Math.PI / 2;
    const y = bob * k;
    if (eyes > 0.001) {
      for (const side of [-1, 1]) {
        p.arc(0.23 * side * k, -0.03 * k + y, 0.08 * k, -quarter - eyes * quarter, -quarter + eyes * quarter, width, INK);
      }
    }
    if (mouth > 0.001) p.arc(0, y, 0.1 * k, quarter - mouth * 0.3 * Math.PI, quarter + mouth * 0.3 * Math.PI, width, INK);
  }

  fadeOut(p, u) {
    if (u < 0.3) {
      const v = u / 0.3;
      p.dot(0, 0, 0.05 * (1 + 0.45 * Math.sin(Math.PI * Math.min(1, v * 2))) * (1 - easeInCubic(v)), WHITE, 1);
    } else if (u < 0.6) {
      p.dot(0, 0, 0.012, WHITE, 0.6 * (1 - (u - 0.3) / 0.3));
    }
  }

  draw(p, now) {
    const s = this.state;
    const t = Math.max(0, now - s.start);
    switch (s.mode) {
      case 'on': {
        this.rotation = 0;
        p.dot(0, 0, 0.06 * easeOutBack(clamp(t / 0.22), 2) * (1 - easeInCubic(clamp((t - 0.3) / 0.7))), WHITE, 1);
        this.wave(p, (t - 0.08) / 0.72, 0.07, 0.95, 0.9);
        this.spread(p, t, now);
        break;
      }
      case 'idle': {
        const rotation = s.rotation + t * 0.06;
        let scale = 1 + 0.03 * Math.sin(t * 1.5);
        if (s.settleFrom != null) scale *= s.settleFrom + (1 - s.settleFrom) * easeOutBack(clamp(t / 0.6), 1.4);
        this.rotation = rotation;
        this.cloud(p, scale, rotation, 1, 1, now);
        break;
      }
      case 'hold': {
        const progress = clamp(t / 2);
        const eased = easeInOutCubic(progress);
        const rotation = s.rotation + t * 0.06 + eased * 1.6;
        this.rotation = rotation;
        this.holdScale = 1 - 0.84 * eased;
        this.cloud(p, this.holdScale, rotation, 1, 1 - 0.35 * eased, now);
        this.wreath(p, progress, clamp(t / 0.25));
        break;
      }
      case 'pairing': {
        this.pairElapsed = t;
        const fade = clamp(t / 0.3);
        if (s.from === 'hold') {
          this.cloud(p, 0.16, this.rotation, 1 - fade, 0.65, now);
          this.wreath(p, 1, 1 - fade);
        }
        const pickup = s.duration != null ? clamp((t - (s.duration - PICKUP)) / PICKUP) : 0;
        this.coreRadius = 0.12 * (0.7 + 0.3 * easeOutBack(clamp(t / 0.4), 2)) * (1 + 0.07 * Math.exp(-(t % BEAT) * 14)) * (1 + 0.3 * easeInCubic(pickup));
        p.dot(0, 0, this.coreRadius, WHITE, 1);
        this.rings(p, t, 1);
        break;
      }
      case 'paired': {
        if (s.from === 'pairing') this.rings(p, s.pairElapsed + t, 1 - clamp(t / 0.4));
        const R = s.coreFrom + (0.62 - s.coreFrom) * spring(t);
        this.faceRadius = R;
        this.wave(p, (t - 0.12) / 0.7, 0.6, 0.98, 0.7);
        const bob = t > 1.1 ? -0.012 * Math.abs(Math.sin((t - 1.1) * 2.2)) : 0;
        this.face(p, R, easeOutCubic(clamp((t - 0.45) / 0.3)), easeOutCubic(clamp((t - 0.62) / 0.3)), bob);
        break;
      }
      case 'ret': {
        this.rotation = 0;
        if (s.from === 'pairing') this.rings(p, s.pairElapsed + t, 1 - clamp(t / 0.35));
        const R = s.faceFrom * (1 - easeInBack(clamp((t - 0.12) / 0.42), 1.3));
        if (s.from === 'paired') {
          const features = 1 - easeInCubic(clamp(t / 0.18));
          this.face(p, R, features, features, 0);
        } else {
          p.dot(0, 0, R, WHITE, 1);
        }
        this.gather(p, t - 0.35, now);
        break;
      }
      case 'offing': {
        if (s.kind === 'cloud') {
          const rotation = s.rotation + t * 0.06;
          for (const point of POINTS) {
            const q = clamp((t - (1 - point.r / CLOUD_RADIUS) * 0.5) / 0.6);
            const angle = point.angle + rotation + easeInCubic(q) * 1.2;
            const r = point.r * s.cloudScale * (1 - easeInBack(q, 1.4));
            p.dot(Math.cos(angle) * r, Math.sin(angle) * r, point.size * (1 - 0.5 * q), WHITE, point.alpha * (1 - Math.pow(q, 4)));
          }
          this.implode(p, clamp((t - 0.5) / 0.6), 0.75);
          if (t < 1.1) p.dot(0, 0, 0.05 * easeOutCubic(clamp((t - 0.35) / 0.75)), WHITE, 1);
          else this.fadeOut(p, t - 1.1);
        } else {
          if (s.from === 'pairing') this.rings(p, s.pairElapsed + t, 1 - clamp(t / 0.3));
          const R = 0.05 + (s.faceFrom - 0.05) * (1 - easeInBack(clamp(t / 0.55), 1.2));
          this.implode(p, clamp((t - 0.15) / 0.45), 0.6);
          if (t < 0.6) {
            if (s.from === 'paired') {
              const features = 1 - easeInCubic(clamp(t / 0.16));
              this.face(p, R, features, features, 0);
            } else {
              p.dot(0, 0, R, WHITE, 1);
            }
            p.dot(0, 0, R, WHITE, smoothstep(0.4, 0.6, t));
          } else {
            this.fadeOut(p, t - 0.6);
          }
        }
        break;
      }
      default:
        break;
    }
  }
}

const video = new URLSearchParams(location.search).has('video');
document.documentElement.classList.toggle('video', video);
const display = new Display({ video });
display.start();

if (video) {
  window.renderFrame = (seconds) => display.tick(seconds);
  window.sequenceLength = SEQUENCE.reduce((sum, step) => sum + (step.duration != null ? step.duration : DURATION[step.mode] || 1.7), 0);
}
