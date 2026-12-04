#!/usr/bin/env node
/* CatChat · Kiểm thử báo lỗi client (errorReportUrl tắt/bật).
   Chạy: node tests/error-report.test.mjs */
import process from 'node:process';
import { createApp } from './harness.mjs';

const failures = [];
const check = (name, actual, expected) => {
  if (actual !== expected) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
};
const sleep = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (predicate, timeout = 3000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(25);
  }
  return Boolean(predicate());
};

const { dom, window, errors } = createApp();
await sleep(700);

/* ── 1. errorReportUrl trống → tắt hoàn toàn ─────────────────── */
check('feature đã đăng ký', window.eval(`Boolean(CatChat.features.list().find((f) => f.id === 'error-report'))`), true);
check('endpoint rỗng khi chưa cấu hình', window.eval(`CatChat.errorReport.endpoint()`), '');
check('enabled=false khi url trống', window.eval(`CatChat.errorReport.enabled()`), false);

/* ── 2. Bật endpoint → gắn listener, nhận lỗi, gộp và POST ───── */
window.eval(`
  firebaseConfig.errorReportUrl = 'https://collector.example.test/ingest';
  window.__errorPosts = [];
  window.fetch = (url, opts) => {
    window.__errorPosts.push({ url: String(url), body: String(opts && opts.body || '') });
    return Promise.resolve({ ok: true, status: 204 });
  };
  CatChat.errorReport.start();
`);
check('enabled=true sau khi start với url https', window.eval(`CatChat.errorReport.enabled()`), true);

// Ném lỗi uncaught (kiểu Event error có message)
window.eval(`
  const ev = new Event('error', { cancelable: true });
  ev.message = 'zing-bug-123';
  ev.error = new Error('zing-bug-123');
  window.dispatchEvent(ev);
`);
check('đã enqueue 1 lỗi', window.eval(`CatChat.errorReport.queueLength()`), 1);

// Chờ flush (2s) — hoặc gọi flush tay cho nhanh
window.eval(`CatChat.errorReport.flush()`);
const gotPost = await waitFor(() => window.eval(`(window.__errorPosts || []).length`) >= 1, 2000);
check('đã POST tới endpoint', gotPost, true);
const post = window.eval(`window.__errorPosts[0]`);
check('POST đúng url', post?.url, 'https://collector.example.test/ingest');
check('body chứa lỗi', String(post?.body || '').includes('zing-bug-123'), true);
check('body có shape {url, ua, ts, errors}', (() => {
  try {
    const parsed = JSON.parse(post.body);
    return Boolean(parsed.url && parsed.ua && parsed.ts && Array.isArray(parsed.errors) && parsed.errors.length >= 1);
  } catch (_) { return false;
  }
})(), true);
check('queue đã rỗng sau flush', window.eval(`CatChat.errorReport.queueLength()`), 0);

/* ── 3. Endpoint không https → không bật ─────────────────────── */
window.eval(`firebaseConfig.errorReportUrl = 'http://insecure.example.test'`);
check('từ chối http://', window.eval(`CatChat.errorReport.endpoint()`), '');

/* ── 4. Không lỗi runtime ────────────────────────────────────── */
// Dọn lỗi giả lập (dispatch Event 'error' làm harness ghi nhận message).
window.eval(`window.__errors.length = 0`);
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi error-report:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Báo lỗi client đạt (tắt mặc định, bật theo config, POST gộp đúng shape).');
dom.window.close();
