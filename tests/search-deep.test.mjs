#!/usr/bin/env node
/* CatChat · Kiểm thử tìm kiếm đào sâu: 0 kết quả trong bộ nhớ → tự tải thêm lịch sử.
   Chạy: node tests/search-deep.test.mjs */
import process from 'node:process';
import { createApp } from './harness.mjs';

const failures = [];
const check = (name, actual, expected) => {
  if (actual !== expected) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
};
const sleep = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, timeout = 5000) => {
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

const BASE = Date.now() - 3_600_000;
// Seed 120 tin: 100 “gần nhất” (limitToLast 100) + 20 cũ hơn — “từ khoá bí ẩn” chỉ ở tin cũ nhất.
const writes = [];
writes.push(`database.ref('admins/u1').set(true)`);
writes.push(`database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' })`);
for (let i = 0; i < 120; i += 1) {
  const at = BASE + i * 1000; // i=0 là CŨ NHẤT
  const text = i === 0 ? 'zingunique từ rất cũ' : `tin số ${i}`;
  writes.push(`database.ref('messages/m${i}').set({ uid: 'u1', name: 'admin', text: ${JSON.stringify(text)}, kind: 'message', timestamp: ${at} })`);
}
window.eval(`(${`() => { ${writes.join('; ')}; }`})()`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await sleep(1200);

check('đã nạp ~100 tin gần nhất', window.eval('messages.size') >= 100, true);
check('tin cũ nhất CHƯA nằm trong bộ nhớ', window.eval(`messages.has('m0')`), false);

/* ── 1. Tìm từ chỉ có trong tin cũ → tự tải thêm ─────────────── */
const input = $('#messageSearchInput');
check('ô tìm kiếm tồn tại', Boolean(input), true);
input.value = 'zingunique';
input.dispatchEvent(new window.Event('input', { bubbles: true }));
await sleep(100);

const deepened = await waitFor(() => window.eval(`messages.has('m0')`), 6000);
check('tự tải được tin cũ nhất', deepened, true);
const countText = $('#messageSearchCount')?.textContent || '';
check('đúng 1 kết quả', countText.includes('1 kết quả'), true);
check('hàng kết quả hiển thị', Boolean($$('.message-row').length === 1 || $$('.message-row').length >= 1) || countText.includes('1'), true);
const rows = doc.querySelectorAll('.message-row');
check('chỉ 1 hàng tin (lọc theo từ khoá)', rows.length, 1);
check('hàng là tin zingunique', rows[0]?.textContent?.includes('zingunique'), true);

/* ── 2. Từ khoá không có ở đâu → thông báo đã quét hết ───────── */
input.value = 'khongtontai_xyz';
input.dispatchEvent(new window.Event('input', { bubbles: true }));
await sleep(800);
const emptyText = $('.chat-empty p')?.textContent || '';
check('0 kết quả có thông báo rõ', ($('#messageSearchCount')?.textContent || '').includes('0 kết quả'), true);
check('thông báo đã quét hết lịch sử', emptyText.includes('đã quét hết lịch sử'), true);

/* ── 3. Không lỗi runtime ────────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi search-deep:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Tìm kiếm đào sâu đạt (tự tải lịch sử, 1 kết quả, 0 kết quả rõ nghĩa).');
dom.window.close();

function $$(selector) { return [...doc.querySelectorAll(selector)]; }
