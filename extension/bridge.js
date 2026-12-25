// 擴充功能端：連接設定、快捷鍵、彈出視窗與會議網頁，並在頁面上顯示倒數和提示。
(() => {
  const DEFAULTS = { enabled: true, gesture: true, sensitivity: 50, flash: null, blackflash: true, item: null };
  const { port1: port, port2 } = new MessageChannel();
  window.postMessage({ yayin: 'link', base: chrome.runtime.getURL('') }, '*', [port2]);

  let status = { live: false };
  const pushSettings = async () => port.postMessage({ type: 'settings', settings: await chrome.storage.local.get(DEFAULTS) });
  pushSettings();

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.shortcut) port.postMessage({ type: 'toggle' });
    if (Object.keys(changes).some((k) => k in DEFAULTS)) pushSettings();
  });

  // 會議可能在子框架裡開鏡頭：有鏡頭的框架馬上回答，都沒有時才由最外層回答
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (status.live) {
      if (message.type !== 'status') port.postMessage(message);
      reply(status);
    } else if (window === top) {
      setTimeout(reply, 150, status);
      return true;
    }
  });

  port.onmessage = ({ data }) => {
    if (data.type === 'status') status = data.status;
    if (data.type === 'ml') openModel(data.port);
    if (data.type === 'say') say(data.text);
    if (data.type === 'count') count(data.n);
  };

  /* ---------- 頁面上的元件 ---------- */

  let ui;
  function layer() {
    if (ui?.host.isConnected) return ui;
    const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' });
    const make = (css) => { const e = document.createElement('div'); e.style.cssText = css; root.append(e); return e; };
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    const font = 'font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;color:#fbeee4;';
    ui = {
      host, root,
      toast: make(`${font}position:absolute;left:50%;top:24px;transform:translateX(-50%);max-width:80vw;padding:10px 16px;border-radius:6px;background:#120c0d;font-size:16px;line-height:1.5;display:none`),
      count: make(`${font}position:absolute;inset:0;place-content:center;text-align:center;background:#120c0dcc;font-weight:700;font-size:min(40vh,40vw);line-height:1;display:none`),
    };
    ui.toast.setAttribute('role', 'status');
    document.documentElement.append(host);
    return ui;
  }

  let toastTimer;
  function say(text) {
    const { toast } = layer();
    toast.textContent = text;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.display = 'none'; }, 5000);
  }

  function count(n) {
    const box = layer().count;
    box.style.display = n ? 'grid' : 'none';
    box.textContent = n || '';
  }

  // 辨識模型放在擴充功能自己的頁面跑：不受會議網頁的安全規則限制，也不拖慢會議
  function openModel(modelPort) {
    const frame = document.createElement('iframe');
    frame.src = chrome.runtime.getURL('extension/ml.html');
    frame.style.cssText = 'position:absolute;width:1px;height:1px;border:0;opacity:0';
    frame.tabIndex = -1;
    frame.ariaHidden = 'true';
    frame.addEventListener('load', () => frame.contentWindow.postMessage('yayin', new URL(frame.src).origin, [modelPort]), { once: true });
    layer().root.append(frame);
  }
})();
