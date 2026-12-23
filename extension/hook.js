// 在會議網頁本身的環境執行：攔下 getUserMedia，把攝影機畫面換成處理過的。
// 任何一步失敗都交回原本的畫面，不能讓會議開不了鏡頭。
(() => {
  if (!globalThis.MediaDevices || !globalThis.MediaStreamTrackProcessor || !globalThis.MediaStreamTrackGenerator) return;

  const linked = new Promise((resolve) => {
    addEventListener('message', function receive(e) {
      if (e.source !== window || e.data?.yayin !== 'link') return;
      e.stopImmediatePropagation();
      removeEventListener('message', receive, true);
      resolve({ port: e.ports[0], base: e.data.base });
    }, true);
  });
  let engine;
  const load = () => (engine ??= linked.then(async ({ port, base }) => (await import(`${base}extension/engine.js`)).connect(port)));
  const within = (promise, ms) => Promise.race([promise, new Promise((_, no) => setTimeout(no, ms, new Error('載入逾時')))]);

  const native = MediaDevices.prototype.getUserMedia;
  MediaDevices.prototype.getUserMedia = async function getUserMedia(constraints) {
    const stream = await native.call(this, constraints);
    const track = stream.getVideoTracks()[0];
    if (!track || track.getSettings().displaySurface || constraints?.video?.mandatory?.chromeMediaSource) return stream; // 沒有鏡頭，或是分享螢幕
    try {
      (await within(load(), 4000)).wrap(stream);
    } catch (e) {
      console.warn('[鴉隱] 沒有接上鏡頭，使用原本的畫面', e);
    }
    return stream;
  };

  // 內建的 MediaStream.clone 不會呼叫我們改過的 track.clone，關鏡頭時會漏算
  const cloneStream = MediaStream.prototype.clone;
  MediaStream.prototype.clone = function clone() {
    const tracks = this.getTracks();
    return tracks.some((t) => t.yayin) ? new MediaStream(tracks.map((t) => t.clone())) : cloneStream.call(this);
  };
})();
