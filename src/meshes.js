// 程式產生的模型。頂點格式：x, y, z, wing(1=翅膀), shade
// 單位：半個翼展 = 1；x 是翅膀方向，y 朝前，z 朝背部。

function builder() {
  const v = [];
  const tri = (...p) => p.forEach((q) => v.push(...q));
  /** 一根羽毛：從 (x,y) 往 angle 方向長出 len */
  const feather = (x, y, z, angle, len, width, wing, shade, mirror = 1) => {
    const dx = Math.sin(angle), dy = Math.cos(angle);
    const prof = [[0, 0.45], [0.35, 1], [0.75, 0.95], [0.93, 0.55], [1, 0]];
    const at = (t, w, side) => [
      (x + dx * len * t - dy * w * side) * mirror, y + dy * len * t + dx * w * side, z, wing, shade + side * 0.12,
    ];
    for (let i = 1; i < prof.length; i++) {
      const [t0, w0] = prof[i - 1], [t1, w1] = prof[i];
      const a = at(t0, w0 * width, -1), b = at(t0, w0 * width, 1), c = at(t1, w1 * width, -1), d = at(t1, w1 * width, 1);
      tri(a, b, c, b, d, c);
    }
  };
  return { v, tri, feather };
}

export function crowMesh() {
  const { v, tri, feather } = builder();
  // 身體：沿 y 軸的旋轉體，尾根 → 胸 → 頭 → 喙
  const rings = [[-0.36, 0.025], [-0.24, 0.07], [-0.06, 0.115], [0.12, 0.12], [0.25, 0.08], [0.33, 0.082], [0.41, 0.062], [0.45, 0.028], [0.56, 0.002]];
  const N = 8, ring = ([y, r], i) => {
    const a = (i / N) * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r * 0.9, 0, 0.25 + 0.3 * Math.sin(a)];
  };
  for (let k = 1; k < rings.length; k++) for (let i = 0; i < N; i++) {
    const a = ring(rings[k - 1], i), b = ring(rings[k - 1], i + 1), c = ring(rings[k], i), d = ring(rings[k], i + 1);
    tri(a, b, c, b, d, c);
  }
  for (let i = -2; i <= 2; i++) feather(i * 0.012, -0.28, 0.01, Math.PI + i * 0.13, 0.36 - Math.abs(i) * 0.02, 0.035, 0, 0.3);

  for (const side of [1, -1]) {
    // 覆羽：翅膀前緣的實心部分
    const p = (x, y, s) => [x * side, y, 0.03, 1, s];
    const lead = [[0.05, 0.17], [0.24, 0.24], [0.44, 0.27], [0.6, 0.2]], trail = [[0.05, -0.08], [0.24, -0.05], [0.44, 0.0], [0.62, 0.12]];
    for (let i = 1; i < lead.length; i++) {
      const a = p(...lead[i - 1], 0.6), b = p(...trail[i - 1], 0.3), c = p(...lead[i], 0.6), d = p(...trail[i], 0.3);
      tri(a, b, c, b, d, c);
    }
    // 次級飛羽 7 根、初級飛羽 8 根（翼尖像手指張開）
    for (let i = 0; i < 7; i++) feather(0.08 + i * 0.055, 0.04, 0.02, Math.PI - 0.05 - i * 0.05, 0.33 + i * 0.012, 0.034, 1, 0.25 + (i % 2) * 0.15, side);
    for (let i = 0; i < 8; i++) {
      const t = i / 7;
      feather(0.44 + t * 0.12, 0.1 + t * 0.07, 0.02, Math.PI - 0.4 - t * 1.05, 0.4 + 0.1 * Math.sin(t * 2.6), 0.032, 1, 0.25 + (i % 2) * 0.15, side);
    }
  }
  return new Float32Array(v);
}

export function featherMesh() {
  const { v, feather } = builder();
  feather(0, -1, 0, 0, 2, 0.24, 0, 0.35);
  feather(0, -1.35, 0, 0, 1.2, 0.025, 0, 0.6);
  return new Float32Array(v);
}
