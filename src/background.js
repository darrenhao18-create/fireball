// 空背景的擷取與比對。去背模型常漏掉手臂、把家具當成人，
// 所以只要有乾淨的背景，就直接用「跟背景差多少」判斷哪裡是人。
// 影像一律先縮到 640 寬；image 是 ImageData，mask 是 { data, width, height }。

export const WIDTH = 640;

/** 把攝影機畫面縮小並取出像素 */
export class Sampler {
  take(source, width, height) {
    const h = Math.round((WIDTH * height) / width);
    if (this.pad?.canvas.height !== h) this.pad = new OffscreenCanvas(WIDTH, h).getContext('2d', { willReadFrequently: true });
    this.pad.drawImage(source, 0, 0, WIDTH, h);
    return this.pad.getImageData(0, 0, WIDTH, h);
  }
}

/** 兩張圖的亮度與色偏比例（鏡頭會自動調曝光）。取中位數，不受人影響 */
function measureGain(from, to, mask) {
  const ratios = [[], [], []];
  for (let i = 0, p = 0; p < from.length / 4; i++, p = i * 53) { // 53 與寬度互質，取樣點會散開
    if (mask && mask[p] > 40) continue;
    for (let c = 0; c < 3; c++) {
      const a = from[p * 4 + c], b = to[p * 4 + c];
      if (a > 20 && a < 245 && b > 8 && b < 250) ratios[c].push(b / a);
    }
  }
  return ratios.map((r) => (r.length < 50 ? 1 : Math.min(1.7, Math.max(0.6, Float32Array.from(r).sort()[r.length >> 1]))));
}

/** 方框模糊，用累加所以跟半徑大小無關 */
function blur(src, w, h, r) {
  const mid = new Float32Array(src.length), out = new Float32Array(src.length), n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = 0;
    for (let x = -r - 1; x < r; x++) sum += src[o + Math.min(Math.max(x, 0), w - 1)];
    for (let x = 0; x < w; x++) {
      sum += src[o + Math.min(x + r, w - 1)] - src[o + Math.max(x - r - 1, 0)];
      mid[o + x] = sum / n;
    }
  }
  const col = new Float32Array(w);
  for (let y = -r - 1; y < r; y++) for (let x = 0; x < w; x++) col[x] += mid[Math.min(Math.max(y, 0), h - 1) * w + x];
  for (let y = 0; y < h; y++) {
    const add = Math.min(y + r, h - 1) * w, sub = Math.max(y - r - 1, 0) * w;
    for (let x = 0; x < w; x++) {
      col[x] += mid[add + x] - mid[sub + x];
      out[y * w + x] = col[x] / n;
    }
  }
  return out;
}

/** 每個像素跟乾淨背景差多少（0~255） */
function difference(clean, now, gain) {
  const d = new Float32Array(clean.length / 4);
  for (let p = 0, i = 0; p < d.length; p++, i += 4) {
    d[p] = Math.max(
      Math.abs(now[i] - Math.min(255, clean[i] * gain[0])),
      Math.abs(now[i + 1] - Math.min(255, clean[i + 1] * gain[1])),
      Math.abs(now[i + 2] - Math.min(255, clean[i + 2] * gain[2])),
    );
  }
  return d;
}

/** 兩張圖有多少比例的面積不同 */
export function changed(a, b) {
  const d = blur(difference(a.data, b.data, measureGain(a.data, b.data)), a.width, a.height, 3);
  return d.reduce((n, v) => n + (v > 25), 0) / d.length;
}

/** 把手和前臂補進人像遮罩：模型最常漏掉的就是這裡 */
export function addHands(mask, hands) {
  const { data, width: w, height: h } = mask;
  for (const { points } of hands) {
    const at = (i) => [points[i].x * w, points[i].y * h], wrist = at(0), knuckle = at(9);
    const size = Math.hypot(wrist[0] - knuckle[0], wrist[1] - knuckle[1]);
    const elbow = [wrist[0] + (wrist[0] - knuckle[0]) * 2.6, wrist[1] + (wrist[1] - knuckle[1]) * 2.6];
    const bones = [[wrist, elbow, 0.75], [wrist, knuckle, 0.8], ...[4, 8, 12, 16, 20].map((i) => [knuckle, at(i), 0.4])];
    for (const [a, b, thick] of bones) {
      const r = size * thick, dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy || 1;
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - r)), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0]) + r));
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - r)), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1]) + r));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / len));
        if ((x - a[0] - dx * t) ** 2 + (y - a[1] - dy * t) ** 2 < r * r) data[y * w + x] = 255;
      }
    }
  }
}

/**
 * 衣服常有一塊沒被認出來。每一直行裡，人像之間的空隙補滿；最低點離畫面底部不遠時，
 * 一路補到底（那是身體）。舉在半空中的手下面不補，否則會擋住學背景。
 */
export function fillBody({ data, width: w, height: h }) {
  const out = data.slice();
  for (let x = 0; x < w; x++) {
    let top = -1, bottom = -1;
    for (let y = 0, i = x; y < h; y++, i += w) if (data[i] > 150) { if (top < 0) top = y; bottom = y; }
    if (top < 0) continue;
    if (h - bottom < h * 0.35) bottom = h - 1;
    for (let y = top; y <= bottom; y++) out[y * w + x] = 255;
  }
  return out;
}

/** 取兩個遮罩的聯集 */
export function merge(mask, other) {
  if (other?.data.length === mask.data.length) for (let i = 0; i < mask.data.length; i++) if (other.data[i] > mask.data[i]) mask.data[i] = other.data[i];
  return mask;
}

export class Background {
  /**
   * 擷取流程：倒數開始 begin → 最後一秒 middle → 結束 finish。
   * finish 回傳 { ok, text }，ok 時已經記住這張背景。
   */
  capture(step, image, mask) {
    if (step === 'begin') { this.first = this.last = image; return null; }
    if (step === 'middle') { this.last = image; return null; }
    const same = (o) => o && o.height === image.height;
    const moving = same(this.last) && changed(this.last, image) > 0.01;
    const left = same(this.first) && changed(this.first, image) > 0.02;
    const person = mask.data.reduce((n, v) => n + (v > 140), 0) / mask.data.length > 0.02;
    this.first = this.last = null;
    if (moving && !this.refused) {
      this.refused = true;
      return { ok: false, text: '畫面還在動，背景沒有更新。請完全離開畫面再試一次' };
    }
    this.refused = false;
    this.clean = image;
    if (moving) return { ok: true, text: '畫面一直有東西在動，先用現在的當背景。效果不好就再擷取一次' };
    // 沒變化又好像有人：可能是人沒離開，也可能只是把家具看成人，所以提醒但不擋
    if (!left && person) return { ok: true, text: '背景記好了。如果你剛剛其實還在畫面裡，請離開後再擷取一次' };
    return { ok: true, text: '背景記好了，回來彈指吧' };
  }

  /** 還沒擷取空背景時：跟第一張比，現在亮了多少。所有學到的背景都換算到第一張的曝光 */
  exposure(image, mask) {
    if (this.reference?.image.height !== image.height) {
      this.reference = { image, mask: mask.data.slice() };
      return [1, 1, 1];
    }
    const both = mask.data.map((v, i) => Math.max(v, this.reference.mask[i]));
    return measureGain(this.reference.image.data, image.data, both);
  }

  /** 用乾淨背景修正遮罩。回傳 { gain, moved }；moved 表示鏡頭動過，差異已不可信 */
  refine(image, mask) {
    const { width: w, height: h } = image, seg = mask.data;
    if (!this.clean || this.clean.height !== h || seg.length !== w * h) return { gain: [1, 1, 1], moved: false };
    const gain = measureGain(this.clean.data, image.data, seg);
    const near = blur(difference(this.clean.data, image.data, gain), w, h, 2);
    let outside = 0, off = 0;
    for (let i = 0; i < seg.length; i += 7) if (seg[i] < 40) { outside++; off += near[i] > 35; }
    if (off > outside * 0.35) return { gain: [1, 1, 1], moved: true };
    const wide = blur(near, w, h, 20);
    const differs = near.map((v) => Math.min(1, Math.max(0, (v - 26) / 18)));
    const around = blur(differs, w, h, 6); // 孤立的小點是鏡頭雜訊，不是人
    for (let i = 0; i < seg.length; i++) {
      const trust = Math.min(1, Math.max(0, (wide[i] - 5) / 8)); // 附近都跟背景一樣，就是把家具誤認成人
      seg[i] = 255 * Math.max(differs[i] * Math.min(1, Math.max(0, (around[i] - 0.4) / 0.2)), (seg[i] / 255) * trust);
    }
    return { gain, moved: false };
  }
}
