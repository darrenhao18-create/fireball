import test from 'node:test';
import assert from 'node:assert/strict';
import { Background, addHands, changed, fillBody, merge } from '../src/background.js';

const W = 640, H = 360;
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 10;

/** 有漸層的房間；shapes: [x0, y0, x1, y1, [r,g,b]]；gain 模擬自動曝光；shift 模擬鏡頭移動 */
function room(shapes = [], gain = 1, shift = 0) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x + shift, stripe = Math.floor(u / 40) % 2 && Math.floor(y / 40) % 2 ? 70 : 0;
    let c = [90 + stripe + u / 16, 100 + stripe, 80 + stripe + y / 8];
    for (const [x0, y0, x1, y1, color] of shapes) if (x >= x0 && x < x1 && y >= y0 && y < y1) c = color;
    for (let k = 0; k < 3; k++) data[(y * W + x) * 4 + k] = c[k] * gain + noise();
    data[(y * W + x) * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}
function mask(...boxes) {
  const m = { data: new Uint8Array(W * H), width: W, height: H };
  for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) m.data.fill(255, y * W + x0, y * W + x1);
  return m;
}
const at = (m, x, y) => m.data[y * W + x];
const BODY = [250, 120, 400, 360, [30, 30, 35]], ARM = [420, 180, 560, 215, [205, 150, 125]];

function captured() {
  const b = new Background();
  b.capture('begin', room([BODY]));
  b.capture('middle', room());
  assert.equal(b.capture('finish', room(), mask()).ok, true);
  return b;
}

test('模型漏掉的手臂會用背景差異補回來', () => {
  const m = mask([250, 120, 400, 360]);
  captured().refine(room([BODY, ARM]), m);
  assert.ok(at(m, 490, 197) > 200);
  assert.ok(at(m, 320, 250) > 200);
  assert.ok(at(m, 100, 60) < 30);
});
test('被誤認成人的家具會排除', () => {
  const m = mask([250, 120, 400, 360], [0, 200, 120, 360]);
  captured().refine(room([BODY]), m);
  assert.ok(at(m, 50, 300) < 30);
  assert.ok(at(m, 320, 250) > 200);
});
test('鏡頭自動變亮時不會把整面牆當成人', () => {
  const m = mask([250, 120, 400, 360]), r = captured().refine(room([BODY], 1.25), m);
  assert.ok(Math.abs(r.gain[1] - 1.25) < 0.06, String(r.gain));
  assert.ok(at(m, 100, 60) < 30);
});
test('鏡頭移動會被發現', () => assert.equal(captured().refine(room([BODY], 1, 40), mask([250, 120, 400, 360])).moved, true));

test('家具被誤認成人也能擷取背景', () => {
  const b = new Background();
  b.capture('begin', room([BODY])); b.capture('middle', room());
  const v = b.capture('finish', room(), mask([0, 200, 120, 360]));
  assert.equal(v.ok, true);
  assert.match(v.text, /回來彈指/);
});
test('人還在走動時第一次會拒絕，連續第二次才放行', () => {
  const b = new Background(), go = () => {
    b.capture('begin', room([BODY])); b.capture('middle', room([BODY]));
    return b.capture('finish', room([[300, 120, 450, 360, [30, 30, 35]]]), mask([300, 120, 450, 360])).ok;
  };
  assert.equal(go(), false);
  assert.equal(b.clean, undefined);
  assert.equal(go(), true);
});
test('只有雜訊和亮度變化不算有動', () => assert.ok(changed(room(), room([], 1.2)) < 0.002));
test('手和前臂會補進遮罩', () => {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.4 }));
  points[0] = { x: 0.5, y: 0.5 };
  const m = mask();
  addHands(m, [{ points }]);
  assert.equal(at(m, 320, 150), 255);
  assert.equal(at(m, 320, 250), 255);
  assert.equal(at(m, 100, 150), 0);
  assert.equal(at(merge(mask(), m), 320, 150), 255);
});
test('學背景時會算出相對於第一張的曝光', () => {
  const b = new Background(), m = mask([250, 120, 400, 360]);
  assert.deepEqual(b.exposure(room([BODY]), m), [1, 1, 1]);
  assert.ok(Math.abs(b.exposure(room([BODY], 0.8), m)[1] - 0.8) < 0.04);
});
test('身體的空隙會補滿，但半空中的手下面不補', () => {
  const m = mask([250, 120, 400, 180], [250, 230, 400, 260], [500, 100, 560, 160]), out = fillBody(m);
  assert.equal(out[200 * W + 300], 255);
  assert.equal(out[350 * W + 300], 255);
  assert.equal(out[250 * W + 530], 0);
});
test('零星雜訊不會被當成人，手指粗細的東西會保留', () => {
  const m = mask([250, 120, 400, 360]);
  captured().refine(room([BODY, [100, 60, 104, 64, [255, 255, 255]], [500, 100, 512, 170, [205, 150, 125]]]), m);
  assert.ok(at(m, 102, 62) < 60, String(at(m, 102, 62)));
  assert.ok(at(m, 506, 135) > 200);
});
