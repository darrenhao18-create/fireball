import { Vision } from '../src/vision.js';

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
    port.onmessage = ({ data: { id, buffer, width, height, hands, segment } }) => {
      const answer = { id }, image = new ImageData(new Uint8ClampedArray(buffer), width, height);
      try {
        if (hands) answer.hands = vision.detectHands(image);
        if (segment) answer.mask = vision.segment(image);
      } catch (error) { answer.error = String(error); }
      port.postMessage(answer, answer.mask ? [answer.mask.data.buffer] : []);
    };
    port.postMessage({ ready: true });
  } catch (error) {
    port.postMessage({ failed: String(error) });
  }
});
