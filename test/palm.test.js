import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PalmWatcher, isFlat } from '../src/palm.js';
import { DEFAULT_ITEM, buildItem, opaqueBox, outline, place } from '../src/item.js';

// hands.json 是 MediaPipe 辨識 3D 模擬手的結果
const A = 16 / 9, xyz = ([x, y, z = 0]) => ({ x, y, z });
const HANDS = Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL('hands.json', import.meta.url))))
  .map(([k, list]) => [k, list.map((h) => ({ id: h.id, points: h.points.map(xyz), world: h.world.map(xyz) }))]));
const shift = (hand, dx) => ({ ...hand, points: hand.points.map((p) => ({ ...p, x: p.x + dx })) });
const FLAT = HANDS.flat[0], FIST = HANDS.fist[0];
const follow = (watcher, hand, from, to) => { for (let t = from; t < to; t += 50) watcher.update(hand ? [].concat(hand) : [], A, t); };

test('攤平的手掌會觸發', () => HANDS.flat.forEach((h, i) => assert.equal(isFlat(h, A), true, `第 ${i} 隻`)));
for (const [kind, name] of [['upright', '直立的五'], ['curled', '半握'], ['fist', '握拳'], ['down', '手心朝下']]) {
  test(`${name}不會觸發`, () => HANDS[kind].forEach((h, i) => assert.equal(isFlat(h, A), false, `第 ${i} 隻`)));
}
test('五指併攏（合十）不會觸發', () => {
  for (const hand of HANDS.flat) {
    const w = hand.world.map((p) => ({ ...p })), d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    // 把食指和小指往中間靠，指尖比指根窄
    const move = (1 - 0.75 * d(w[5], w[17]) / d(w[8], w[20])) / 2, tip = w[8], other = w[20];
    const v = { x: other.x - tip.x, y: other.y - tip.y, z: other.z - tip.z };
    for (let k = 1; k <= 3; k++) for (const [i, sign] of [[5 + k, 1], [17 + k, -1]]) for (const c of 'xyz') w[i][c] += sign * v[c] * move * k / 3;
    assert.equal(isFlat({ ...hand, world: w }, A), false);
  }
});
test('沒有 3D 座標時不會出錯', () => assert.equal(isFlat({ id: 'Right', points: FLAT.points }, A), false));

test('要攤平一小段時間才出現，一閃而過不算', () => {
  const w = new PalmWatcher();
  follow(w, FLAT, 0, 100); follow(w, null, 100, 200); follow(w, FLAT, 200, 300);
  assert.equal(w.step(0.05), null);
  follow(w, FLAT, 300, 600);
  assert.ok(w.step(0.05).grow > 0);
});
test('握拳很快收掉；短暫追丟則會撐住', () => {
  const w = new PalmWatcher();
  follow(w, FLAT, 0, 500); follow(w, null, 500, 900);
  assert.equal(w.open, true);
  follow(w, FLAT, 900, 1000);
  const at = FLAT.points[9], own = FIST.points[9];
  const fist = { ...FIST, points: FIST.points.map((p) => ({ ...p, x: p.x + at.x - own.x, y: p.y + at.y - own.y })) };
  follow(w, fist, 1000, 1300);
  assert.equal(w.open, false);
  for (let i = 0; i < 10; i++) w.step(0.05);
  assert.equal(w.step(0.05), null);
});
test('托著東西時不會跳到另一隻手上', () => {
  const w = new PalmWatcher(), other = shift(FLAT, FLAT.points[9].x > 0.5 ? -0.45 : 0.45);
  follow(w, FLAT, 0, 500);
  const { x } = w.target;
  follow(w, other, 500, 1000);
  assert.equal(w.target.x, x);
});

const POSE = { x: 0.6, y: 0.7, scale: 2, grow: 1, time: 0 };
test('懸浮物在手掌上方，鏡像時換邊但大小不變', () => {
  const p = place(POSE, A, 1, 50, false, true), m = place(POSE, A, 1, 50, true, true);
  assert.ok(p.y - p.height / 2 > p.palm);
  assert.ok(Math.abs(p.x + m.x) < 1e-9);
  assert.equal(p.height, m.height);
});
test('手舉太高時縮小，不會超出畫面頂端', () => {
  const p = place({ ...POSE, y: 0.3, scale: 5 }, A, 1, 100, false, true);
  assert.ok(p.y + p.height / 2 <= 1, String(p.y + p.height / 2));
});
test('沒有內容時不顯示', async () => {
  assert.equal(await buildItem(null), null);
  assert.equal(await buildItem(DEFAULT_ITEM), null);
  assert.equal(await buildItem({ ...DEFAULT_ITEM, kind: 'off', text: '有字' }), null);
  assert.equal(await buildItem({ ...DEFAULT_ITEM, text: ' \n ' }), null);
});
test('裁掉圖片的透明邊', () => {
  const data = new Uint8ClampedArray(10 * 8 * 4);
  for (let y = 2; y < 5; y++) for (let x = 3; x < 9; x++) data[(y * 10 + x) * 4 + 3] = 255;
  assert.deepEqual(opaqueBox({ data, width: 10, height: 8 }), { x: 3, y: 2, w: 6, h: 3, solid: false });
  assert.equal(opaqueBox({ data: new Uint8ClampedArray(16), width: 2, height: 2 }), null);
  assert.equal(opaqueBox({ data: new Uint8ClampedArray(16).fill(255), width: 2, height: 2 }).solid, true);
});
test('輪廓圍住圖案，法線朝外，洞也會有邊', () => {
  const n = 40, data = new Uint8ClampedArray(n * n * 4);
  for (let y = 8; y < 32; y++) for (let x = 8; x < 32; x++) {
    if (x >= 16 && x < 24 && y >= 16 && y < 24) continue; // 中間挖洞
    data.set([200, 100, 50, 255], (y * n + x) * 4);
  }
  const edges = outline({ data, width: n, height: n });
  let length = 0, outer = 0, hole = 0;
  for (let i = 0; i < edges.length; i += 11) {
    const [x, y, nx, ny, x2, y2] = edges.subarray(i, i + 11);
    length += Math.hypot(x2 - x, y2 - y) * n / 2;
    if (Math.max(Math.abs(x), Math.abs(y)) > 0.5) { outer++; assert.ok(x * nx + y * ny > 0); } else { hole++; assert.ok(x * nx + y * ny < 0); }
    assert.ok(Math.abs(edges[i + 8] - 200 / 255) < 0.01);
  }
  assert.ok(outer && hole);
  assert.ok(Math.abs(length - (24 + 8) * 4) < 8, String(length));
});
