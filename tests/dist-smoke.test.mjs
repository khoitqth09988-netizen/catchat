#!/usr/bin/env node
/* CatChat · Smoke test bản BUILD (dist/) — chắc rằng bundle gộp 49 file vẫn chạy.
   Chạy: node scripts/build.mjs && node tests/dist-smoke.test.mjs
   (CI đã chạy build ở job verify trước khi tới job tests nếu nối lệnh này.)

   Khác with smoke.test.mjs (bản nguồn): đây là bài kiểm tra “gộp file không phá
   strict mode / thứ tự nạp / CSP inline”. */
import process from 'node:process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ROOT, createApp } from './harness.mjs';

const dist = path.join(ROOT, 'dist');
if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('✗ Chưa có dist/ — chạy: node scripts/build.mjs');
  process.exit(1);
}

const failures = [];
const check = (name, condition, extra = '') => {
  if (!condition) failures.push(`${name}${extra ? ` — ${extra}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, timeout = 5000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(25);
  }
  return Boolean(predicate());
};

const { dom, window, doc, errors } = createApp({ base: dist });
await sleep(700);

/* ── Nạp bundle: không lỗi runtime, tính năng đăng ký ───────── */
check('không có lỗi runtime khi nạp bundle', (window.__errors || []).length === 0,
  JSON.stringify((window.__errors || []).slice(0, 3)));
check('không có lỗi jsdom', errors.length === 0, errors.slice(0, 3).join(' | '));
check('CatChat.features có mặt', window.eval('typeof CatChat.features'), 'object');
const featureIds = JSON.parse(window.eval('JSON.stringify(CatChat.features.list().map((f) => f.id))'));
for (const id of ['outbox', 'push-notifications', 'anti-flood', 'drafts', 'mentions']) {
  check(`bundle đăng ký feature ${id}`, featureIds.includes(id), featureIds.join(','));
}
check('ui-mode đã gắn data-ui', Boolean(doc.documentElement.dataset.ui), true);

/* ── Đăng nhập + gửi tin trên BẢN BUILD ─────────────────────── */
window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
check('đăng nhập mở được khung app (bundle)', await waitFor(() => doc.getElementById('appView').hidden === false), true);

const input = doc.getElementById('messageInput');
const form = doc.getElementById('messageForm');
input.value = 'Hello từ bundle';
input.dispatchEvent(new window.Event('input', { bubbles: true }));
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
const sentOk = await waitFor(() => window.__writes.some((entry) => entry.path.startsWith('messages')
  && entry.value && entry.value.text === 'Hello từ bundle'), 4000);
const writes = window.__writes.filter((entry) => entry.path.startsWith('messages') && entry.value && entry.value.text === 'Hello từ bundle');
check('gửi tin trên bundle ghi được RTDB', sentOk && writes.length > 0, JSON.stringify(window.__writes.slice(-3)));
// push() ghi RTDB trước khi await trong sendMessage kịp dọn ô — chờ callback chạy xong.
await waitFor(() => input.value === '', 2000);
check('ô soạn xoá sau khi gửi', input.value === '', JSON.stringify(input.value));
check('vẫn không lỗi runtime sau khi gửi', (window.__errors || []).length === 0,
  JSON.stringify((window.__errors || []).slice(0, 3)));

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi dist-smoke:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Dist smoke đạt (bundle nạp, feature đủ, đăng nhập + gửi tin trên bản build).');
dom.window.close();
