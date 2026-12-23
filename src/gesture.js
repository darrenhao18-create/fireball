// 彈指偵測：純函式邏輯，不碰攝影機，方便單獨測試。
//
// 彈指 = 拇指尖和中指尖先捏住，接著中指很快滑開並「打進掌心」。
// 單純把手指放開時，中指會離掌心更遠，所以用這點區分兩者。

const THUMB_TIP = 4, INDEX_MCP = 5, MIDDLE_MCP = 9, MIDDLE_TIP = 12, WRIST = 0, PINKY_MCP = 17;

function dist(a, b, aspect) {
  // MediaPipe 的 x、z 以畫面寬度為單位，y 以高度為單位，換算成同一尺度
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y, ((a.z || 0) - (b.z || 0)) * aspect * 0.5);
}

export function measure(lm, aspect) {
  const size = Math.max(dist(lm[WRIST], lm[MIDDLE_MCP], aspect), dist(lm[INDEX_MCP], lm[PINKY_MCP], aspect) * 1.2, 1e-4);
  return {
    pinch: dist(lm[THUMB_TIP], lm[MIDDLE_TIP], aspect) / size,
    curl: dist(lm[WRIST], lm[MIDDLE_TIP], aspect) / size,
  };
}

export class SnapDetector {
  /** sensitivity 0~1，越大越容易觸發 */
  constructor(sensitivity = 0.5) {
    this.sensitivity = sensitivity;
    this.reset();
  }

  reset() {
    this.contact = null;
    this.contactFrames = 0;
  }

  /** 每個影格餵一次；沒看到手時 landmarks 傳 null。回傳 { snapped, pinched } */
  update(landmarks, aspect, now) {
    const s = this.sensitivity;
    // 電腦慢、取樣較疏時，把等待時間放寬一格
    const windowMs = 200 + 160 * s + Math.min(250, now - (this.lastUpdate ?? now));
    this.lastUpdate = now;
    if (this.contact && now - this.contact.t > windowMs) this.reset();
    if (!landmarks) return { snapped: false, pinched: false }; // 動作太快時手會短暫追丟，保留狀態

    const m = measure(landmarks, aspect);
    // 握拳時拇指也會碰到中指，但中指是縮著的（實測 curl 約 0.7~0.8），不算準備彈指
    if (m.pinch < 0.3 + 0.16 * s && m.curl > 0.95) {
      this.contactFrames++;
      // 捏住期間取最伸直的 curl，當作彈下去之前的基準
      const curl = this.contact ? Math.max(m.curl, this.contact.curl * 0.98) : m.curl;
      this.contact = { t: now, curl };
      return { snapped: false, pinched: this.contactFrames >= 2 };
    }
    if (this.contact && this.contactFrames >= 2) {
      const dropped = this.contact.curl - m.curl;
      if (m.pinch > 0.62 - 0.2 * s && dropped > 0.3 - 0.2 * s) {
        this.reset();
        return { snapped: true, pinched: false };
      }
    }
    return { snapped: false, pinched: false };
  }
}

/** 左右手各用一個偵測器；網頁版和擴充功能共用 */
export class SnapWatcher {
  constructor() { this.detectors = new Map(); }

  reset() { this.detectors.clear(); }

  /** hands: [{ id, points }]。回傳 { state: 'none'|'seen'|'ready', snapped: 彈指位置或 null } */
  update(hands, aspect, now, sensitivity) {
    for (const { id } of hands) if (!this.detectors.has(id)) this.detectors.set(id, new SnapDetector());
    let pinched = false;
    for (const [id, detector] of this.detectors) {
      const points = hands.find((h) => h.id === id)?.points ?? null;
      detector.sensitivity = sensitivity;
      const r = detector.update(points, aspect, now);
      pinched ||= r.pinched;
      if (r.snapped) return { state: 'seen', snapped: points[MIDDLE_MCP] };
    }
    return { state: pinched ? 'ready' : hands.length ? 'seen' : 'none', snapped: null };
  }
}
