import { Renderer } from './renderer.js';
import { Flock, erosion, ERODE_START, ERODE_TIME, DURATION } from './flock.js';
import { SnapDetector } from './gesture.js';
import { unlockAudio, playFlock } from './sound.js';

const $ = (id) => document.getElementById(id);
const canvas = $('stage'), video = $('camera');
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const RETURN_SPEED = 1.5; // 回來比消失快一點
const settings = { sensitivity: 50, mirror: true, sound: true, flash: !calm, camera: '' };
try { Object.assign(settings, JSON.parse(localStorage.getItem('yayin'))); } catch { /* 沒有存過就用預設 */ }

let renderer, vision, stream, flock;
let mode = 'idle'; // idle → visible → vanishing → hidden → returning → visible
let t = 0, last = 0, frameId = 0, lastVideoTime = -1, readyAt = 0, counting = false;
const detectors = new Map(); // 左右手各自偵測

/* ---------- 開始畫面 ---------- */

let idle;
function idleScene() {
  const w = Math.round(innerWidth * Math.min(devicePixelRatio, 1.5)), h = Math.round(innerHeight * Math.min(devicePixelRatio, 1.5));
  if (idle && canvas.width === w && canvas.height === h) return idle;
  renderer.resize(w, h);
  const aspect = w / h, n = 96, data = new Uint8Array(n * n);
  const wide = aspect > 1, center = wide ? [0.7, 0.45] : [0.5, 0.3], size = Math.min(0.3, aspect * 0.36);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    if (Math.hypot(((i + 0.5) / n - center[0]) * aspect, (j + 0.5) / n - center[1]) < size * 0.8) data[j * n + i] = 255;
  }
  const f = new Flock({ data, width: n, height: n }, aspect, false, null);
  return (idle = { flock: f, moon: [(center[0] - 0.5) * aspect, center[1] - 0.5], moonSize: size });
}

function drawIdle(dt) {
  const scene = idleScene();
  t = calm ? 1.7 : t + dt * 0.55;
  if (t > DURATION) { t = 0; idle = null; return; }
  scene.flock.update(t, 1);
  renderer.draw({ idle: true, birds: true, flock: scene.flock, moon: scene.moon, moonSize: scene.moonSize });
}

/* ---------- 攝影機 ---------- */

const ERRORS = {
  NotAllowedError: '攝影機被擋住了。請按網址列旁的攝影機圖示改成「允許」，再試一次。',
  NotFoundError: '找不到攝影機，請確認有接上。',
  NotReadableError: '攝影機正被其他程式使用（例如 Teams、Zoom），關掉後再試一次。',
  NO_WEBGL2: '這個瀏覽器不支援 WebGL2，請改用新版的 Chrome、Edge 或 Safari。',
  INSECURE: '攝影機只能在 https 或 localhost 使用，請用 serve.py 開啟。',
};

async function openCamera() {
  if (!navigator.mediaDevices) throw new Error('INSECURE');
  stream?.getTracks().forEach((k) => k.stop());
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  const get = (extra) => navigator.mediaDevices.getUserMedia({ audio: false, video: { ...base, ...extra } });
  try {
    stream = await get(settings.camera ? { deviceId: { exact: settings.camera } } : { facingMode: 'user' });
  } catch (e) {
    if (e.name !== 'OverconstrainedError') throw e;
    settings.camera = ''; // 上次選的攝影機已經拔掉
    stream = await get({ facingMode: 'user' });
  }
  video.srcObject = stream;
  await video.play();
  resetStage();

  const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  const current = stream.getVideoTracks()[0].getSettings().deviceId;
  $('cameraSelect').replaceChildren(...cams.map((d, i) => new Option(d.label || `攝影機 ${i + 1}`, d.deviceId, false, d.deviceId === current)));
}

function resetStage() {
  renderer.resize(video.videoWidth, video.videoHeight);
  mode = 'visible'; t = 0; flock = null; lastVideoTime = -1; frameId = 0;
  detectors.clear();
  updateButton();
}

async function start() {
  const button = $('start');
  button.disabled = true;
  button.textContent = '準備中…';
  $('startError').textContent = '';
  unlockAudio();
  try {
    const loading = vision ? null : import('./vision.js').then((m) => m.Vision.load());
    loading?.catch(() => {}); // 攝影機先失敗時，避免變成未處理的錯誤
    await openCamera();
    if (loading) vision = await loading;
    resetStage();
    document.body.classList.add('live');
    say('把手舉到鏡頭前，彈一下手指', 5000);
  } catch (e) {
    console.error(e);
    stream?.getTracks().forEach((k) => k.stop());
    mode = 'idle'; idle = null; t = 0;
    $('startError').textContent = ERRORS[e.name] ?? ERRORS[e.message] ?? '啟動失敗，請重新整理再試一次。';
  }
  button.disabled = false;
  button.textContent = '開啟攝影機';
}

/* ---------- 特效 ---------- */

function toggle(origin = null) {
  if (counting || (mode !== 'visible' && mode !== 'hidden')) return;
  const aspect = canvas.width / canvas.height;
  renderer.setVideo(video);
  const mask = vision.segment(video);
  renderer.setMask(mask);
  const next = new Flock(mask, aspect, settings.mirror, origin);
  const found = next.coverage > 0.01;
  if (mode === 'visible') {
    if (!found) return say('畫面裡沒看到人');
    renderer.updatePlate();
    flock = next; t = 0; mode = 'vanishing';
  } else {
    if (found) flock = next; // 人移動過，烏鴉要飛回現在的位置
    t = DURATION; mode = 'returning';
  }
  if (settings.sound) playFlock(mode === 'returning');
  updateButton();
}

function finish(next) {
  mode = next;
  readyAt = performance.now() + 500;
  detectors.clear();
  updateButton();
}

function watchHands(now) {
  const aspect = video.videoWidth / video.videoHeight;
  const hands = now < readyAt || counting ? [] : vision.detectHands(video);
  for (const { id } of hands) if (!detectors.has(id)) detectors.set(id, new SnapDetector());
  let pinched = false;
  for (const [id, detector] of detectors) {
    const points = hands.find((h) => h.id === id)?.points ?? null;
    detector.sensitivity = settings.sensitivity / 100;
    const r = detector.update(points, aspect, now);
    pinched ||= r.pinched;
    if (points) detector.at = points[9];
    if (r.snapped) {
      const { x, y } = detector.at;
      toggle([settings.mirror ? 1 - x : x, y]);
      break;
    }
  }
  $('hand').dataset.state = pinched ? 'ready' : hands.length ? 'seen' : 'none';
  $('hand').textContent = pinched ? '準備好了，彈！' : hands.length ? '看到手了' : '沒看到手';
}

function onVideoFrame(now) {
  renderer.setVideo(video);
  const eroding = erosion(t) < 1.35;
  if ((mode === 'vanishing' || mode === 'returning') && eroding) {
    renderer.setMask(vision.segment(video));
  } else if (mode === 'visible' && frameId++ % 5 === 0) {
    renderer.setMask(vision.segment(video));
    renderer.updatePlate(); // 趁人還在，慢慢記住背景
  }
  if (mode === 'visible' || mode === 'hidden') watchHands(now);
}

function drawLive(dt) {
  if (mode === 'vanishing' && (t += dt) >= DURATION) { t = DURATION; finish('hidden'); }
  if (mode === 'returning' && (t -= dt * RETURN_SPEED) <= 0) { t = 0; finish('visible'); }
  const active = mode === 'vanishing' || mode === 'returning';
  if (active) flock.update(t, mode === 'vanishing' ? 1 : -1);
  const end = ERODE_START + ERODE_TIME;
  renderer.draw({
    flock, birds: active, mirror: settings.mirror,
    erosion: mode === 'visible' ? -1 : erosion(t) + Math.max(0, t - end) * 8,
    plateMix: mode === 'visible' ? 0 : smooth(end - 0.1, end + 0.4, t),
    grade: mode === 'visible' ? 0 : smooth(0, 0.2, t) * (1 - smooth(2.6, 4.3, t)),
    flash: active && settings.flash ? smooth(0, 0.04, t) * (1 - smooth(0.24, 0.32, t)) * (mode === 'returning' ? 0.6 : 1) : 0,
  });
}

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (mode === 'idle') return drawIdle(dt);
  if (video.readyState < 2) return;
  // 手機轉向時影片尺寸會變
  if (video.videoWidth !== canvas.width || video.videoHeight !== canvas.height) resetStage();
  if (vision && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    onVideoFrame(performance.now());
  }
  drawLive(dt);
}

/* ---------- 擷取空背景 ---------- */

async function captureBackground() {
  if (counting || mode !== 'visible') return;
  counting = true;
  updateButton();
  const box = $('countdown');
  box.hidden = false;
  for (let n = 5; n > 0; n--) {
    box.firstElementChild.textContent = n;
    await new Promise((r) => setTimeout(r, 1000));
  }
  box.hidden = true;
  counting = false;
  updateButton();
  if (mode !== 'visible') return; // 倒數途中換了攝影機以外的狀態
  const mask = vision.segment(video);
  const seen = mask.data.reduce((n, v) => n + (v > 140), 0) / mask.data.length;
  if (seen > 0.02) return say('還看得到人，背景沒有更新。請完全離開畫面再試一次', 5000);
  renderer.setVideo(video);
  renderer.updatePlate(true);
  say('背景記好了，回來彈指吧');
}

/* ---------- 介面 ---------- */

let toastTimer;
function say(text, ms = 3000) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms);
}

function updateButton() {
  const away = mode === 'hidden' || mode === 'returning';
  $('toggle').textContent = away ? '出現' : '消失';
  $('toggle').disabled = counting || mode === 'vanishing' || mode === 'returning';
  $('background').disabled = counting || mode !== 'visible';
}

let quietTimer;
function wake() {
  document.body.classList.remove('quiet');
  clearTimeout(quietTimer);
  quietTimer = setTimeout(() => {
    if (!$('settings').open && !document.querySelector('#bar :focus-visible')) document.body.classList.add('quiet');
  }, 3500);
}
for (const e of ['pointermove', 'pointerdown', 'keydown']) addEventListener(e, wake);

function save() { localStorage.setItem('yayin', JSON.stringify(settings)); }
$('sensitivity').value = settings.sensitivity;
$('sensitivity').addEventListener('input', (e) => { settings.sensitivity = +e.target.value; save(); });
for (const key of ['mirror', 'sound', 'flash']) {
  $(key).checked = settings[key];
  $(key).addEventListener('change', (e) => { settings[key] = e.target.checked; save(); });
}
$('cameraSelect').addEventListener('change', async (e) => {
  settings.camera = e.target.value;
  save();
  try { await openCamera(); } catch (err) { say(ERRORS[err.name] ?? '這台攝影機打不開', 5000); }
});

$('start').addEventListener('click', start);
$('toggle').addEventListener('click', () => toggle());
$('background').addEventListener('click', captureBackground);
$('openSettings').addEventListener('click', () => $('settings').showModal());
$('settings').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || mode === 'idle' || !vision || $('settings').open || e.target.closest?.('button')) return;
  e.preventDefault();
  if (!e.repeat) toggle();
});

try {
  renderer = new Renderer(canvas);
  requestAnimationFrame(loop);
} catch (e) {
  console.error(e);
  $('startError').textContent = ERRORS[e.message] ?? '畫面初始化失敗，請換瀏覽器試試。';
  $('start').disabled = true;
}
if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('sw.js');
