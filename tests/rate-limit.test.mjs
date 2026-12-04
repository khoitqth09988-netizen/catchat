#!/usr/bin/env node
/* CatChat · Kiểm thử logic rate limit phía server (functions/rate-limit.js).
   Chạy: node tests/rate-limit.test.mjs — thuần Node, không cần Emulator/Firebase. */
import process from 'node:process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { nextRateState, rateBucket, MESSAGE_RATE_MAX, MESSAGE_RATE_WINDOW_MS } = require('../functions/rate-limit.js');

const failures = [];
const check = (name, actual, expected) => {
  const same = typeof actual === 'object' && actual !== null && typeof expected === 'object' && expected !== null
    ? JSON.stringify(actual) === JSON.stringify(expected)
    : actual === expected;
  if (!same) failures.push(`${name}: nhận ${JSON.stringify(actual)}, mong đợi ${JSON.stringify(expected)}`);
};

const NOW = 1_800_000_000_000;

check('cửa sổ 10 giây', MESSAGE_RATE_WINDOW_MS, 10_000);
check('hạn mức 12 tin/xô', MESSAGE_RATE_MAX, 12);
check('xô là floor(now/10s)', rateBucket(NOW), Math.floor(NOW / 10_000));

/* ── Xô mới / dữ liệu rác → đếm từ 1, luôn cho phép ─────────── */
check('tin đầu trong xô mới', nextRateState(null, NOW), { bucket: rateBucket(NOW), count: 1, allowed: true });
check('dữ liệu rác (chuỗi)', nextRateState('rác', NOW).count, 1);
check('dữ liệu rác (count NaN)', nextRateState({ bucket: rateBucket(NOW), count: 'x' }, NOW).count, 1);

/* ── Trong hạn mức ───────────────────────────────────────────── */
let state = { bucket: rateBucket(NOW), count: 0 };
for (let i = 1; i <= MESSAGE_RATE_MAX; i += 1) {
  state = nextRateState(state, NOW);
  check(`tin #${i} trong hạn mức`, state.allowed, true);
  check(`tin #${i} đếm đúng`, state.count, i);
}

/* ── Vượt hạn mức ────────────────────────────────────────────── */
const over = nextRateState(state, NOW);
check('tin vượt hạn mức bị chặn', over.allowed, false);
check('trạng thái vượt không làm count nhảy vọt khi abort', state.count, MESSAGE_RATE_MAX);

/* ── Qua xô khác → reset ─────────────────────────────────────── */
const later = NOW + MESSAGE_RATE_WINDOW_MS;
const fresh = nextRateState({ bucket: rateBucket(NOW), count: MESSAGE_RATE_MAX }, later);
check('xô mới cho phép lại', fresh.allowed, true);
check('xô mới đếm lại từ 1', fresh.count, 1);

/* ── Không gộp xô cũ vào xô mới ──────────────────────────────── */
const mixed = nextRateState({ bucket: rateBucket(NOW) - 5, count: 999 }, NOW);
check('xô cũ không chặn xô mới', mixed.allowed, true);

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi rate limit:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log(`\n✓ Rate limit server đạt (${MESSAGE_RATE_MAX} tin / ${MESSAGE_RATE_WINDOW_MS / 1000}s, có test reset xô và dữ liệu rác).`);
