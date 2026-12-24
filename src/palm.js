// 判斷「比五、攤開平放」的手掌，並決定懸浮物要出現在哪裡。純函式邏輯，方便單獨測試。
//
// 手掌平放時在畫面裡會被壓扁，模型算出的深度方向常常前後顛倒，所以不看掌心的 3D 方向，
// 只看比較可靠的四件事：手指有沒有伸直、有沒有張開、在畫面裡是不是朝上（直立的五）、看到的是手心還是手背。

const WRIST = 0, THUMB_TIP = 4, INDEX = 5, MIDDLE = 9, PINKY = 17, INDEX_TIP = 8, MIDDLE_TIP = 12, PINKY_TIP = 20;
const FINGERS = [5, 9, 13, 17]; // 食指到小指的指根

const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 手指有多直：指根到指尖的直線距離 ÷ 三節骨頭的總長，1 = 完全伸直。由小到大排序 */
function straightness(world) {
  return FINGERS.map((m) => gap(world[m + 3], world[m]) / (gap(world[m + 1], world[m]) + gap(world[m + 2], world[m + 1]) + gap(world[m + 3], world[m + 2]) || 1))
    .sort((a, b) => a - b);
}

/** hold=true：已經托著東西，標準放寬一點，免得手稍微動就消失 */
export function isFlat({ id, points, world }, aspect, hold = false) {
  if (!world) return false;
  const slack = hold ? 0.08 : 0, straight = straightness(world);
  if (straight[0] < 0.8 - slack || straight[1] < 0.86 - slack) return false;
  // 比五時指尖比指根開（實測約 1.3~2.7 倍），合十或併攏的手只有 0.65~0.9 倍
  if (gap(world[INDEX_TIP], world[PINKY_TIP]) < (hold ? 0.92 : 1.05) * gap(world[INDEX], world[PINKY])) return false;

  const at = (i) => [points[i].x * aspect, points[i].y];
  const [wx, wy] = at(WRIST), [ix, iy] = at(INDEX), [px, py] = at(PINKY), [tx, ty] = at(MIDDLE_TIP), [, my] = at(MIDDLE);
  const index = Math.hypot(ix - wx, iy - wy) || 1e-4, pinky = Math.hypot(px - wx, py - wy) || 1e-4;
  // 1 = 手心正對鏡頭，-1 = 手背，0 = 剛好從側面看
  const face = (((iy - wy) * (px - wx) - (ix - wx) * (py - wy)) / (index * pinky)) * (id === 'Right' ? 1 : -1);
  const rise = (wy - ty) / (Math.hypot(tx - wx, ty - wy) || 1e-4); // 1 = 手指朝正上方
  const size = Math.max(Math.hypot(at(MIDDLE)[0] - wx, my - wy), Math.hypot(ix - px, iy - py), 1e-4);
  const thumb = (points[THUMB_TIP].y - (wy + iy + my + py) / 4) / size; // 正 = 拇指在手掌下方，手心多半朝下

  if (rise > (thumb > 0.2 ? 0.1 : 0.45) + slack * 2) return false;
  return face > 0.25 - slack * 2 || (face > -0.35 - slack && thumb < 0.1 + slack);
}

/** 掌心位置與大小。scale = 畫面高度的幾倍等於 1 公尺，手離鏡頭越近越大 */
export function locate({ points, world }, aspect) {
  const mean = (list, key) => list.reduce((n, p) => n + p[key], 0) / list.length;
  const spread = (list, sx) => {
    const x = mean(list, 'x'), y = mean(list, 'y');
    return Math.sqrt(list.reduce((n, p) => n + ((p.x - x) * sx) ** 2 + (p.y - y) ** 2, 0));
  };
  const palm = [WRIST, INDEX, MIDDLE, PINKY].map((i) => points[i]);
  return { x: mean(palm, 'x'), y: mean(palm, 'y'), scale: spread(points, aspect) / (spread(world, 1) || 1) };
}

const APPEAR = 200, CLOSED = 160, LOST = 700; // 毫秒
const REACH = 0.3; // 兩次辨識之間，手最多移動畫面高度的幾倍

export class PalmWatcher {
  constructor() { this.reset(); }

  reset() {
    this.target = null; this.since = null; this.pose = null;
    this.grow = 0; this.time = 0; this.open = false;
  }

  /** 每次辨識到手就餵一次。hands: [{ id, points, world }]，看不到手傳 [] */
  update(hands, aspect, now) {
    // 左右手的標籤會認錯，用位置找出上次那隻手；托著東西時不換到別隻手上
    let held = null, near = REACH;
    if (this.since !== null) for (const h of hands) {
      const at = locate(h, aspect), d = Math.hypot((at.x - this.target.x) * aspect, at.y - this.target.y);
      if (d < near) { near = d; held = h; }
    }
    let hand = held && isFlat(held, aspect, this.open) ? held : null;
    if (!hand && !this.open) {
      hand = hands.find((h) => isFlat(h, aspect));
      this.since = hand ? now : null;
    }
    if (hand) {
      this.seen = now;
      this.target = locate(hand, aspect);
      if (now - this.since >= APPEAR) this.open = true;
    } else if (this.open && now - this.seen > (held ? CLOSED : LOST)) this.release(); // 握起來馬上收，只是追丟就多等一下
  }

  /** 收起懸浮物（握拳、彈指消失、倒數時） */
  release() { this.open = false; this.since = null; }

  /** 每格呼叫一次。回傳懸浮物的姿態，沒有東西要畫時回傳 null */
  step(dt) {
    this.grow = Math.min(1, Math.max(0, this.grow + (this.open ? dt / 0.55 : -dt / 0.25)));
    if (!this.grow || !this.target) { this.pose = null; this.time = 0; return null; }
    this.time += dt;
    const p = this.pose ??= { ...this.target }, k = 1 - Math.exp(-dt * 16);
    const lag = this.target.x - p.x;
    for (const key of ['x', 'y', 'scale']) p[key] += (this.target[key] - p[key]) * k;
    p.lean = (p.lean ?? 0) + (Math.max(-0.35, Math.min(0.35, lag * 4)) - (p.lean ?? 0)) * k;
    return { ...p, grow: this.grow, time: this.time };
  }
}
