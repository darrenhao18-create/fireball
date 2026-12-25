// 黑閃的手勢：雙手微開 → 握拳蓄力 → 揮拳。純函式邏輯，方便單獨測試。
import { locate } from './palm.js';

const WRIST = 0, THUMB_TIP = 4, MIDDLE = 9, MIDDLE_PIP = 10;
const FINGERS = [5, 9, 13, 17]; // 食指到小指的指根

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * 手握得多緊。reach = 指尖離手腕多遠 ÷ 指根離手腕多遠（取中間兩指）。
 * 實測握拳 0.5~0.98，微開約 1.1~1.7，張開 1.7 以上。
 */
export function grip(world) {
  const reach = FINGERS.map((m) => gap(world[m + 3], world[WRIST]) / (gap(world[m], world[WRIST]) || 1)).sort((a, b) => a - b);
  return {
    reach: (reach[1] + reach[2]) / 2,
    longest: reach[3], // 伸著一根手指時這個會很大
    thumb: gap(world[THUMB_TIP], world[MIDDLE_PIP]) / (gap(world[WRIST], world[MIDDLE]) || 1), // 握拳 0.4 以下，比讚 0.6 以上
  };
}
export const isFist = (g) => g.reach < 1 && g.longest < 1.25 && g.thumb < 0.5;
export const isOpen = (g) => g.reach > 1.12;

const READY = 200;    // 雙手要先微開多久（毫秒）
const WINDOW = 1200;  // 微開之後多久內要握起來
const SETTLE = 250;   // 剛握起來時手形變化大，先不算揮拳
const RELAX = 150;    // 張開多久算放掉
const LOST = 500;     // 追丟多久算放掉
const REST = 450;     // 同一隻手兩次黑閃的間隔，順便避開收拳
const SWITCH = 320;   // 換另一隻手的間隔；兩拳交錯時會互相擋住，位置會亂跳
const PUNCH = 1.3;    // 揮拳速度（公尺／秒）
const REACH = 0.14;   // 揮拳至少要移動多遠（公尺）
const FOCAL = 1.3;    // 一般視訊鏡頭的焦距（畫面高度的倍數），用來估計拳頭往鏡頭衝多快

/** 從 a 到 b 移動了多少公尺；z 正 = 往鏡頭衝，往後收不算距離 */
function travel(a, b, aspect) {
  const scale = (a.scale + b.scale) / 2, x = ((b.x - a.x) * aspect) / scale, y = (b.y - a.y) / scale, z = FOCAL * (1 / a.scale - 1 / b.scale);
  return { x, y, z, length: Math.hypot(x, y, Math.max(0, z)) };
}

export class FistWatcher {
  constructor() { this.reset(); }

  reset() {
    this.fists = [];
    this.hits = [];
    this.charged = false;
    this.openSince = null; // 雙手開始微開的時間
    this.armedAt = -Infinity;
    this.pairAt = -Infinity;
    this.count = 0;
  }

  /** 'none' | 'armed'（可以握拳了）| 'charged'（可以揮拳了） */
  state(now) { return this.charged ? 'charged' : now - this.armedAt < WINDOW ? 'armed' : 'none'; }

  /** 正在握拳或已經蓄力：這時手指的動作很像彈指，不能算 */
  blocksSnap(now) { return this.charged || (now - this.armedAt < WINDOW && !this.anyOpen); }

  /** 每次辨識到手就餵一次。hands: [{ points, world }]，看不到手傳 [] */
  update(hands, aspect, now) {
    const seen = hands.filter((h) => h.world).map((h) => ({ ...locate(h, aspect), ...grip(h.world) }));
    this.anyOpen = seen.some(isOpen);
    if (this.charged) this.#track(seen, aspect, now);
    else this.#arm(seen, now);
  }

  #arm(seen, now) {
    const paired = now - this.pairAt < 400; // 握拳時常會追丟其中一隻，剛剛還看得到就算
    if (seen.length === 2) this.pairAt = now;
    if (seen.length === 2 && seen.every(isOpen)) {
      this.openSince ??= now;
      if (now - this.openSince >= READY) this.armedAt = now;
    } else this.openSince = null;

    const fists = seen.filter(isFist);
    if (this.anyOpen || !fists.length || now - this.armedAt > WINDOW || (fists.length < 2 && !paired)) { this.count = 0; return; }
    this.count += fists.length; // 兩個拳頭馬上算，只看到一個時要連續兩次
    if (this.count < 2) return;
    this.charged = true;
    this.chargedAt = now;
    this.fists = fists.map((h) => this.#fist(h, now));
  }

  #fist(h, now) {
    return { x: h.x, y: h.y, scale: h.scale, vx: 0, vy: 0, vz: 0, speed: 0, seen: now, born: now, rest: now + SETTLE, path: [{ x: h.x, y: h.y, scale: h.scale, at: now }], age: 0 };
  }

  #track(seen, aspect, now) {
    // 左右手的標籤會認錯，所以用位置配對，由近到遠
    const pairs = [];
    for (const f of this.fists) for (const h of seen) {
      const wait = (now - f.seen) / 1000, ahead = Math.min(wait, 0.1);
      const d = Math.hypot((h.x - f.x) * aspect - f.vx * f.scale * ahead, h.y - f.y - f.vy * f.scale * ahead);
      if (d < Math.min(1.2, 0.3 + 8 * wait)) pairs.push({ d, f, h });
    }
    pairs.sort((a, b) => a.d - b.d);
    const found = new Map();
    for (const { f, h } of pairs) if (!found.has(f) && ![...found.values()].includes(h)) found.set(f, h);

    this.fists = this.fists.filter((f) => {
      const h = found.get(f);
      if (!h) return this.#lost(f, aspect, now);
      f.openAt = isOpen(h) ? f.openAt ?? now : null;
      if (f.openAt !== null && now - f.openAt >= RELAX) return false;
      this.#move(f, h, aspect, now);
      return true;
    });
    for (const h of seen) if (isFist(h) && this.fists.length < 2 && ![...found.values()].includes(h)) this.fists.push(this.#fist(h, now));
    if (!this.fists.length) { this.charged = false; this.armedAt = -Infinity; this.openSince = null; this.count = 0; }
  }

  #move(f, h, aspect, now) {
    const last = f.path.at(-1), gap = now - last.at, here = { x: h.x, y: h.y, scale: h.scale, at: now };
    f.path = [...f.path.filter((p, i, all) => now - p.at < 120 || i === all.length - 1), here];
    const from = f.path[0], dt = Math.max(0.008, (now - from.at) / 1000), d = travel(from, here, aspect);
    Object.assign(f, { x: h.x, y: h.y, scale: h.scale, seen: now, vx: d.x / dt, vy: d.y / dt, vz: d.z / dt, speed: d.length / dt });
    if (f.swing) {
      f.swing.peak = Math.max(f.swing.peak, f.speed);
      // 拳頭慢下來 = 打到底了
      if (f.speed < f.swing.peak * 0.6 || now - f.swing.at > 240) this.#hit(f, aspect, now);
    } else if (now > f.rest && f.speed > PUNCH) f.swing = { at: now, peak: f.speed, from };
    else if (now > f.rest && gap > 60) {
      // 出拳瞬間常常整段追丟，再看到時已經在別的地方：看移動了多遠
      const jump = travel(last, here, aspect);
      if (jump.length > REACH && jump.length / gap > 0.6 / 1000) {
        f.swing = { at: now, peak: PUNCH + jump.length * 4, from: last };
        this.#hit(f, aspect, now);
      }
    }
  }

  /** 揮拳太快時畫面會糊掉、追丟手，這時照原本的方向繼續算 */
  #lost(f, aspect, now) {
    if (!f.swing && f.speed > PUNCH * 0.7 && now > f.rest) f.swing = { at: now, peak: f.speed, from: f.path[0] };
    if (f.swing && now - f.seen > 80) {
      f.x = Math.min(0.95, Math.max(0.05, f.x + (f.vx * f.scale * 0.06) / aspect));
      f.y = Math.min(0.95, Math.max(0.05, f.y + f.vy * f.scale * 0.06));
      this.#hit(f, aspect, now);
    }
    return now - f.seen < LOST;
  }

  #hit(f, aspect, now) {
    const { x, y, scale, swing } = f, d = travel(swing.from, f, aspect), flat = Math.hypot(d.x, d.y);
    f.swing = null; f.speed = 0; f.vx = f.vy = f.vz = 0;
    if (d.length < REACH || d.y > d.length * 0.8) return; // 只是抖了一下，或是把手放下
    this.hits.push({ x, y, scale, dx: d.x / (flat || 1), dy: d.y / (flat || 1), side: Math.min(1, flat / d.length), power: Math.min(1, swing.peak / 5) });
    for (const other of this.fists) {
      other.swing = null;
      other.rest = Math.max(other.rest, now + (other === f ? REST : SWITCH));
    }
  }

  /** 每格呼叫一次，回傳要畫的 { fists, hits }；位置會補到兩次辨識之間 */
  step(dt, aspect, now) {
    const hits = this.hits, k = 1 - Math.exp(-dt * 30);
    this.hits = [];
    const fists = this.fists.map((f) => {
      f.age += dt;
      const ahead = Math.min(0.1, Math.max(0, (now - f.seen) / 1000));
      const to = { x: f.x + (f.vx * f.scale * ahead) / aspect, y: f.y + f.vy * f.scale * ahead, scale: f.scale };
      const p = f.shown ??= { ...to };
      for (const key of ['x', 'y', 'scale']) p[key] += (to[key] - p[key]) * k;
      return { ...p, id: f, age: f.age, swing: !!f.swing };
    });
    return { fists, hits };
  }
}
