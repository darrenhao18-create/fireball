// 懸浮物的輸入表單：網頁版、擴充功能小視窗、擴充功能設定頁共用。
import { DEFAULT_ITEM, ItemView, buildItem, readImage } from './item.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (tag, props, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };

/**
 * root: 放表單的元素；saved: 之前存的設定；save(item): 有變動時呼叫（已合併連續輸入）
 * pick: 不能直接選檔的地方（擴充功能小視窗選檔時會自己關掉）改成執行這個動作
 */
export function itemForm(root, saved, save, pick) {
  const item = { ...DEFAULT_ITEM, ...saved };
  const kinds = [['off', '不顯示'], ['text', '文字'], ['image', '圖片']].map(([value, label]) => {
    const input = el('input', { type: 'radio', name: 'itemKind', value, checked: item.kind === value });
    input.addEventListener('change', () => { item.kind = value; changed(); });
    return el('label', {}, input, label);
  });
  const text = el('textarea', { id: 'itemText', rows: 2, maxLength: 60, value: item.text, placeholder: '輸入要懸浮的文字，可以換行' });
  const color = el('input', { type: 'color', id: 'itemColor', value: item.color });
  const size = el('input', { type: 'range', id: 'itemSize', min: 0, max: 100, value: item.size });
  const file = el('input', { type: 'file', id: 'itemFile', accept: 'image/*' });
  const choose = el('button', { type: 'button' });
  const note = el('p', { className: 'itemNote' });
  note.setAttribute('role', 'status');
  const canvas = el('canvas', { width: 400, height: 200 });
  const textBox = el('div', {}, el('label', { className: 'stack' }, '文字', text), el('label', {}, '文字顏色', color));
  const imageBox = el('div', {}, choose, file);
  const sizeBox = el('label', { className: 'stack' }, '大小', size);
  const group = el('div', { className: 'itemKinds' }, ...kinds);
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', '懸浮物種類');
  root.classList.add('item');
  root.replaceChildren(group, canvas, note, textBox, imageBox, sizeBox);

  file.hidden = true;
  choose.addEventListener('click', () => (pick ? pick() : file.click()));
  file.addEventListener('change', () => file.files[0] && take(file.files[0]));
  text.addEventListener('input', () => { item.text = text.value; changed(); });
  color.addEventListener('input', () => { item.color = color.value; changed(); });
  size.addEventListener('input', () => { item.size = +size.value; changed(); });
  if (!pick) { // 也可以直接把圖片拖進來
    root.addEventListener('dragover', (e) => e.preventDefault());
    root.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) take(e.dataTransfer.files[0]); });
  }

  async function take(chosen) {
    file.value = '';
    const image = await readImage(chosen).catch(() => null);
    if (!image) return void (note.textContent = '這個檔案打不開或是全透明的，請換一張 PNG 或 JPG。');
    item.image = image; item.kind = 'image';
    group.querySelector('[value=image]').checked = true;
    changed();
  }

  let timer;
  function changed() {
    refresh();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { await save({ ...item }); } catch { note.textContent = '存不進去，請換一張小一點的圖片。'; }
    }, 150);
  }
  // 小視窗隨時會被關掉，關之前把還沒存的存起來
  addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); save({ ...item }); } });

  let view, gl, ready = false, turn = 0;
  async function refresh() {
    const mine = ++turn;
    textBox.hidden = item.kind !== 'text'; imageBox.hidden = item.kind !== 'image'; sizeBox.hidden = item.kind === 'off';
    choose.textContent = item.image ? '換一張圖片' : '選擇圖片';
    const made = await buildItem(item).catch(() => null);
    if (mine !== turn) return; // 打字很快時只留最後一次
    ready = !!made;
    canvas.hidden = !ready;
    note.textContent = ready ? '手掌攤平、掌心朝上，它就會浮在手上。握拳就收起來。'
      : { off: '攤開手掌時不會顯示東西。', text: '輸入文字後，攤平手掌就會浮在手上。', image: '選一張圖片，去背的 PNG 立體感最好。' }[item.kind];
    if (!ready) return;
    if (!view) {
      gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
      if (!gl) return void (canvas.hidden = !(ready = false));
      view = new ItemView(gl);
    }
    view.load(made);
  }
  refresh();

  let last = 0;
  requestAnimationFrame(function preview(now) {
    if (!root.isConnected) return;
    requestAnimationFrame(preview);
    if (!ready || !canvas.offsetParent || now - last < 45) return; // 預覽不用太順，把效能留給鏡頭畫面
    last = now;
    const aspect = canvas.width / canvas.height, t = calm ? 0.6 : now / 1000;
    const height = Math.min(1.35, (aspect * 1.6) / view.shape) * (0.55 + item.size * 0.0045);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    view.draw({ x: 0, y: 0, height, width: height * view.shape, yaw: Math.sin(t * 0.95) * 0.55, pitch: 0.12, roll: 0, grow: 1 }, aspect);
  });
}
