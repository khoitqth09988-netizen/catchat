#!/usr/bin/env node
/* CatChat · Kiểm thử vai trò moderator (xoá/ghim tin người khác, không quản lý kênh).
   Chạy: node tests/moderator.test.mjs */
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

const T = Date.now() - 60_000;
// u2 là moderator; tin của u1 trong #general.
window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
  database.ref('members/u2').set({ uid: 'u2', name: 'Mèo', email: 'meo@com.vn' });
  database.ref('moderators/u2').set(true);
  database.ref('messages/m1').set({ uid: 'u1', name: 'admin', text: 'tin admin', kind: 'message', timestamp: ${T} });
`);
// Harness luôn gán uid u1 khi signIn — tự bắn onAuthStateChanged với u2 (moderator).
await window.firebase.auth().signInWithEmailAndPassword('meo@com.vn', 'matkhau');
await waitFor(() => window.eval('Boolean(currentUser)'), 3000);
window.eval(`(() => {
  const user = { uid: 'u2', email: 'meo@com.vn', displayName: 'Mèo' };
  (window.__authListeners || []).forEach((cb) => cb(user));
})()`);
await waitFor(() => window.eval(`currentUser?.uid === 'u2' && isModerator === true`), 4000);
await sleep(400);

/* ── 1. Nhận diện moderator ──────────────────────────────────── */
check('isModerator=true cho u2', window.eval('isModerator'), true);
check('canModerateMessages()', window.eval('canModerateMessages()'), true);
check('không phải admin', window.eval('isAdmin'), false);

/* ── 2. Quyền trên tin của người khác ────────────────────────── */
const foreign = window.eval(`messages.get('m1')`);
check('tin của admin có trong danh sách', Boolean(foreign), true);
check('xoá được tin người khác', window.eval(`canDeleteMessage(messages.get('m1'))`), true);
check('KHÔNG sửa được tin người khác', window.eval(`canEditMessage(messages.get('m1'))`), false);
check('xoá được thông báo? (moderator KHÔNG)', window.eval(
  `canDeleteMessage({ uid: 'u1', kind: 'announcement', text: 'x' })`
), false);

/* ── 3. Menu tin hiện nút ghim + xoá ─────────────────────────── */
const menuBtn = () => $(`[data-message-id="m1"] [data-message-menu]`);
check('có nút menu tin', Boolean(menuBtn()), true);
menuBtn().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
await sleep(80);
// Khi mở, menu được chuyển sang #messageMenuLayer (floating).
const menuLayer = () => $('#messageMenuLayer');
check('menu mở trong layer', Boolean(menuLayer() && !menuLayer().hidden), true);
check('menu có ghim (moderator)', Boolean(menuLayer()?.querySelector('[data-pin-message]')), true);
check('menu có xoá tin người khác', Boolean(menuLayer()?.querySelector('[data-delete-message]')), true);
check('menu KHÔNG có sửa tin người khác', Boolean(menuLayer()?.querySelector('[data-edit-message]')), false);

/* ── 4. setModerator chặn khi không phải admin (app-side) ────── */
await window.eval(`setModerator('u1', false)`);
await sleep(50);
check('vẫn không phải admin sau khi gọi setModerator', window.eval('isAdmin'), false);
check('/moderators không bị ghi rác', JSON.stringify(window.eval(`window.__db.data.moderators || {}`)), JSON.stringify({ u2: true }));

/* ── 5. Không lỗi runtime ────────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi moderator:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Moderator đạt (nhận diện, xoá/ghim, không sửa, menu, chặn cấp quyền).');
dom.window.close();
