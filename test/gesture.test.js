import test from 'node:test';
import assert from 'node:assert/strict';
import { SnapDetector, SnapWatcher } from '../src/gesture.js';

// 直立的手，掌長 0.2。只有拇指尖(4)和中指尖(12)會動，座標已含 aspect=1
function hand(thumb, middle) {
  const p = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.6, z: 0 }));
  p[0] = { x: 0.5, y: 0.8, z: 0 };
  p[5] = { x: 0.45, y: 0.6, z: 0 }; p[9] = { x: 0.5, y: 0.6, z: 0 }; p[17] = { x: 0.58, y: 0.62, z: 0 };
  p[4] = { ...thumb, z: 0 }; p[12] = { ...middle, z: 0 };
  return p;
}
const PINCH = hand({ x: 0.42, y: 0.52 }, { x: 0.44, y: 0.5 });
const SNAPPED = hand({ x: 0.38, y: 0.54 }, { x: 0.48, y: 0.7 });
const OPEN = hand({ x: 0.34, y: 0.6 }, { x: 0.5, y: 0.38 });
const FIST = hand({ x: 0.45, y: 0.66 }, { x: 0.49, y: 0.69 });

function run(frames, sensitivity = 0.5, step = 33) {
  const d = new SnapDetector(sensitivity);
  return frames.filter((f, i) => d.update(f, 1, i * step).snapped).length;
}

test('捏住再彈下去會觸發一次', () => assert.equal(run([PINCH, PINCH, PINCH, SNAPPED, SNAPPED, SNAPPED]), 1));
test('手因動作太快追丟幾格仍會觸發', () => assert.equal(run([PINCH, PINCH, null, null, SNAPPED]), 1));
test('捏住後張開手不會觸發', () => assert.equal(run([PINCH, PINCH, PINCH, OPEN, OPEN], 1), 0));
test('張開手、握拳不會觸發', () => assert.equal(run([OPEN, OPEN, FIST, FIST, OPEN, FIST], 1), 0));
test('捏住後太久才放下不會觸發', () => assert.equal(run([PINCH, PINCH, ...Array(15).fill(null), SNAPPED], 1), 0));
test('只有一格捏住視為雜訊', () => assert.equal(run([OPEN, PINCH, SNAPPED]), 0));
test('連彈兩次觸發兩次', () => assert.equal(run([PINCH, PINCH, SNAPPED, PINCH, PINCH, SNAPPED]), 2));
test('握拳轉比讚不會觸發', () => {
  const thumbsUp = hand({ x: 0.4, y: 0.5 }, { x: 0.5, y: 0.67 });
  const fist = hand({ x: 0.47, y: 0.63 }, { x: 0.49, y: 0.64 });
  assert.equal(run([fist, fist, fist, thumbsUp, thumbsUp], 1), 0);
});
test('左右手同時入鏡時，任一手彈指都會觸發並回報位置', () => {
  const w = new SnapWatcher();
  const step = (right, i) => w.update([{ id: 'Left', points: OPEN }, { id: 'Right', points: right }], 1, i * 33, 0.5);
  assert.equal(step(PINCH, 0).state, 'seen');
  assert.equal(step(PINCH, 1).state, 'ready');
  const { snapped } = step(SNAPPED, 2);
  assert.deepEqual([snapped.x, snapped.y], [0.5, 0.6]);
  assert.equal(w.update([], 1, 99, 0.5).state, 'none');
});
test('電腦較慢、每 0.25 秒才取樣一次也偵測得到', () => assert.equal(run([PINCH, PINCH, null, SNAPPED], 0.5, 200) + run([PINCH, PINCH, SNAPPED], 0.5, 250), 2));
