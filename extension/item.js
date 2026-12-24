import { itemForm } from '../src/itemform.js';

const { item } = await chrome.storage.local.get('item');
itemForm(document.getElementById('item'), item, (item) => chrome.storage.local.set({ item }));
