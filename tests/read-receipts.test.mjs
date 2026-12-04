#!/usr/bin/env node
/* CatChat · Kiểm thử nhãn “Đã xem bởi …” dưới tin nhắn của mình.
   Chạy: node tests/read-receipts.test.mjs */
import process from 'node:process';
import { createApp } from './harness.mjs';

const failures = [];
const check = (name, actual, expected) => {
  if (actual !== expected) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
};
const sleep = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

const { dom, window, doc, errors } = createApp();
const $ = (selector) => doc.querySelector(selector);
await sleep(700);

const MSG_TIME = Date.now() - 60_000;
window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
  database.ref('members/u2').set({ uid: 'u2', name: 'Mèo', email: 'meo@com.vn' });
  // Tin của tôi trong #general.
  database.ref('messages/m1').set({ uid: 'u1', name: 'admin', text: 'tin của tôi', timestamp: ${MSG_TIME} });
  // Mèo đã xem (mốc ≥ timestamp tin).
  database.ref('channelReads/general/u2').set(${MSG_TIME} + 5000);
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(900);

/* ── 1. Nhãn hiện với người đã xem ───────────────────────────── */
const label = () => $('[data-message-id="m1"] .message-read-by');
check('hàng tin m1 tồn tại', Boolean($('[data-message-id="m1"]')), true);
check('có nhãn “Đã xem bởi”', Boolean(label()), true);
check('nêu đúng tên người đã xem', label()?.textContent, 'Đã xem bởi Mèo');

/* ── 2. Mốc cũ hơn timestamp tin → không tính ────────────────── */
window.eval(`database.ref('channelReads/general/u2').set(${MSG_TIME} - 10_000)`);
await sleep(150);
check('mốc cũ hơn tin → bỏ nhãn', Boolean(label()), false);

/* ── 3. Hai người đã xem → liệt kê cả hai ────────────────────── */
window.eval(`
  database.ref('members/u3').set({ uid: 'u3', name: 'Ba', email: 'ba@com.vn' });
  database.ref('channelReads/general/u2').set(${MSG_TIME} + 1000);
  database.ref('channelReads/general/u3').set(${MSG_TIME} + 2000);
`);
await sleep(200);
check('liệt kê hai người', label()?.textContent, 'Đã xem bởi Mèo, Ba');

/* ── 4. Không hiện dưới tin người khác ───────────────────────── */
window.eval(`database.ref('messages/m2').set({ uid: 'u2', name: 'Mèo', text: 'tin Mèo', timestamp: ${MSG_TIME} })`);
await sleep(150);
check('tin người khác không có nhãn', Boolean($('[data-message-id="m2"] .message-read-by')), false);

/* ── 5. Ghi mốc của mình qua syncChannelReadMarker ───────────── */
window.eval('unreadMessageCount = 0; lastReadTimestamp = Date.now();');
const myRead = await window.eval(`(async () => {
  messagesNearBottom = () => true;
  await syncChannelReadMarker({ force: true });
  return window.__db.data.channelReads?.general?.u1 || 0;
})()`);
check('mốc của mình được ghi (u1)', Number(myRead) > 0, true);
check('mốc của mình KHÔNG hiện dưới tin mình', Boolean(label()?.textContent?.includes('admin')), false);

/* ── 6. Không lỗi runtime ────────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi read-receipts:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ “Đã xem bởi …” đạt (mốc đủ mới, nhiều người, tin người khác, tự ghi).');
dom.window.close();
