#!/usr/bin/env node
/* CatChat · Kiểm thử chấm “tin mới” ở danh sách kênh (unread badge).
   Chạy: node tests/unread.test.mjs */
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
const $$ = (selector) => [...doc.querySelectorAll(selector)];
await sleep(700);

window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
  database.ref('members/u2').set({ uid: 'u2', name: 'Mèo', email: 'meo@com.vn' });
  database.ref('channels/k1').set({ name: 'k1', description: '' });
  // Hoạt động của người khác trong #k1 — phải hiện chấm.
  database.ref('channelActivity/k1').set({ at: Date.now() + 5000, uid: 'u2', preview: 'có tin mới đây' });
  // Hoạt động của chính mình trong #k2 — không được hiện chấm.
  database.ref('channels/k2').set({ name: 'k2', description: '' });
  database.ref('channelActivity/k2').set({ at: Date.now() + 5000, uid: 'u1', preview: 'tin của mình' });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(900);

/* ── 1. Chấm hiện theo activity ─────────────────────────────── */
const k1Btn = () => $(`.channel-link[data-channel-id="k1"]`);
const k2Btn = () => $(`.channel-link[data-channel-id="k2"]`);
check('kênh k1 có trong danh sách', Boolean(k1Btn()), true);
check('k1 hiện chấm tin mới', Boolean(k1Btn()?.querySelector('.channel-unread')), true);
check('k2 (tin của mình) KHÔNG hiện chấm', Boolean(k2Btn()?.querySelector('.channel-unread')), false);
check('general không chấm', Boolean($(`.channel-link[data-channel-id="general"]`)?.querySelector('.channel-unread')), false);
check('aria-label chấm đúng', k1Btn()?.querySelector('.channel-unread')?.getAttribute('aria-label'), 'Có tin mới');
check('title kèm “có tin mới”', /có tin mới/.test(k1Btn()?.title || ''), true);

/* ── 2. Vào kênh → chấm biến mất (đánh dấu đã đọc) ──────────── */
k1Btn().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const switched = await waitFor(() => window.eval('activeChannelId') === 'k1', 4000);
check('chuyển được sang k1', switched, true);
await sleep(80);
check('s khi vào k1 không còn chấm', Boolean(k1Btn()?.querySelector('.channel-unread')), false);
check('mốc đã đọc được lưu', window.eval(`Number(JSON.parse(localStorage.getItem('catchat-channel-read-v1') || '{}').k1) > 0`), true);

/* ── 3. Activity đến khi đang ở kênh khác → chấm quay lại ────── */
// Rời #k1 trước (đang xem thì không được báo), rồi mô phỏng tin mới từ người khác.
$(`.channel-link[data-channel-id="general"]`).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
check('quay về general', await waitFor(() => window.eval('activeChannelId') === 'general', 4000), true);
window.eval(`
  channelActivity = Object.assign({}, channelActivity, { k1: { at: Date.now() + 9000, uid: 'u2', preview: 'lại mới' } });
  renderChannelList();
`);
await sleep(30);
check('activity mới khi xa kênh → chấm lại', Boolean(k1Btn()?.querySelector('.channel-unread')), true);

/* ── 4. isChannelUnread qua eval (unit) ─────────────────────── */
// Đang ở #general → #k1 có activity mới của người khác → unread.
check('kênh khác + activity mới → unread', window.eval(`isChannelUnread('k1')`), true);
// Đang xem kênh đó → không unread dù activity mới.
check('kênh đang xem không unread', window.eval(`isChannelUnread('general')`), false);
// Activity cũ hơn mốc đọc → đã đọc.
check('kênh activity cũ hơn mốc đọc → đã đọc', window.eval(`
  channelActivity.k1 = { at: 1, uid: 'u2', preview: 'cũ' };
  renderChannelList();
  isChannelUnread('k1')
`), false);

/* ── 5. Không lỗi runtime ───────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi unread:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Chấm tin mới ở danh sách kênh đạt (activity, tự đánh dấu, tin mình, unit).');
dom.window.close();
