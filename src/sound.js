// 全部用 Web Audio 合成，沒有外部音檔（也就沒有版權問題）
let ctx, noise;

export function unlockAudio() {
  ctx ??= new AudioContext();
  ctx.resume();
  if (noise) return;
  noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

function envelope(t, attack, peak, length, pan = 0) {
  const g = ctx.createGain(), p = ctx.createStereoPanner();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  p.pan.value = pan;
  g.connect(p).connect(ctx.destination);
  return g;
}

function flap(t, peak, pan) {
  const n = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  n.buffer = noise; f.type = 'bandpass'; f.Q.value = 0.8;
  f.frequency.setValueAtTime(900 + Math.random() * 500, t);
  f.frequency.exponentialRampToValueAtTime(260, t + 0.1);
  n.connect(f).connect(envelope(t, 0.02, peak, 0.12, pan));
  n.start(t, Math.random() * 0.8, 0.14);
}

function caw(t, peak, pan) {
  const o = ctx.createOscillator(), rasp = ctx.createOscillator(), depth = ctx.createGain(), f = ctx.createBiquadFilter();
  const base = 420 + Math.random() * 160, len = 0.24 + Math.random() * 0.12;
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(base, t);
  o.frequency.linearRampToValueAtTime(base * 1.18, t + len * 0.3);
  o.frequency.linearRampToValueAtTime(base * 0.75, t + len);
  rasp.frequency.value = 75; depth.gain.value = 130; // 快速抖動頻率 = 沙啞感
  rasp.connect(depth).connect(o.frequency);
  f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 1.6;
  o.connect(f).connect(envelope(t, 0.025, peak, len, pan));
  for (const s of [o, rasp]) { s.start(t); s.stop(t + len); }
}

export function playFlock(returning) {
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.01, pan = () => Math.random() * 1.6 - 0.8;
  const boom = (t) => {
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.5);
    o.connect(envelope(t, 0.01, 0.5, 0.6)); o.start(t); o.stop(t + 0.6);
  };
  const length = returning ? 2.7 : 3, peakAt = returning ? 1.7 : 1.2;
  boom(t0 + (returning ? 2.6 : 0));
  for (let k = 0; k < 90; k++) {
    const at = Math.random() * length, near = Math.exp(-(((at - peakAt) / 0.6) ** 2));
    flap(t0 + at, 0.02 + 0.13 * near, pan());
  }
  for (let k = 0; k < 6; k++) caw(t0 + 0.4 + Math.random() * 1.7, 0.05 + Math.random() * 0.09, pan());
}

function crackle(t, peak, length, cutoff) {
  const n = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  n.buffer = noise; f.type = 'highpass'; f.frequency.value = cutoff;
  n.connect(f).connect(envelope(t, 0.002, peak, length, Math.random() - 0.5));
  n.start(t, Math.random() * 0.8, length);
}

function zap(t, from, to, peak, length) {
  const o = ctx.createOscillator(), buzz = ctx.createOscillator(), depth = ctx.createGain();
  o.type = 'sawtooth'; buzz.type = 'square';
  o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
  buzz.frequency.value = 63; depth.gain.value = from * 0.4;
  buzz.connect(depth).connect(o.frequency);
  o.connect(envelope(t, 0.004, peak, length));
  for (const s of [o, buzz]) { s.start(t); s.stop(t + length); }
}

/** 握拳：電流聲由疏到密 */
export function playCharge() {
  if (!ctx) return;
  const t = ctx.currentTime + 0.005;
  zap(t, 90, 220, 0.05, 0.45);
  for (let k = 0; k < 16; k++) crackle(t + 0.5 * (1 - Math.random() ** 2), 0.04 + Math.random() * 0.06, 0.03, 2500);
}

/** 黑閃：先一聲脆響，再來低沉的爆炸和殘餘電流 */
export function playBlackFlash() {
  if (!ctx) return;
  const t = ctx.currentTime + 0.005, o = ctx.createOscillator();
  crackle(t, 0.5, 0.14, 900);
  zap(t, 1400, 60, 0.14, 0.3);
  o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(28, t + 0.6);
  o.connect(envelope(t, 0.006, 0.8, 0.8)); o.start(t); o.stop(t + 0.8);
  for (let k = 0; k < 14; k++) crackle(t + 0.12 + Math.random() * 0.7, 0.03 + Math.random() * 0.08, 0.04, 3000);
}
