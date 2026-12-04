#!/usr/bin/env node
/* CatChat · Kiểm thử hàng chờ gửi ngoại tuyến (assets/js/features/outbox.js).
   Chạy: node tests/outbox.test.mjs

   Luồng kiểm:
     · online → gửi bình thường, KHÔNG vào hàng chờ;
     · offline → tin vào hàng chờ (localStorage + dải UI), ô soạn được xoá;
     · có mạng lại (.info/connected) → tự gửi đúng thứ tự, dải biến mất;
     · chỉ gửi tin của uid đang đăng nhập; announcement cũng xếp hàng được;
     · không lỗi runtime. */
import process from 'node:process';
import { createApp } from './harness.mjs';

const failures = [];
const check = (name, actual, expected) => {
  const same = typeof actual === 'object' && actual !== null && typeof expected === 'object' && expected !== null
    ? JSON.stringify(actual) === JSON.stringify(expected)
    : actual === expected;
  if (!same) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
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
const type = (input, value) => {
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
await sleep(700);

window.eval(`
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(900);

/* ── 0. Tính năng sẵn sàng ─────────────────────────────────── */
check('CatChat.outbox tồn tại', window.eval('typeof CatChat.outbox'), 'object');
check('hàng chờ khởi đầu rỗng', window.eval('CatChat.outbox.count()'), 0);
check('dải outbox ẩn khi rỗng', $('#outboxBar')?.hidden, true);
window.eval('CatChat.outbox.setFlushDelay(0)');

/* ── 1. Online → gửi thẳng, không vào hàng chờ ──────────────── */
const input = $('#messageInput');
const form = $('#messageForm');
const writesBefore = window.__writes.length;
type(input, 'Tin gửi khi online');
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
await sleep(200);
check('online: không xếp hàng', window.eval('CatChat.outbox.count()'), 0);
check('online: ghi thẳng vào RTDB', window.__writes.length > writesBefore, true);
check('online: dải vẫn ẩn', $('#outboxBar')?.hidden, true);

/* ── 2. Offline → vào hàng chờ ──────────────────────────────── */
// Anti-flood chặn nếu hai tin cách nhau < 600ms — chờ an toàn rồi mới gửi tiếp.
await sleep(800);
window.eval('connectionIsOnline = false');
const messageWritesBefore = window.__writes.filter((entry) => entry.value
  && typeof entry.value === 'object' && typeof entry.value.text === 'string').length;
type(input, 'Tin gửi khi offline');
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
await sleep(200);
check('offline: tin vào hàng chờ', window.eval('CatChat.outbox.count()'), 1);
// Ghi RTDB lúc này chỉ được là typing/presence — không thêm tin nhắn nào.
const messageWritesOffline = window.__writes.filter((entry) => entry.value
  && typeof entry.value === 'object' && typeof entry.value.text === 'string').length;
check('offline: KHÔNG có tin nhắn nào vào RTDB', messageWritesOffline, messageWritesBefore);
check('offline: ô soạn được xoá', input.value, '');
check('offline: dải hiện', $('#outboxBar')?.hidden, false);
check('offline: dải đếm đúng', $('#outboxCount')?.textContent.includes('1 tin chờ'), true);
const stored = JSON.parse(window.localStorage.getItem('catchat-outbox-v1') || '[]');
check('offline: persist xuống localStorage', stored.length, 1);
check('offline: mục lưu đủ trường', Boolean(stored[0] && stored[0].uid === 'u1' && stored[0].text === 'Tin gửi khi offline'), true);

/* ── 3. Xếp thêm 1 tin nữa (thứ tự FIFO) ────────────────────── */
await sleep(800);
type(input, 'Tin thứ hai offline');
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
await sleep(150);
check('offline: xếp được 2 tin', window.eval('CatChat.outbox.count()'), 2);
const texts = window.eval('JSON.stringify(CatChat.outbox.list().map((i) => i.text))');
check('thứ tự FIFO', texts, JSON.stringify(['Tin gửi khi offline', 'Tin thứ hai offline']));

/* ── 4. Online trở lại → tự gửi hết ─────────────────────────── */
window.eval('connectionIsOnline = true');
// Kích hoạt đúng đường thật: ghi .info/connected để listener của feature chạy.
window.eval("database.ref('.info/connected').set(true)");
const flushed = await waitFor(() => window.eval('CatChat.outbox.count()') === 0, 5000);
check('có mạng: hàng chờ gửi hết', flushed, true);
const offlineTexts = window.__writes
  .filter((entry) => entry.value && typeof entry.value === 'object' && typeof entry.value.text === 'string')
  .map((entry) => entry.value.text);
check('tin offline đã vào RTDB', offlineTexts.includes('Tin gửi khi offline'), true);
check('tin thứ hai offline đã vào RTDB', offlineTexts.includes('Tin thứ hai offline'), true);
await sleep(100);
check('dải ẩn sau khi gửi hết', $('#outboxBar')?.hidden, true);
check('localStorage sạch', JSON.parse(window.localStorage.getItem('catchat-outbox-v1') || '[]').length, 0);

/* ── 5. Announcement offline cũng xếp hàng ──────────────────── */
window.eval('connectionIsOnline = false');
window.eval('announcementMode = true; activeChannelId = "general";');
window.eval(`
  CatChat.outbox.enqueue({
    uid: 'u1', channelId: 'general', kind: 'announcement',
    text: 'Thông báo khi offline'
  });
`);
check('announcement vào hàng chờ', window.eval('CatChat.outbox.count()'), 1);
check('announcement có đúng kind', window.eval('CatChat.outbox.list()[0].kind'), 'announcement');
window.eval('CatChat.outbox.setFlushDelay(0)');
window.eval('connectionIsOnline = true');
window.eval("database.ref('.info/connected').set(true)");
check('announcement gửi lại khi có mạng', await waitFor(() => window.eval('CatChat.outbox.count()') === 0, 5000), true);
const announcementWritten = window.__writes.some((entry) => entry.value
  && entry.value.kind === 'announcement' && entry.value.text === 'Thông báo khi offline');
check('announcement đã vào /messages', announcementWritten, true);

/* ── 6. Không gửi tin của phiên khác ────────────────────────── */
window.eval(`
  CatChat.outbox.enqueue({ uid: 'khac-ban', channelId: 'general', kind: 'message', text: 'Tin của người khác' });
`);
check('tin người khác không hiện', window.eval('CatChat.outbox.count()'), 0);
window.eval('CatChat.outbox.setFlushDelay(0)');
window.eval('connectionIsOnline = true');
window.eval("database.ref('.info/connected').set(true)");
await sleep(300);
check('tin người khác KHÔNG bị gửi thay', window.eval('CatChat.outbox.count()'), 0);
const stolen = window.__writes.some((entry) => entry.value && entry.value.uid === 'khac-ban');
check('không có ghi mang uid lạ', stolen, false);

/* ── 7. Không lỗi runtime ───────────────────────────────────── */
const featureFailures = window.eval('JSON.stringify(CatChat.features.failures())');
check('feature outbox không lỗi', featureFailures.includes('"outbox"'), false);
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi outbox:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Hàng chờ ngoại tuyến đạt (online thẳng, offline xếp hàng, tự gửi lại, không gửi nhầm phiên).');
dom.window.close();
