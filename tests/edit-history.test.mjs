#!/usr/bin/env node
/* CatChat · Kiểm thử lịch sử sửa tin nhắn (editHistory JSON trong tin).
   Chạy: node tests/edit-history.test.mjs */
import process from 'node:process';
import { createApp } from './harness.mjs';

const failures = [];
const check = (name, actual, expected) => {
  if (actual !== expected) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
};
const sleep = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, timeout = 4000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(25);
  }
  return Boolean(predicate());
};

const { dom, window, doc, errors } = createApp();
const $ = (selector) => doc.querySelector(selector);
await sleep(700);

const T = Date.now() - 120_000;
window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
  database.ref('messages/m1').set({
    uid: 'u1', name: 'admin', text: 'bản cuối', kind: 'message', timestamp: ${T},
    editedAt: ${T} + 1000,
    editHistory: JSON.stringify([
      { text: 'bản đầu', at: ${T} + 500 },
      { text: 'bản hai', at: ${T} + 800 }
    ])
  });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(900);

/* ── 1. Nhãn là nút và panel ẩn ──────────────────────────────── */
const toggle = () => $('[data-message-id="m1"] .message-history-toggle');
const panel = () => $('[data-message-id="m1"] .message-edit-history');
check('có nút “đã chỉnh sửa”', Boolean(toggle()), true);
check('panel lịch sử tồn tại', Boolean(panel()), true);
check('panel ẩn ban đầu', panel()?.hidden, true);
check('aria-expanded=false', toggle()?.getAttribute('aria-expanded'), 'false');

/* ── 2. Bấm nút → hiện 2 bản cũ ──────────────────────────────── */
toggle().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
await sleep(40);
check('panel hiện sau khi bấm', panel()?.hidden, false);
check('aria-expanded=true', toggle()?.getAttribute('aria-expanded'), 'true');
const items = [...doc.querySelectorAll('[data-message-id="m1"] .message-edit-history-item')];
check('đủ 2 bản cũ', items.length, 2);
check('bản đầu đúng', items[0]?.querySelector('span')?.textContent, 'bản đầu');
check('bản hai đúng', items[1]?.querySelector('span')?.textContent, 'bản hai');
check('panel có tiêu đề', $('[data-message-id="m1"] .message-edit-history-title')?.textContent, 'Các bản trước đây:');

/* ── 3. Bấm lần nữa → ẩn ─────────────────────────────────────── */
toggle().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
await sleep(40);
check('panel ẩn lại', panel()?.hidden, true);

/* ── 4. Sửa tin thật → history được đẩy +1 ───────────────────── */
window.eval(`
  const d = messages.get('m1');
  editingMessageId = 'm1';
  editingDraft = 'bản ba (vừa sửa)';
`);
await window.eval(`saveMessageEdit('m1')`);
await waitFor(() => window.eval(`Boolean(messages.get('m1')?.text?.includes('bản ba'))`), 3000);
const historyLen = window.eval(`(() => {
  try { return JSON.parse(messages.get('m1').editHistory || '[]').length; } catch (e) { return -1; }
})()`);
check('lịch sử còn 2+1 entry sau khi sửa', historyLen >= 3, true);
check('bản cũ nhất trong history là “bản đầu”', window.eval(`(() => {
  try { return JSON.parse(messages.get('m1').editHistory)[0].text; } catch (e) { return ''; }
})()`), 'bản đầu');
check('nút lịch sử vẫn còn sau khi sửa', Boolean(toggle()), true);

/* ── 5. Không lỗi runtime ────────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi edit-history:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Lịch sử sửa tin đạt (panel, bật/tắt, đẩy entry khi sửa).');
dom.window.close();
