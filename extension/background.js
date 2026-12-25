// 快捷鍵：寫進 storage，各會議分頁自己收，不需要讀取分頁的權限
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle') chrome.storage.local.set({ shortcut: Date.now() });
});
