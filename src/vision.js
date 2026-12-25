import { FilesetResolver, HandLandmarker, ImageSegmenter } from '../vendor/mediapipe/vision_bundle.js';

const url = (p) => new URL(`../vendor/${p}`, import.meta.url).href;

async function create(Task, fileset, options) {
  const wanted = new URLSearchParams(location.search).get('delegate') === 'cpu' ? ['CPU'] : ['GPU', 'CPU'];
  let error;
  for (const delegate of wanted) {
    try {
      return await Task.createFromOptions(fileset, {
        ...options, baseOptions: { ...options.baseOptions, delegate }, runningMode: 'VIDEO',
      });
    } catch (e) { error = e; }
  }
  throw error;
}

export class Vision {
  static async load() {
    const fileset = await FilesetResolver.forVisionTasks(url('mediapipe/wasm'));
    const v = new Vision();
    v.hands = await create(HandLandmarker, fileset, {
      baseOptions: { modelAssetPath: url('models/hand_landmarker.task') },
      numHands: 2, minHandDetectionConfidence: 0.5, minTrackingConfidence: 0.4,
    });
    v.segmenter = await create(ImageSegmenter, fileset, {
      baseOptions: { modelAssetPath: url('models/selfie_segmenter.tflite') },
      outputConfidenceMasks: true, outputCategoryMask: false,
    });
    v.lastTime = 0;
    return v;
  }

  #time() {
    // MediaPipe 要求時間戳嚴格遞增
    return (this.lastTime = Math.max(performance.now(), this.lastTime + 1));
  }

  detectHands(video) {
    const r = this.hands.detectForVideo(video, this.#time());
    return r.landmarks.map((points, i) => ({ id: r.handedness[i]?.[0]?.categoryName ?? String(i), points, world: r.worldLandmarks[i] }));
  }

  /** 回傳 { data: Uint8Array, width, height }，255 = 人 */
  segment(video) {
    let mask = null;
    this.segmenter.segmentForVideo(video, this.#time(), (r) => {
      const m = r.confidenceMasks[0], src = m.getAsFloat32Array();
      const data = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i++) data[i] = src[i] * 255;
      mask = { data, width: m.width, height: m.height };
    });
    return mask;
  }
}
