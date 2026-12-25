// 會議網頁裡的特效引擎。攝影機每來一格就處理一格，不靠 requestAnimationFrame，
// 所以切到別的分頁時，對方看到的畫面也不會停住。
import { Renderer } from '../src/renderer.js';
import { Flock, erosion, look, DURATION, RETURN_SPEED } from '../src/flock.js';
import { SnapWatcher } from '../src/gesture.js';
import { PalmWatcher } from '../src/palm.js';
import { buildItem } from '../src/item.js';
import { FistWatcher } from '../src/fist.js';
import { BlackFlash } from '../src/blackflash.js';
import { Sampler, merge } from '../src/background.js';

const nativeStop = MediaStreamTrack.prototype.stop, nativeClone = MediaStreamTrack.prototype.clone;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 跟擴充功能頁面裡的模型溝通 */
class Model {
  constructor(bridge) {
    const { port1, port2 } = new MessageChannel();
    this.port = port1;
    this.state = 'loading';
    this.waiting = new Map();
    this.sampler = new Sampler();
    this.next = 0;
    this.opened = new Promise((resolve) => {
      port1.onmessage = ({ data }) => {
        if (data.ready || data.failed) {
          this.state = data.ready ? 'ready' : 'failed';
          if (data.failed) console.warn('[鴉隱] 模型載入失敗', data.failed);
          return resolve();
        }
        if (data.error) console.warn('[鴉隱] 辨識失敗', data.error);
        this.waiting.get(data.id)?.(data);
        this.waiting.delete(data.id);
      };
    });
    bridge.postMessage({ type: 'ml', port: port2 }, [port2]);
  }

  get busy() { return this.waiting.size > 0; }

  /** 縮小後送去辨識；逾時回傳空物件，畫面不會因此卡住 */
  async ask(frame, want, timeout = 400) {
    // 要傳像素，不能傳 ImageBitmap：它可能存在顯示卡裡，跨到擴充功能頁面時會變成空白
    const { width, height, data: { buffer } } = this.sampler.take(frame, frame.displayWidth, frame.displayHeight);
    const id = this.next++;
    const answer = new Promise((resolve) => this.waiting.set(id, resolve));
    this.port.postMessage({ id, buffer, width, height, ...want }, [buffer]);
    const result = await Promise.race([answer, wait(timeout)]);
    this.waiting.delete(id);
    return result ?? {};
  }
}

/** 一台攝影機。會議常常重複開同一台（預覽、入場、改解析度），全部共用一份狀態 */
class Camera {
  constructor(app, id) {
    this.app = app;
    this.id = id;
    this.outputs = new Set();
    this.snaps = new SnapWatcher();
    this.palm = new PalmWatcher();
    this.fists = new FistWatcher();
    this.punch = new BlackFlash();
    this.mode = 'visible';
    this.hand = 'none';
    this.t = 0;
    this.count = 0;
    this.readyAt = 0;
  }

  get live() { return this.outputs.size > 0; }

  open(source) {
    if (this.live && this.source.readyState === 'live') {
      // 已經開著：留解析度較高的那一個
      if ((source.getSettings().width ?? 0) > (this.source.getSettings().width ?? 0)) this.#read(source);
      else source.stop();
    } else {
      this.generator = new MediaStreamTrackGenerator({ kind: 'video' });
      this.writer = this.generator.writable.getWriter();
      this.#read(source);
    }
    return this.#publish(nativeClone.call(this.generator));
  }

  #read(source) {
    this.source?.stop();
    this.reader?.cancel().catch(() => {});
    this.source = source;
    this.reader = new MediaStreamTrackProcessor({ track: source, maxBufferSize: 1 }).readable.getReader();
    this.#run(this.reader, this.writer);
  }

  /** 讓輸出的 track 看起來、用起來都像原本的攝影機 */
  #publish(track) {
    const camera = this;
    Object.defineProperties(track, {
      yayin: { value: true },
      label: { get: () => camera.source.label },
      getSettings: { value: () => camera.source.getSettings() },
      getCapabilities: { value: () => camera.source.getCapabilities() },
      getConstraints: { value: () => camera.source.getConstraints() },
      applyConstraints: { value: (c) => camera.source.applyConstraints(c) },
      clone: { value: () => camera.#publish(nativeClone.call(track)) },
      stop: { value: () => { nativeStop.call(track); camera.#release(track); } },
    });
    if (track.readyState === 'live') this.outputs.add(track);
    return track;
  }

  #release(track) {
    if (!this.outputs.delete(track) || this.live) return;
    this.source.stop(); // 沒有人在用了，真的關掉鏡頭（指示燈會熄）
    this.reader.cancel().catch(() => {});
    this.reader = null;
    this.writer.close().catch(() => {});
    this.app.report();
  }

  async #run(reader, writer) {
    while (this.reader === reader) {
      const { value: frame, done } = await reader.read();
      if (done || this.reader !== reader) { frame?.close(); break; }
      let out = frame;
      if (this.app.settings.enabled && !this.broken) {
        try {
          out = await this.#process(frame);
        } catch (e) {
          console.warn('[鴉隱] 特效中斷，改用原本的畫面', e);
          this.broken = true;
          this.mode = 'visible';
          this.app.say('特效發生錯誤，已改回原本的鏡頭畫面。重新整理網頁可以再試。');
          this.app.report();
        }
      } else if (this.mode !== 'visible') this.#finish('visible');
      if (out !== frame) frame.close();
      try { await writer.write(out); } catch { out.close(); break; } // 會議把鏡頭關了
    }
    if (this.reader !== reader) return;
    // 鏡頭被拔掉：讓會議收到 ended
    this.reader = null;
    this.outputs.clear();
    writer.close().catch(() => {});
    this.app.report();
  }

  #fit(frame) {
    const w = frame.displayWidth, h = frame.displayHeight;
    if (!this.renderer) return void (this.renderer = new Renderer(new OffscreenCanvas(w, h)));
    const { width, height } = this.renderer.canvas;
    if (width === w && height === h) return;
    const same = Math.abs(width / height - w / h) < 0.01;
    this.renderer.resize(w, h, same);
    if (!same && this.mode !== 'visible') this.#finish('visible'); // 構圖變了，舊背景對不上
  }

  /** 手上的懸浮物這一格的姿態；沒有就回傳 null */
  #hold(dt) {
    const { item } = this.app;
    if (this.item !== item) { this.item = item; this.renderer.setItem(item?.canvas, item?.size); }
    if (!item || this.mode !== 'visible') this.palm.release(); // 人消失時，手上的東西也收掉
    return this.palm.step(dt);
  }

  /** 黑閃這一格的畫面；沒有就回傳 null */
  #strike(dt) {
    const { settings } = this.app, { width, height } = this.renderer.canvas, aspect = width / height;
    if (this.mode !== 'visible' || !settings.blackflash) this.fists.reset();
    return this.punch.step(dt, this.fists.step(dt, aspect, performance.now()), aspect, { calm, flash: settings.flash ?? !calm });
  }

  /** 回傳要送出去的畫面；沒有特效時直接回傳原本那格，不重畫 */
  async #process(frame) {
    const { model, settings } = this.app;
    if (model.state !== 'ready') return frame;
    this.#fit(frame);
    const { renderer } = this, dt = Math.min(0.25, Math.max(0, (frame.timestamp - (this.last ?? frame.timestamp)) / 1e6));
    this.last = frame.timestamp;

    if (this.captureStep) await this.#capture(frame);
    if (this.wantToggle) await this.#toggle(frame);
    else if (this.mode === 'visible' || this.mode === 'hidden') this.#watch(frame);
    const palm = this.#hold(dt), punch = this.#strike(dt);
    if (this.mode === 'visible' && !palm && !punch) return frame;

    if (this.mode === 'vanishing' && (this.t += dt) >= DURATION) this.#finish('hidden');
    if (this.mode === 'returning' && (this.t -= dt * RETURN_SPEED) <= 0) { this.#finish('visible'); return frame; }
    const active = this.mode === 'vanishing' || this.mode === 'returning';
    const answer = active && erosion(this.t) < 1.35 ? await this.#ask(frame, { segment: true }) : {};
    renderer.setVideo(frame);
    if (answer.mask) this.#useMask(answer);
    if (active) this.flock.update(this.t, this.mode === 'vanishing' ? 1 : -1);
    renderer.draw({ flock: this.flock, birds: active, mirror: false, palm, punch, calm, ...look(this.mode, this.t, settings.flash ?? !calm) });
    // 消失後畫面雖然不動，仍要每格重畫：重複用同一格的話 Chrome 不會送出去，對方會以為斷線
    return new VideoFrame(renderer.canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined, alpha: 'discard' });
  }

  #ask(frame, want, timeout) {
    return this.app.model.ask(frame, { ...want, camera: this.id, clean: this.renderer.captured }, timeout);
  }

  #useMask({ mask, gain }, now = false) {
    // 還沒有乾淨背景時，保留發動當下的範圍（含手和前臂），免得中途漏掉手臂
    this.renderer.setMask(this.renderer.captured ? mask : merge(mask, this.base));
    if (gain) this.renderer.setGain(gain, now);
  }

  /** 看手勢；還沒擷取空背景時順便學背景。不等結果，畫面不會延遲 */
  async #watch(frame) {
    const { model, settings } = this.app;
    if (model.busy) return;
    const visible = this.mode === 'visible', holding = this.app.item && visible, fighting = settings.blackflash && visible;
    const hands = (settings.gesture || holding || fighting) && !this.counting && performance.now() > this.readyAt;
    const segment = !this.renderer.captured && visible && !this.counting && this.count++ % 5 === 0;
    if (!hands) { this.#setHand('none'); this.palm.release(); this.fists.reset(); }
    if (!hands && !segment) return;
    const keep = frame.clone(), aspect = frame.displayWidth / frame.displayHeight, mode = this.mode;
    try {
      const answer = await this.#ask(keep, { hands, segment });
      if (this.mode !== mode || this.wantToggle || this.counting) return;
      if (answer.mask && this.renderer.canvas.width === keep.displayWidth && this.renderer.canvas.height === keep.displayHeight) {
        this.renderer.setVideo(keep);
        this.renderer.setMask(answer.mask);
        this.renderer.learn(answer.gain);
      }
      if (!answer.hands) return;
      const now = performance.now();
      if (holding) this.palm.update(answer.hands, aspect, now);
      if (fighting) this.fists.update(answer.hands, aspect, now);
      const { state, snapped } = this.snaps.update(settings.gesture ? answer.hands : [], aspect, now, settings.sensitivity / 100);
      const fist = this.fists.state(now);
      this.#setHand(fist === 'charged' ? fist : this.palm.open ? 'palm' : state === 'ready' || fist === 'none' ? state : fist);
      if (snapped && !this.fists.blocksSnap(now)) this.toggle([snapped.x, snapped.y]);
    } finally { keep.close(); }
  }

  #setHand(state) {
    if (this.hand === state) return;
    this.hand = state;
    this.app.report();
  }

  toggle(origin = null) {
    if (!this.live || this.counting || (this.mode !== 'visible' && this.mode !== 'hidden')) return;
    this.wantToggle = { origin };
  }

  async #toggle(frame) {
    const { origin } = this.wantToggle, answer = await this.#ask(frame, { segment: true, hands: true }, 1500), { mask } = answer;
    this.wantToggle = null;
    if (!mask && this.mode === 'visible') return this.app.say('電腦忙不過來，請再試一次');
    const { width, height } = this.renderer.canvas;
    const flock = mask && new Flock(mask, width / height, false, origin), found = flock?.coverage > 0.01;
    if (this.mode === 'visible') {
      if (!found) return this.app.say('畫面裡沒看到人');
      this.base = null;
      this.renderer.setVideo(frame);
      this.#useMask(answer, true);
      this.renderer.learn(answer.gain);
      this.renderer.prepare();
      this.flock = flock; this.t = 0; this.mode = 'vanishing';
    } else {
      if (found) this.flock = flock; // 人移動過，烏鴉要飛回現在的位置
      this.t = DURATION; this.mode = 'returning';
    }
    this.base = mask;
    if (answer.moved) this.app.say('鏡頭或燈光好像變了，背景可能對不上，請重新擷取空背景');
    this.hand = 'none';
    this.app.report();
  }

  #finish(mode) {
    if (mode === 'hidden' && !this.renderer.captured && !this.hinted) {
      this.hinted = true;
      this.app.say('有殘影嗎？再彈一次回來，點「鴉隱」圖示按「擷取空背景」，就會消失得很乾淨');
    }
    this.mode = mode;
    this.t = mode === 'hidden' ? DURATION : 0;
    this.readyAt = performance.now() + 500;
    this.snaps.reset();
    this.app.report();
  }

  async startCapture() {
    if (!this.live || this.counting || this.mode !== 'visible') return;
    this.counting = true;
    this.app.report();
    this.captureStep = 'begin';
    for (let n = 5; n > 0; n--) {
      this.app.count(n);
      if (n === 1) this.captureStep = 'middle';
      await wait(1000);
    }
    this.app.count(0);
    this.counting = false;
    this.captureStep = this.live && this.mode === 'visible' ? 'finish' : null;
    this.app.report();
  }

  async #capture(frame) {
    const step = this.captureStep;
    this.captureStep = null;
    const { verdict } = await this.#ask(frame, { capture: step }, 1500);
    if (step !== 'finish') return;
    if (verdict?.ok) {
      this.renderer.setVideo(frame);
      this.renderer.capture();
      this.app.report();
    }
    this.app.say(verdict?.text ?? '電腦忙不過來，背景沒有更新，請再試一次');
  }
}

class App {
  constructor(port) {
    this.port = port;
    this.cameras = new Map();
    this.ready = new Promise((resolve) => {
      port.onmessage = ({ data }) => {
        if (data.type === 'settings') { this.settings = data.settings; this.#makeItem(); this.report(); resolve(this); }
        for (const camera of this.cameras.values()) {
          if (data.type === 'toggle') camera.toggle();
          if (data.type === 'capture') camera.startCapture();
        }
      };
    });
  }

  /** 內容有變才重做；做好之前先沿用舊的 */
  async #makeItem() {
    const { item } = this.settings, key = JSON.stringify(item);
    if (key === this.itemKey) return;
    this.itemKey = key;
    const canvas = await buildItem(item).catch((e) => void console.warn('[鴉隱] 懸浮物做不出來', e));
    if (key === this.itemKey) this.item = canvas ? { canvas, size: item.size } : null;
  }

  say(text) { this.port.postMessage({ type: 'say', text }); }
  count(n) { this.port.postMessage({ type: 'count', n }); }

  report() {
    const camera = [...this.cameras.values()].find((c) => c.live);
    this.port.postMessage({ type: 'status', status: camera
      ? { live: true, model: camera.broken ? 'failed' : this.model.state, mode: camera.mode, hand: camera.hand, captured: !!camera.renderer?.captured, counting: !!camera.counting }
      : { live: false } });
  }

  /** 把 stream 裡的攝影機換成處理過的；關閉功能時完全不碰 */
  wrap(stream) {
    if (!this.settings.enabled) return;
    if (!this.model) {
      this.model = new Model(this.port);
      this.model.opened.then(() => this.report());
    }
    const [source] = stream.getVideoTracks(), id = source.getSettings().deviceId || source.label;
    if (!this.cameras.has(id)) this.cameras.set(id, new Camera(this, id));
    const output = this.cameras.get(id).open(source);
    stream.removeTrack(source);
    stream.addTrack(output);
    this.report();
  }
}

export const connect = (port) => new App(port).ready;
