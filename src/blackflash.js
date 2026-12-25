// 黑閃的畫面：黑色閃電包紅邊。蓄力時纏在拳頭上，揮拳時拖出殘影，打到底時整個炸開。
// 座標以畫面中心為原點、畫面高度為 1、y 朝下。

const TICK = 0.045;  // 閃電每隔多久換一次形狀，跟動畫一樣一格一格跳
const LIFE = 0.95;   // 一次爆發持續幾秒
const FLOATS = 5;    // 每個頂點：x y、往外撐開的方向（含粗細）、在線的哪一側
const MAX = 6 * 7000;

const rand = (a = 1, b = 0) => b + Math.random() * (a - b);
const spread = (n) => (Math.random() - 0.5) * 2 * n;

class Strokes {
  constructor() { this.data = new Float32Array(MAX * FLOATS); this.count = 0; }

  /** 畫一條粗細會變的折線。points: [[x, y, 半寬], …] */
  line(points) {
    const n = points.length;
    if (n < 2 || this.count + (n - 1) * 6 > MAX) return;
    const edge = points.map(([x, y, w], i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      return [x, y, (-dy / l) * w, (dx / l) * w];
    });
    const put = ([x, y, nx, ny], side) => {
      this.data.set([x, y, nx, ny, side], this.count * FLOATS);
      this.count++;
    };
    for (let i = 0; i < n - 1; i++) {
      const a = edge[i], b = edge[i + 1];
      put(a, -1); put(a, 1); put(b, -1); put(b, -1); put(a, 1); put(b, 1);
    }
  }

  /** 從 a 到 b 的鋸齒閃電，越往尾端越細，沿路分岔。fork = 分岔的機率 */
  bolt(ax, ay, bx, by, width, fork = 0.35) {
    const length = Math.hypot(bx - ax, by - ay);
    let points = [[ax, ay], [bx, by]], off = length * 0.17;
    for (let r = Math.max(2, Math.min(5, Math.round(Math.log2(length / 0.03)))); r > 0; r--, off *= 0.52) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i++) {
        const [x0, y0] = points[i - 1], [x1, y1] = points[i], l = Math.hypot(x1 - x0, y1 - y0) || 1, d = spread(off);
        next.push([(x0 + x1) / 2 - ((y1 - y0) / l) * d, (y0 + y1) / 2 + ((x1 - x0) / l) * d], points[i]);
      }
      points = next;
    }
    const n = points.length - 1;
    this.line(points.map(([x, y], i) => [x, y, width * Math.min(1, 0.2 + (i / n) * 5) * (1 - i / n) ** 0.65 * rand(1.35, 0.5)]));
    if (fork < 0.05) return;
    for (let i = 1; i < n; i++) {
      if (Math.random() > fork) continue;
      const [x, y] = points[i], left = length * (1 - i / n), size = left * rand(0.6, 0.25);
      const angle = Math.atan2(points[i + 1][1] - points[i - 1][1], points[i + 1][0] - points[i - 1][0]) + (Math.random() < 0.5 ? -1 : 1) * rand(1.1, 0.35);
      if (size > 0.02) this.bolt(x, y, x + Math.cos(angle) * size, y + Math.sin(angle) * size, width * 0.55 * (1 - i / n) ** 0.4, fork * 0.3);
    }
  }
}

export class BlackFlash {
  constructor() { this.strokes = new Strokes(); this.reset(); }

  reset() { this.bursts = []; this.trails = new Map(); this.clock = TICK; this.fade = 0; }

  /**
   * 每格呼叫一次。fists、hits 來自 FistWatcher.step()。沒有東西要畫時回傳 null。
   * calm：不震動、不閃；flash：打中瞬間的紅黑衝擊格
   */
  step(dt, { fists, hits }, aspect, { mirror, calm, flash } = {}) {
    const flip = mirror ? -1 : 1;
    const at = (p) => ({ x: (p.x - 0.5) * aspect * flip, y: p.y - 0.5, r: Math.min(0.2, Math.max(0.025, 0.055 * p.scale)) });
    for (const h of hits) this.bursts.push(this.#burst({ ...at(h), dx: h.dx * flip, dy: h.dy, side: h.side, power: h.power }));
    this.bursts = this.bursts.filter((b) => (b.age += dt) < LIFE);

    for (const id of this.trails.keys()) if (!fists.some((f) => f.id === id)) this.trails.delete(id);
    const shown = fists.map((f) => {
      const p = { ...at(f), age: f.age, swing: f.swing }, trail = this.trails.get(f.id) ?? [];
      trail.forEach((q) => { q.age += dt; });
      this.trails.set(f.id, [{ x: p.x, y: p.y, age: 0 }, ...trail.filter((q) => q.age < 0.2)]);
      return { ...p, trail: this.trails.get(f.id) };
    });
    this.fade = Math.min(1, Math.max(0, this.fade + (fists.length ? dt / 0.12 : -dt / 0.2)));
    if (!shown.length && !this.bursts.length) { this.clock = TICK; return null; } // 下次一出現就馬上畫

    this.clock += dt;
    if (this.clock >= TICK || shown.some((f) => f.swing) || hits.length) {
      this.clock = 0;
      this.seed = Math.random() * 100;
      this.jolt = [spread(1), spread(1)];
      this.strokes.count = 0;
      shown.forEach((f) => this.#charge(f));
      this.bursts.forEach((b) => this.#blast(b));
    }

    const last = this.bursts.at(-1), a = last?.age ?? 9, power = last ? 0.6 + 0.4 * last.power : 0, fall = (k) => power * Math.exp(-a * k);
    const lit = shown.length ? Math.max(0, 1 - Math.min(...shown.map((f) => f.age)) / 0.25) : 0; // 剛握拳那一下
    const shake = calm ? 0 : 0.022 * fall(7) + 0.004 * lit, zoom = calm ? 1 : 1 + 0.07 * fall(8) + shake * 2.2;
    return {
      strokes: this.strokes, seed: this.seed,
      hot: Math.max(Math.exp(-a * 9), lit * 0.6),
      shock: [last?.x ?? 0, last?.y ?? 0, 1.7 * (1 - Math.exp(-a * 4.5)), calm ? 0 : 0.075 * fall(5)],
      cam: [(this.jolt[0] * shake) / aspect, this.jolt[1] * shake, zoom],
      ink: flash && !calm && a < 0.13 ? power * Math.min(1, (0.13 - a) / 0.05) : 0,
      lines: calm ? 0 : fall(6),
      dread: 0.85 * fall(2.6),
      aura: [0, 1].map((i) => (shown[i] ? [shown[i].x, shown[i].y, shown[i].r * (shown[i].swing ? 3.4 : 2.5), 0.62 * this.fade] : [0, 0, 1, 0])),
    };
  }

  #burst(hit) {
    const bias = Math.atan2(hit.dy, hit.dx), count = 11 + Math.round(4 * hit.power);
    return {
      ...hit, age: 0,
      // 往揮拳的方向炸得比較遠；正面打向鏡頭時則四面八方
      arms: Array.from({ length: count }, (_, i) => {
        const angle = ((i + rand(0.8)) / count) * Math.PI * 2;
        return { angle, length: rand(0.75, 0.35) * (1 + 0.8 * hit.side * Math.cos(angle - bias)) * (0.75 + 0.4 * hit.power), life: rand(1, 0.45) };
      }),
      shards: Array.from({ length: 46 }, () => {
        const angle = rand(Math.PI * 2), v = rand(2.4, 0.5);
        return { x: hit.x, y: hit.y, vx: Math.cos(angle) * v + hit.dx * hit.side, vy: Math.sin(angle) * v + hit.dy * hit.side, size: rand(0.009, 0.003), life: rand(0.9, 0.3) };
      }),
    };
  }

  /** 蓄力：電弧沿著拳頭亂竄，偶爾往外噴；揮拳時往後拖出殘影 */
  #charge({ x, y, r, age, swing, trail }) {
    const s = this.strokes, fresh = Math.max(0, 1 - age / 0.3), k = r * (0.4 + 0.6 * this.fade); // 剛握拳時由細變粗
    for (let i = 0; i < 4 + 5 * fresh; i++) {
      const a = rand(Math.PI * 2), b = a + (Math.random() < 0.5 ? -1 : 1) * rand(1.9, 0.8), near = r * rand(1.1, 0.6), far = r * rand(1.75, 1.05);
      s.bolt(x + Math.cos(a) * near, y + Math.sin(a) * near, x + Math.cos(b) * far, y + Math.sin(b) * far, k * 0.075, 0.3);
    }
    for (let i = 0; i < 2 + 6 * fresh + (swing ? 3 : 0); i++) {
      const a = rand(Math.PI * 2), far = r * (rand(2.5, 1.5) + 1.8 * fresh);
      s.bolt(x + Math.cos(a) * r * 0.8, y + Math.sin(a) * r * 0.8, x + Math.cos(a) * far, y + Math.sin(a) * far, k * 0.08, 0.35);
    }
    const tail = trail.at(-1), run = Math.hypot(tail.x - x, tail.y - y);
    if (run < r * 0.9 || !(swing || this.bursts.some((b) => b.age < 0.15))) return; // 收拳時不拖殘影
    for (let i = 0; i < 6; i++) {
      const o = [spread(r * 0.75), spread(r * 0.75)];
      const path = trail.map((p, k) => [p.x + o[0] + spread(r * 0.16), p.y + o[1] + spread(r * 0.16), r * 0.11 * Math.min(1, 0.15 + k * 0.4) * (1 - k / trail.length) ** 0.7 * rand(1.3, 0.5)]);
      s.line(path);
      s.bolt(x + o[0], y + o[1], tail.x + o[0] * 1.6, tail.y + o[1] * 1.6, r * 0.085, 0.25);
    }
  }

  #blast({ x, y, r, age, arms, shards, power }) {
    const s = this.strokes, grow = Math.min(1, 0.35 + age / 0.06), core = Math.max(0, 1 - age / 0.4);
    for (const { angle, length, life } of arms) {
      const left = 1 - age / (life * 0.8);
      if (left <= 0) continue;
      const a = angle + spread(0.12), from = r * 0.4 + length * 0.55 * (1 - left) ** 2, to = r * 0.4 + length * grow;
      s.bolt(x + Math.cos(a) * from, y + Math.sin(a) * from, x + Math.cos(a) * to, y + Math.sin(a) * to, (0.007 + 0.006 * power) * left ** 0.5, 0.42 * left);
    }
    // 拳頭上的黑色爆點
    for (let i = 0; i < 16 * core; i++) {
      const a = rand(Math.PI * 2), far = r * rand(2.6, 1.1) * (0.6 + 0.4 * core);
      s.bolt(x, y, x + Math.cos(a) * far, y + Math.sin(a) * far, r * 0.2 * core, 0.12);
    }
    for (const p of shards) {
      const t = Math.min(age, p.life), go = (1 - Math.exp(-4 * t)) / 4, back = Math.max(0, go - 0.02), left = 1 - age / p.life;
      if (left > 0) s.line([[p.x + p.vx * back, p.y + p.vy * back, 0], [p.x + p.vx * (go + back) / 2, p.y + p.vy * (go + back) / 2, p.size * left], [p.x + p.vx * go, p.y + p.vy * go, 0]]);
    }
  }
}

const VERT = `#version 300 es
in vec2 aP, aN; in float aS; uniform vec4 uCam; uniform vec2 uWide; out float side;
void main(){
  vec2 n = aN*uWide.x + aN/max(length(aN),1e-5)*uWide.y*min(1.,length(aN)*400.);
  vec2 q = (aP+n*aS - uCam.xy*vec2(uCam.w,1))*uCam.z;
  gl_Position = vec4(q.x*2./uCam.w, -q.y*2., 0, 1); side = aS;
}`;
const FRAG = `#version 300 es
precision highp float; in float side; out vec4 o; uniform int uPass; uniform float uHot;
void main(){
  float d = abs(side);
  if(uPass==0){ float a = pow(1.-d,2.4)*.8; o = vec4(vec3(1.,.02,.05)*a, a*.6); }       // 紅光
  else if(uPass==1) o = vec4(mix(vec3(.93,.03,.07), vec3(1.,.86,.80), uHot*.85),1);       // 紅邊，剛炸開時燒到發白
  else o = vec4(vec3(.008,.004,.008),1);                                                  // 黑芯
}`;

export class BlackFlashView {
  constructor(gl) {
    this.gl = gl;
    const id = this.id = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(id, s);
    }
    gl.linkProgram(id);
    this.at = Object.fromEntries(['uCam', 'uWide', 'uPass', 'uHot'].map((n) => [n, gl.getUniformLocation(id, n)]));
    this.vao = gl.createVertexArray();
    this.buffer = gl.createBuffer();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, MAX * FLOATS * 4, gl.DYNAMIC_DRAW);
    [['aP', 2, 0], ['aN', 2, 8], ['aS', 1, 16]].forEach(([name, size, offset]) => {
      const l = gl.getAttribLocation(id, name);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, FLOATS * 4, offset);
    });
  }

  draw({ strokes, cam, hot }, aspect) {
    const { gl, at } = this;
    gl.useProgram(this.id);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, strokes.data, 0, strokes.count * FLOATS);
    gl.uniform4f(at.uCam, ...cam, aspect);
    gl.uniform1f(at.uHot, hot);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // 依序畫光暈、紅邊、黑芯，交錯的閃電才會融成一片；每組是 [倍率, 固定加寬]
    [[2.6, 0.02], [1.25, 0.0032], [1, 0]].forEach((wide, i) => {
      gl.uniform1i(at.uPass, i);
      gl.uniform2f(at.uWide, ...wide);
      gl.drawArrays(gl.TRIANGLES, 0, strokes.count);
    });
    gl.disable(gl.BLEND);
  }
}
