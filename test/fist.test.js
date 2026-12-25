import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FistWatcher, grip, isFist, isOpen } from '../src/fist.js';
import { BlackFlash } from '../src/blackflash.js';

// fists.json 是 MediaPipe 辨識 3D 模擬雙手的結果：微開、握拳、雙手比讚
const A = 16 / 9, xyz = ([x, y, z = 0]) => ({ x, y, z });
const { open: OPEN, fists: FISTS, thumbs: THUMBS } = Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL('fists.json', import.meta.url))))
  .map(([k, pair]) => [k, pair.map((h) => ({ points: h.points.map(xyz), world: h.world.map(xyz) }))]));

/** 移動一隻手；zoom > 1 = 往鏡頭靠近 */
const move = (hand, dx, dy = 0, zoom = 1) => {
  const c = hand.points[9];
  return { ...hand, points: hand.points.map((p) => ({ ...p, x: c.x + dx + (p.x - c.x) * zoom, y: c.y + dy + (p.y - c.y) * zoom })) };
};
class Scene {
  constructor(step = 33) { this.w = new FistWatcher(); this.now = 0; this.step = step; this.hits = []; }
  play(ms, hands) {
    for (const end = this.now + ms; this.now < end;) {
      const k = Math.min(1, 1 - (end - this.now - this.step) / ms);
      this.w.update(typeof hands === 'function' ? hands(k) : hands, A, this.now);
      this.hits.push(...this.w.step(this.step / 1000, A, this.now).hits);
      this.now += this.step;
    }
    return this;
  }
  charge() { return this.play(500, OPEN).play(500, FISTS); }
  get state() { return this.w.state(this.now); }
}
const [ONE, TWO] = FISTS;

test('分得出微開、握拳、比讚', () => {
  for (const h of OPEN) { assert.equal(isOpen(grip(h.world)), true); assert.equal(isFist(grip(h.world)), false); }
  for (const h of FISTS) { assert.equal(isOpen(grip(h.world)), false); assert.equal(isFist(grip(h.world)), true); }
  for (const h of THUMBS) assert.equal(isFist(grip(h.world)), false);
});
test('雙手微開再握拳才會蓄力', () => {
  assert.equal(new Scene().play(500, OPEN).state, 'armed');
  assert.equal(new Scene().charge().state, 'charged');
  assert.equal(new Scene().play(1000, FISTS).state, 'none', '一開始就握著');
  assert.equal(new Scene().play(500, OPEN).play(500, THUMBS).w.charged, false, '雙手比讚');
  assert.equal(new Scene().play(500, [OPEN[0]]).play(500, [ONE]).w.charged, false, '只有一隻手');
  assert.equal(new Scene().play(500, OPEN).play(500, [ONE, OPEN[1]]).w.charged, false, '只握一隻');
  assert.equal(new Scene().play(500, OPEN).play(2000, []).play(500, FISTS).w.charged, false, '隔太久');
});
test('握拳時追丟其中一隻也能蓄力', () => assert.equal(new Scene().play(500, OPEN).play(300, [ONE]).w.charged, true));

for (const step of [33, 66, 100]) {
  test(`揮拳打到底時觸發一次（每 ${step} 毫秒辨識一次）`, () => {
    const side = new Scene(step).charge().play(200, (k) => [move(ONE, -0.32 * k), TWO]).play(600, [move(ONE, -0.32), TWO]);
    assert.equal(side.hits.length, 1);
    assert.ok(side.hits[0].dx < -0.9 && side.hits[0].side > 0.9);
    const front = new Scene(step).charge().play(200, (k) => [move(ONE, 0, 0, 1 + 1.6 * k), TWO]).play(600, [move(ONE, 0, 0, 2.6), TWO]);
    assert.equal(front.hits.length, 1);
    assert.ok(front.hits[0].side < 0.5);
  });
}
test('出拳時整段追丟，再看到時還是算', () => {
  const s = new Scene().charge().play(250, [TWO]).play(400, [move(ONE, -0.3), TWO]);
  assert.equal(s.hits.length, 1);
});
test('慢慢移動、把手放下、收拳都不算', () => {
  assert.equal(new Scene().charge().play(1200, (k) => [move(ONE, -0.3 * k), TWO]).hits.length, 0);
  assert.equal(new Scene().charge().play(200, (k) => FISTS.map((h) => move(h, 0, 0.45 * k))).play(500, []).hits.length, 0);
  assert.equal(new Scene().charge().play(200, (k) => [move(ONE, 0, 0, 1 - 0.6 * k), TWO]).play(400, [move(ONE, 0, 0, 0.4), TWO]).hits.length, 0);
});
test('手張開或離開畫面就收掉；蓄力時不會被當成彈指', () => {
  const s = new Scene().charge();
  assert.equal(s.w.blocksSnap(s.now), true);
  assert.equal(s.play(400, OPEN).w.charged, false);
  assert.equal(new Scene().charge().play(1200, []).w.charged, false);
  const idle = new Scene().play(500, OPEN);
  assert.equal(idle.w.blocksSnap(idle.now), false);
});

const view = { flash: true }, fist = { x: 0.6, y: 0.5, scale: 2, id: {}, age: 1, swing: false };
const HIT = { x: 0.7, y: 0.4, scale: 2, dx: 1, dy: 0, side: 1, power: 1 };
test('沒有拳頭時不畫；爆發結束後會停', () => {
  const b = new BlackFlash();
  assert.equal(b.step(0.03, { fists: [], hits: [] }, A, view), null);
  assert.ok(b.step(0.03, { fists: [], hits: [HIT] }, A, view).strokes.count > 0);
  let out, frames = 0;
  do out = b.step(0.03, { fists: [], hits: [] }, A, view); while (out && ++frames < 100);
  assert.ok(frames > 20 && frames < 40, String(frames));
});
test('第一格就有完整的數值，鏡像時換邊', () => {
  const flat = (o) => [o.hot, ...o.shock, ...o.cam, o.ink, o.lines, o.dread, o.seed, ...o.aura.flat()];
  const a = new BlackFlash().step(0.001, { fists: [fist], hits: [HIT] }, A, view), m = new BlackFlash().step(0.001, { fists: [fist], hits: [HIT] }, A, { ...view, mirror: true });
  for (const o of [a, m]) { assert.ok(flat(o).every(Number.isFinite)); assert.ok(o.strokes.data.subarray(0, o.strokes.count * 5).every(Number.isFinite)); }
  assert.ok(Math.abs(a.shock[0] + m.shock[0]) < 1e-9 && a.shock[0] > 0);
});
test('減少動態時不震動也不閃；關掉閃光時沒有衝擊格', () => {
  const calm = new BlackFlash().step(0.01, { fists: [fist], hits: [HIT] }, A, { flash: true, calm: true });
  assert.deepEqual([...calm.cam.map(Math.abs), calm.ink, calm.lines, calm.shock[3]], [0, 0, 1, 0, 0, 0]);
  assert.equal(new BlackFlash().step(0.01, { fists: [fist], hits: [HIT] }, A, { flash: false }).ink, 0);
});
test('連續爆發時不會超出緩衝區', () => {
  const b = new BlackFlash();
  for (let i = 0; i < 40; i++) b.step(0.03, { fists: [fist, { ...fist, id: 2 }].map((f) => ({ ...f, swing: true })), hits: [HIT] }, A, view);
  assert.ok(b.strokes.count * 5 <= b.strokes.data.length);
});
