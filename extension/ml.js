import { Vision } from '../src/vision.js';
import { Background, addHands } from '../src/background.js';

const loading = Vision.load().then((vision) => {
  // 第一次推論要編譯，先跑一次空白畫面，免得真的彈指時卡住
  const blank = new ImageData(640, 360);
  vision.segment(blank);
  vision.detectHands(blank);
  return vision;
});
loading.catch(() => {});

addEventListener('message', async (e) => {
  const port = e.ports[0];
  if (e.source !== parent || e.data !== 'yayin' || !port) return;
  try {
    const vision = await loading;
    const backgrounds = new Map(); // 每台攝影機各記一張空背景
    port.onmessage = ({ data: { id, camera, buffer, width, height, hands, segment, clean, capture } }) => {
      const answer = { id }, image = new ImageData(new Uint8ClampedArray(buffer), width, height);
      try {
        if (!backgrounds.has(camera)) backgrounds.set(camera, new Background());
        const background = backgrounds.get(camera);
        if (hands) answer.hands = vision.detectHands(image);
        if (segment || capture) answer.mask = vision.segment(image);
        if (capture) answer.verdict = background.capture(capture, image, answer.mask);
        else if (segment && clean) Object.assign(answer, background.refine(image, answer.mask));
        else if (segment) answer.gain = background.exposure(image, answer.mask);
        if (hands && segment && (!clean || answer.moved)) addHands(answer.mask, answer.hands);
      } catch (error) { answer.error = String(error); }
      port.postMessage(answer, answer.mask ? [answer.mask.data.buffer] : []);
    };
    port.postMessage({ ready: true });
  } catch (error) {
    port.postMessage({ failed: String(error) });
  }
});
