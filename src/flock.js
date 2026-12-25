// 烏鴉與羽毛。每一隻的位置都是時間 τ 的固定函式，沒有逐格累積的狀態，
// 所以 τ 往回跑就會自然變成「烏鴉飛回來拼成人」。
//
// 座標：y 由 -1（畫面底）到 1（頂），x 由 -aspect 到 aspect，z 朝向觀眾。

export const ERODE_START = 0.28, ERODE_TIME = 1.25, DURATION = 4.6;
export const RETURN_SPEED = 1.5; // 回來比消失快一點
export const STRIDE = 16; // pos3 vel3 fwd3 up3 scale phase flapRate alpha
const CROWS = 150, FEATHERS = 120;

const rnd = (a, b) => a + Math.random() * (b - a);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 身體碎掉的進度；1.35 時連最遠、雜訊最大的地方也消失了 */
export const erosion = (t) => (t < ERODE_START ? -0.3 : -0.3 + 1.65 * Math.min(1, (t - ERODE_START) / ERODE_TIME));

/** 某個時間點的畫面參數；mode: visible / vanishing / hidden / returning */
export function look(mode, t, allowFlash) {
  if (mode === 'visible') return { erosion: -1, plateMix: 0, grade: 0, flash: 0 };
  const end = ERODE_START + ERODE_TIME, active = mode !== 'hidden';
  return {
    erosion: erosion(t) + Math.max(0, t - end) * 8,
    plateMix: smooth(end - 0.1, end + 0.4, t),
    grade: smooth(0, 0.2, t) * (1 - smooth(2.6, 4.3, t)),
    flash: active && allowFlash ? smooth(0, 0.04, t) * (1 - smooth(0.24, 0.32, t)) * (mode === 'returning' ? 0.6 : 1) : 0,
  };
}

export class Flock {
  /**
   * mask: 人像遮罩；origin: 彈指位置（畫面座標 0~1，左上為原點），沒有就用身體中心
   */
  constructor(mask, aspect, mirror, origin) {
    this.aspect = aspect;
    this.crowData = new Float32Array(CROWS * STRIDE);
    this.featherData = new Float32Array(FEATHERS * STRIDE);
    this.crows = [];
    this.feathers = [];

    const cells = [];
    let cx = 0, cy = 0, total = 0;
    for (let j = 1; j < mask.height; j += 3) for (let i = 1; i < mask.width; i += 3) {
      total++;
      if (mask.data[j * mask.width + i] < 140) continue;
      const u = (i + 0.5) / mask.width, v = (j + 0.5) / mask.height;
      const x = ((mirror ? 1 - u : u) * 2 - 1) * aspect, y = 1 - v * 2;
      cells.push([x, y]); cx += x; cy += y;
    }
    this.coverage = cells.length / total;
    if (!cells.length) { this.origin = [0.5, 0.5]; this.reach = 1; return; }
    cx /= cells.length; cy /= cells.length;

    const ox = origin ? (origin[0] * 2 - 1) * aspect : cx, oy = origin ? 1 - origin[1] * 2 : cy;
    this.origin = [(ox / aspect + 1) / 2, (1 - oy) / 2];
    this.reach = Math.max(0.2, ...cells.map(([x, y]) => Math.hypot(x - ox, y - oy)));
    const size = Math.min(1.25, Math.max(0.5, Math.sqrt(this.coverage * aspect) * 1.7));

    const pick = (k, n) => cells[Math.min(cells.length - 1, Math.floor(((k + Math.random()) / n) * cells.length))];
    const birthAt = (x, y) => ERODE_START + ERODE_TIME * (0.12 + 0.62 * Math.hypot(x - ox, y - oy) / this.reach);

    for (let k = 0; k < CROWS; k++) {
      const [x, y] = pick(k, CROWS);
      let dx = (x - cx) * 1.3 + rnd(-0.7, 0.7), dy = (y - cy) * 0.7 + rnd(-0.25, 1.0);
      const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
      const speed = rnd(0.7, 1.7);
      this.crows.push({
        x, y, vx: dx * speed, vy: dy * speed, vz: rnd(-0.8, 1.1),
        birth: birthAt(x, y) + rnd(-0.12, 0.08), life: rnd(1.5, 2.3), size: (0.17 + 0.3 * Math.random() ** 2) * size,
        sway: rnd(0.04, 0.14), swayRate: rnd(3, 6), phase: rnd(0, 6.28), flap: rnd(24, 34),
        up: [rnd(-0.6, 0.6), rnd(-0.1, 0.8), rnd(0.1, 1.2) * (Math.random() < 0.8 ? 1 : -1)],
      });
    }
    for (let k = 0; k < FEATHERS; k++) {
      const [x, y] = pick(k, FEATHERS);
      const a = rnd(0, 6.28), s = rnd(0.2, 1.7);
      const birth = birthAt(x, y) + rnd(0, 0.5);
      this.feathers.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s + 0.5, vz: rnd(-0.6, 0.8),
        birth, life: Math.min(rnd(1.3, 2.6), DURATION - birth), size: rnd(0.045, 0.12) * size,
        fall: rnd(0.22, 0.5), sway: rnd(0.03, 0.1), swayRate: rnd(2, 4.5), phase: rnd(0, 6.28),
        spin: rnd(-3, 3), tumble: rnd(-4, 4), tilt: rnd(-0.6, 0.6),
      });
    }
  }

  static crowPos(c, a) {
    const run = 0.25 * a + 0.55 * a * a, s = c.sway * Math.min(1, a) * Math.sin(c.swayRate * a + c.phase);
    return [c.x + c.vx * run - c.vy * s, c.y + c.vy * run + c.vx * s, c.vz * run];
  }

  static featherPos(f, a) {
    const drag = (1 - Math.exp(-3.2 * a)) / 3.2;
    const s = f.sway * Math.min(1, a * 2);
    return [
      f.x + f.vx * drag + s * Math.sin(f.swayRate * a + f.phase),
      f.y + f.vy * drag - f.fall * (a - drag) + 0.35 * s * Math.cos(2 * f.swayRate * a + 2 * f.phase),
      f.vz * drag,
    ];
  }

  /** 更新到時間 t；direction 為 1（消失）或 -1（回來，烏鴉要掉頭） */
  update(t, direction) {
    this.crowCount = this.#fill(this.crows, this.crowData, t, direction, Flock.crowPos, (c, a) => ({
      scale: c.size * (0.45 + 0.55 * smooth(0, 0.3, a)),
      alpha: smooth(0, 0.1, a) * (1 - smooth(c.life - 0.5, c.life, a)),
      phase: c.phase + c.flap * a, rate: c.flap, up: c.up,
    }));
    this.featherCount = this.#fill(this.feathers, this.featherData, t, direction, Flock.featherPos, (f, a) => {
      const r = f.phase + f.spin * a, w = f.phase * 2 + f.tumble * a;
      return {
        scale: f.size, alpha: smooth(0, 0.12, a) * (1 - smooth(f.life - 0.45, f.life, a)), phase: 0, rate: 0,
        fwd: [Math.sin(r), Math.cos(r), f.tilt], up: [Math.cos(r) * Math.sin(w), -Math.sin(r) * Math.sin(w), Math.cos(w)],
      };
    });
  }

  #fill(list, out, t, direction, position, pose) {
    let n = 0;
    for (const item of list) {
      const a = t - item.birth;
      if (a <= 0 || a >= item.life) continue;
      const p = position(item, a), q = position(item, a + 0.01);
      const v = [0, 1, 2].map((i) => ((q[i] - p[i]) / 0.01) * direction);
      const s = pose(item, a);
      out.set([...p, ...v, ...(s.fwd ?? v), ...s.up, s.scale, s.phase, s.rate, s.alpha], n++ * STRIDE);
    }
    return n;
  }
}
