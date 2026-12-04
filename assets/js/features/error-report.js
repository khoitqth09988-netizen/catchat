/* CatChat · Báo lỗi phía client (tù chọn — tắt mặc định).
   Khi `firebaseConfig.errorReportUrl` có giá trị HTTPS, mọi lỗi uncaught /
   promise rejection được gộp (giãn 2s, tối đa 20 lỗi/phút) rồi POST JSON
   { url, ua, ts, errors: [...] } tới endpoint đó — dùng được với Sentry
   (envelope/tunnel), webhook Slack/Discord, hoặc collector riêng.
   Để trống → không lắng nghe, không gửi request nào. */
'use strict';

(() => {
  const MAX_BATCH = 10;
  const FLUSH_MS = 2000;
  const MAX_PER_MINUTE = 20;
  let queue = [];
  let flushTimer = 0;
  let sentThisMinute = 0;
  let minuteTimer = 0;
  let enabled = false;

  function endpoint() {
    try {
      const url = String(firebaseConfig?.errorReportUrl || '').trim();
      if (!url || !/^https:\/\//i.test(url)) return '';
      return url;
    } catch (_) {
      return '';
    }
  }

  function describe(event) {
    if (event?.reason) {
      const r = event.reason;
      return {
        type: 'unhandledrejection',
        message: String(r?.message || r || 'unknown rejection').slice(0, 300),
        stack: String(r?.stack || '').slice(0, 800)
      };
    }
    const error = event?.error || event?.message;
    return {
      type: 'error',
      message: String(event?.message || error?.message || error || 'unknown error').slice(0, 300),
      stack: String(error?.stack || '').slice(0, 800),
      filename: String(event?.filename || '').slice(0, 200),
      lineno: Number(event?.lineno || 0)
    };
  }

  function flush() {
    flushTimer = 0;
    const url = endpoint();
    if (!url || !queue.length) return;
    if (sentThisMinute >= MAX_PER_MINUTE) {
      queue = queue.slice(-MAX_BATCH);
      return;
    }
    const errors = queue.splice(0, MAX_BATCH);
    sentThisMinute += errors.length;
    if (!minuteTimer) {
      minuteTimer = window.setTimeout(() => {
        sentThisMinute = 0;
        minuteTimer = 0;
      }, 60_000);
    }
    const body = JSON.stringify({
      url: String(location.href || '').slice(0, 300),
      ua: String(navigator.userAgent || '').slice(0, 300),
      ts: Date.now(),
      errors
    });
    // Ưu tiên fetch (dễ kiểm thử, keepalive vẫn sống khi đóng tab);
    // sendBeacon là phương án dự phòng khi fetch không khả dụng.
    try {
      if (typeof fetch === 'function') {
        void fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true
        }).catch(() => {});
        return;
      }
    } catch (_) { /* rơi xuống beacon */ }
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }));
      }
    } catch (_) { /* endpoint chặn — bỏ qua, không được ném tiếp */ }
  }

  function enqueue(entry) {
    if (!enabled) return;
    queue.push(entry);
    if (queue.length > 50) queue.splice(0, queue.length - 50);
    if (!flushTimer) flushTimer = window.setTimeout(flush, FLUSH_MS);
  }

  function start() {
    if (enabled) return;
    if (!endpoint()) return;
    enabled = true;
    window.addEventListener('error', (event) => enqueue(describe(event)), { capture: true });
    window.addEventListener('unhandledrejection', (event) => enqueue(describe(event)), { capture: true });
    console.info('CatChat: đã bật báo lỗi client →', endpoint());
  }

  // Feature core (đăng ký muộn cũng được — boot đã có CatChat.features).
  if (window.CatChat?.features?.register) {
    CatChat.features.register({
      id: 'error-report',
      name: 'Báo lỗi client',
      description: 'Gửi lỗi uncaught tới errorReportUrl (tắt khi để trống).',
      start
    });
  } else {
    // Fallback: chờ DOMContentLoaded rồi tự bật.
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', start, { once: true });
    } else {
      start();
    }
  }

  window.CatChat = window.CatChat || {};
  CatChat.errorReport = {
    flush,
    start,
    enabled: () => enabled,
    queueLength: () => queue.length,
    endpoint
  };
})();
