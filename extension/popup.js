import { itemForm } from '../src/itemform.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = await chrome.storage.local.get({ enabled: true, gesture: true, sensitivity: 50, flash: null, blackflash: true, item: null });

for (const key of ['enabled', 'gesture', 'flash', 'blackflash']) {
  $(key).checked = saved[key] ?? !calm;
  $(key).addEventListener('change', (e) => chrome.storage.local.set({ [key]: e.target.checked }));
}
$('sensitivity').value = saved.sensitivity;
$('sensitivity').addEventListener('input', (e) => chrome.storage.local.set({ sensitivity: +e.target.value }));

itemForm($('item'), saved.item, (item) => chrome.storage.local.set({ item }), () => chrome.runtime.openOptionsPage());

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const send = (type) => chrome.tabs.sendMessage(tab.id, { type }).catch(() => null);

function describe(s) {
  if (!s) return '請在 Google Meet 或 Teams 網頁版的分頁使用。剛安裝的話，先重新整理會議分頁。';
  if (!$('enabled').checked) return '已關閉，會議使用原本的鏡頭畫面。';
  if (!s.live) return '還沒接上鏡頭。請在會議裡把鏡頭關掉再打開。';
  if (s.model === 'loading') return '載入模型中…';
  if (s.model === 'failed') return '特效無法啟動，目前是原本的鏡頭畫面。請重新整理會議分頁。';
  if (s.counting) return '倒數中，請離開畫面。';
  if (s.mode === 'visible' && !s.captured) return '第一次使用請先按「擷取空背景」，5 秒內離開畫面。沒做這步會留下手和衣服的殘影。';
  if (s.mode === 'vanishing' || s.mode === 'returning') return '施展中…';
  const hand = { none: '沒看到手', seen: '看到手了', ready: '準備好了，彈！', palm: '懸浮中', armed: '握拳！', charged: '黑閃，揮拳！' }[s.hand];
  return `${s.mode === 'hidden' ? '你現在是消失狀態' : '已接上鏡頭'}${$('gesture').checked || ['palm', 'armed', 'charged'].includes(s.hand) ? `，${hand}` : ''}`;
}

async function refresh() {
  const s = await send('status'), idle = s?.live && s.model === 'ready' && !s.counting && $('enabled').checked;
  $('status').textContent = describe(s);
  $('status').dataset.state = idle && $('gesture').checked && s.hand === 'ready' ? 'ready' : '';
  const setup = idle && s.mode === 'visible' && !s.captured;
  $('capture').className = setup ? 'primary' : '';
  $('toggle').className = setup ? '' : 'primary';
  $('toggle').textContent = s?.mode === 'hidden' || s?.mode === 'returning' ? '出現' : '消失';
  $('toggle').disabled = !(idle && (s.mode === 'visible' || s.mode === 'hidden'));
  $('capture').disabled = !(idle && s.mode === 'visible');
}
$('toggle').addEventListener('click', () => send('toggle').then(refresh));
$('capture').addEventListener('click', () => send('capture').then(() => window.close())); // 收起視窗才看得到倒數

const command = (await chrome.commands.getAll()).find((c) => c.name === 'toggle');
$('shortcut').textContent = command?.shortcut ? `快捷鍵 ${command.shortcut}，不用切回會議分頁也能用。` : '還沒設定快捷鍵，可到 chrome://extensions/shortcuts 設定。';

for (;;) {
  await refresh();
  await new Promise((r) => setTimeout(r, 150));
}
