#!/usr/bin/env node
/* CatChat · Kiểm thử tính năng thông báo đẩy (assets/js/features/push.js).
   Chạy: node tests/push.test.mjs

   Không cần Firebase thật: dùng harness jsdom + giả lập Notification/messaging.
   Tệp này chắc rằng:
     · tính năng đăng ký được, có hành động Alt+K và nút trong hộp thoại Giao diện;
     · khi TẮT cấu hình (mặc định): bấm vào chỉ báo lỗi, không ghi /pushTokens;
     · khi BẬT cấu hình + mock: xin quyền → lấy token → ghi đúng /pushTokens/<uid>;
     · đăng xuất gỡ token; đăng nhập lại (pref còn “1”, quyền còn hiệu lực) tự đăng ký lại;
     · không có lỗi runtime. */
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

/* ── Đăng nhập ─────────────────────────────────────────────── */
window.eval(`
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(800);

/* ── 1. Tính năng và hành động được đăng ký ────────────────── */
const featureIds = JSON.parse(window.eval('JSON.stringify(CatChat.features.list().map((f) => f.id))'));
check('feature push-notifications được đăng ký', featureIds.includes('push-notifications'), true);
const actionIds = JSON.parse(window.eval('JSON.stringify(CatChat.actions.list().map((a) => a.id))'));
check('hành động push-toggle có trong bảng lệnh', actionIds.includes('push-toggle'), true);

window.eval('openThemeDialog()');
await sleep(50);
const toggle = $('[data-push-toggle]');
check('hộp thoại Giao diện có nút thông báo đẩy', Boolean(toggle), true);
check('nút khởi đầu ở trạng thái tắt', toggle ? toggle.textContent.trim() : '', 'Đang tắt');
window.eval('closeThemeDialog()');

/* ── 2. Cấu hình tắt (mặc định) → không ghi gì ─────────────── */
const writesBefore = window.__writes.filter((entry) => entry.path.startsWith('pushTokens')).length;
window.eval('CatChat.actions.list().find((a) => a.id === "push-toggle").run()');
await sleep(150);
const writesAfterDisabled = window.__writes.filter((entry) => entry.path.startsWith('pushTokens')).length;
check('cấu hình tắt thì không ghi /pushTokens', writesAfterDisabled, writesBefore);
check('cấu hình tắt thì hiện toast hướng dẫn', $('.toast .toast-message')?.textContent.includes('enablePushNotifications'), true);
check('pref chưa được bật', window.localStorage.getItem('catchat-push-v1'), null);

/* ── 3. Bật cấu hình + mock → lưu token ────────────────────── */
window.eval(`
  window.Notification = {
    permission: 'default',
    requestPermission() {
      window.Notification.permission = 'granted';
      return Promise.resolve('granted');
    }
  };
  firebase.messaging = Object.assign(function messagingFactory() {
    return {
      getToken: async () => 'fake-fcm-token-0123456789abcdef',
      onMessage: (callback) => { window.__pushOnMessage = callback; }
    };
  }, { isSupported: () => true });
  firebaseConfig.enablePushNotifications = true;
  firebaseConfig.fcmVapidKey = 'test-vapid-key';
`);
window.eval('CatChat.actions.list().find((a) => a.id === "push-toggle").run()');
const saved = await waitFor(() => window.__writes.some((entry) => entry.path.startsWith('pushTokens/u1/')));
check('bật xong phải ghi token vào /pushTokens/u1', saved, true);
check('pref được bật', window.localStorage.getItem('catchat-push-v1'), '1');
const tokenWrite = window.__writes.filter((entry) => entry.path.startsWith('pushTokens/u1/')).pop();
check('token ghi đúng trường', Boolean(tokenWrite && tokenWrite.value && tokenWrite.value.token === 'fake-fcm-token-0123456789abcdef'), true);
check('token có cờ platform', tokenWrite?.value?.platform, 'web');
await sleep(50);
const toggleAfter = $('[data-push-toggle]');
check('nút thể hiện đã bật sau khi thành công', toggleAfter ? toggleAfter.textContent.trim() : '', 'Đang bật');
check('đăng ký onMessage foreground', typeof window.__pushOnMessage, 'function');

/* ── 4. Đăng xuất → gỡ token ───────────────────────────────── */
await window.firebase.auth().signOut();
await sleep(200);
// Harness không xoá lịch sử ghi — lần ghi MỚI NHẤT phải là null (gỡ cả nhánh).
const lastPushWrite = window.__writes.filter((entry) => entry.path.startsWith('pushTokens')).pop();
check('đăng xuất phải gỡ token (ghi null)', Boolean(lastPushWrite && lastPushWrite.value === null), true);

/* ── 5. Đăng nhập lại → tự đăng ký lại (pref + quyền còn) ───── */
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
const reregistered = await waitFor(() => {
  const writes = window.__writes.filter((entry) => entry.path.startsWith('pushTokens/u1/'));
  return writes.length >= 2 && writes[writes.length - 1].value && writes[writes.length - 1].value.token === 'fake-fcm-token-0123456789abcdef';
});
check('đăng nhập lại phải tự lưu lại token', reregistered, true);

/* ── 6. Không lỗi runtime ──────────────────────────────────── */
const featureFailures = window.eval('JSON.stringify(CatChat.features.failures())');
check('không có feature nào lỗi', featureFailures.includes('push-notifications'), false);
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi thông báo đẩy:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Thông báo đẩy đạt (đăng ký, bật/tắt, lưu token, đăng xuất gỡ, đăng nhập lại).');
dom.window.close();
