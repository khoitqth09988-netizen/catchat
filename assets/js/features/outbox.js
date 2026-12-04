/* CatChat · Feature: hàng chờ gửi ngoại tuyến (outbox).
   Mục tiêu: mất mạng mà gõ Enter vẫn không mất tin — tin vào hàng chờ cục bộ
   (localStorage), có mạng là tự gửi lại theo đúng thứ tự.

   Vì sao cần: RTDB chỉ giữ write trong BỘ NHỚ trang — đóng tab khi đang “treo
   gửi” là mất tin, và khi offline thì await push() treo vô hạn nên ô soạn bị khoá.
   Hàng chờ này:
     · nhận tin sau MỌI bước kiểm tra/validate của composer (outgoingText đã chạy);
     · persist xuống localStorage (sống sót qua tải lại trang);
     • chỉ gửi lại tin của ĐÚNG uid đang đăng nhập (không gửi nhầm phiên khác);
     · giãn 1 giây/tin khi gửi lại để không vượt rate limit 12/10s ở server;
     · làm mới timestamp lúc gửi (Rules đòi timestamp trong 5 phút gần đây).

   Giao diện: dải “N tin chờ gửi” phía trên khung soạn + toast.
   Hook: authChanged (gắn/gỡ listener kết nối), không đụng luồng gửi cũ khi online. */
'use strict';

(() => {
  const STORAGE_KEY = 'catchat-outbox-v1';
  const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // bỏ tin cũ quá 7 ngày
  const FLUSH_GAP_MS = 1000; // >600ms (anti-flood client) và ≤10 tin/10s (server)

  /** @type {Array<object>} tin chờ của MỌI phiên — lọc theo uid khi hiển thị/gửi. */
  let items = [];
  let flushing = false;
  let attached = false;
  let connectedHandler = null;
  let bar = null;
  let countLabel = null;
  let clearButton = null;
  let flushDelayMs = FLUSH_GAP_MS;

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      items = Array.isArray(parsed) ? parsed.filter((item) => item && item.id && item.uid) : [];
    } catch (_) {
      items = [];
    }
  }

  function persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); } catch (_) { /* hết dung lượng */ }
  }

  function myItems() {
    const uid = currentUser?.uid || null;
    if (!uid) return [];
    return items.filter((item) => item.uid === uid);
  }

  /* ── Dải hiển thị trên khung soạn ──────────────────────────────────────── */
  function ensureBar() {
    if (bar && bar.isConnected) return bar;
    const form = document.getElementById('messageForm');
    if (!form) return null;
    bar = document.createElement('div');
    bar.id = 'outboxBar';
    bar.hidden = true;
    bar.setAttribute('role', 'status');
    countLabel = document.createElement('span');
    countLabel.id = 'outboxCount';
    clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.id = 'outboxClear';
    clearButton.textContent = 'Xoá hàng chờ';
    clearButton.addEventListener('click', () => {
      const uid = currentUser?.uid || null;
      if (!uid) return;
      items = items.filter((item) => item.uid !== uid);
      persist();
      refreshBar();
      toast('Đã xoá tin chờ gửi.', 'info');
    });
    bar.append(countLabel, clearButton);
    form.parentElement.insertBefore(bar, form);
    return bar;
  }

  function refreshBar() {
    const node = ensureBar();
    if (!node) return;
    const mine = myItems();
    if (!mine.length) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    countLabel.textContent = mine.length === 1
      ? '1 tin chờ gửi — sẽ tự động gửi khi có mạng'
      : `${mine.length} tin chờ gửi — sẽ tự động gửi khi có mạng`;
    clearButton.hidden = flushing;
  }

  /* ── Vào hàng chờ ──────────────────────────────────────────────────────── */
  function enqueue(entry) {
    if (!entry || !entry.uid) return null;
    const item = {
      id: `o${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      uid: String(entry.uid),
      channelId: String(entry.channelId || 'general'),
      kind: entry.kind === 'announcement' ? 'announcement' : 'message',
      text: String(entry.text || ''),
      queuedAt: Date.now()
    };
    if (entry.imageURL) {
      item.imageURL = String(entry.imageURL).slice(0, 4096);
      item.imageName = String(entry.imageName || 'Ảnh từ liên kết').slice(0, 120);
    }
    if (entry.replyTo) {
      item.replyTo = String(entry.replyTo).slice(0, 128);
      item.replyName = String(entry.replyName || '').slice(0, 32);
      item.replyText = String(entry.replyText || '').slice(0, 180);
    }
    items.push(item);
    persist();
    refreshBar();
    return item;
  }

  /* ── Gửi lại ───────────────────────────────────────────────────────────── */
  function targetRefFor(item) {
    if (item.kind === 'announcement') return generalMessagesRef || null;
    if (item.channelId === 'general') return generalMessagesRef || null;
    return database ? database.ref(`channelMessages/${item.channelId}`) : null;
  }

  async function deliver(item) {
    const ref = targetRefFor(item);
    if (!ref) throw Object.assign(new Error('Không có đường gửi.'), { code: 'no-ref' });
    // Rules đối chiếu name với /members/<uid>/name — lấy tên MỚI nhất lúc gửi.
    const name = await authorNameFor({ uid: item.uid });
    const message = {
      uid: item.uid,
      name,
      text: item.text,
      kind: item.kind,
      // ServerValue: server chốt giờ — Rules đòi timestamp trong 5 phút gần đây,
      // KHÔNG dùng giờ đã lưu lúc xếp hàng (offline lâu sẽ bị từ chối).
      timestamp: currentTimestamp()
    };
    if (item.imageURL) {
      message.imageURL = item.imageURL;
      message.imageName = item.imageName || 'Ảnh từ liên kết';
    }
    if (item.replyTo) {
      message.replyTo = item.replyTo;
      message.replyName = item.replyName || '';
      message.replyText = item.replyText || '';
    }
    await ref.push(message);
    if (item.kind === 'announcement') {
      void logAdminAction('announcement', `Đăng thông báo (hàng chờ): ${String(item.text).slice(0, 120)}`);
    } else if (typeof isDirectMessage !== 'function' || !isDirectMessage(item.channelId)) {
      void writeChannelActivity(item.channelId, item.uid, item.text);
    }
  }

  function dropItem(id) {
    const index = items.findIndex((item) => item.id === id);
    if (index >= 0) items.splice(index, 1);
    persist();
    refreshBar();
  }

  async function flush(options = {}) {
    // assumeOnline: gọi từ event .info/connected — lúc đó snapshot ĐÃ là true,
    // biến connectionIsOnline có thể chưa kịp đổi (listener của session chạy sau).
    const assumeOnline = options?.assumeOnline === true;
    if (flushing || !currentUser || !database) return false;
    if (!assumeOnline && !connectionIsOnline) return false;
    const uid = currentUser.uid;
    flushing = true;
    refreshBar();
    let sent = 0;
    let failedHard = 0;
    try {
      // Vòng lặp while: items có thể đổi trong lúc await (enqueue mới…).
      while (true) {
        const next = items.find((item) => item.uid === uid);
        if (!next) break;
        if (Date.now() - next.queuedAt > MAX_AGE_MS) {
          dropItem(next.id);
          continue;
        }
        if (currentUser?.uid !== uid) break;
        try {
          await deliver(next);
          dropItem(next.id);
          sent += 1;
        } catch (error) {
          const code = String(error?.code || '');
          const message = String(error?.message || '');
          const permanent = code === 'PERMISSION_DENIED'
            || /permission_denied/i.test(message)
            || code === 'no-ref'
            || /kênh không tồn tại|channel.*not/i.test(message);
          if (permanent) {
            // Rules từ chối vĩnh viễn (kênh bị xoá, bị mute…) — giữ thì chỉ lỗi lặp.
            dropItem(next.id);
            failedHard += 1;
          } else {
            // Lỗi mạng/thoát giữa chừng: dừng, chờ lần online kế tiếp.
            break;
          }
        }
        if (flushDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, flushDelayMs));
      }
    } finally {
      flushing = false;
      refreshBar();
    }
    if (sent > 0) toast(`Đã gửi ${sent} tin từ hàng chờ ngoại tuyến.`, 'success');
    if (failedHard > 0) toast(`${failedHard} tin trong hàng chờ không gửi được (kênh/quyền đã đổi).`, 'error');
    return sent > 0;
  }

  /* ── Lắng nghe kết nối ─────────────────────────────────────────────────── */
  function attach() {
    if (attached || !database) return;
    attached = true;
    const ref = database.ref('.info/connected');
    connectedHandler = (snapshot) => {
      if (snapshot.val() === true && myItems().length) void flush({ assumeOnline: true });
    };
    ref.on('value', connectedHandler, () => { /* mất kết nối: im lặng, chờ lần sau */ });
    // Vào phiên mà đã online sẵn (hoặc còn hàng chờ từ phiên trước) → gửi ngay.
    if (connectionIsOnline && myItems().length) void flush();
  }

  function detach() {
    if (!attached) return;
    attached = false;
    try {
      if (database && connectedHandler) database.ref('.info/connected').off('value', connectedHandler);
    } catch (_) { /* đã dọn khi logout */ }
    connectedHandler = null;
  }

  /* ── Đăng ký tính năng ─────────────────────────────────────────────────── */
  CatChat.features.register({
    id: 'outbox',
    name: 'Hàng chờ ngoại tuyến',
    description: 'Giữ tin khi mất mạng và tự gửi lại khi có kết nối.',
    start() {
      load();
      ensureBar();
      refreshBar();
      CatChat.actions.register({
        id: 'outbox-flush',
        label: 'Gửi ngay hàng chờ ngoại tuyến',
        hint: 'Thử gửi lại các tin đang chờ (cần có mạng)',
        icon: 'send',
        group: 'Hành động',
        when: () => Boolean(currentUser) && myItems().length > 0,
        run() {
          if (!connectionIsOnline) {
            toast('Vẫn đang mất kết nối — hàng chờ sẽ tự gửi khi có mạng.', 'info');
            return;
          }
          void flush();
        }
      });
      CatChat.actions.register({
        id: 'outbox-status',
        label: 'Xem hàng chờ ngoại tuyến',
        hint: 'Số tin đang chờ gửi trên tài khoản này',
        icon: 'send',
        group: 'Hành động',
        when: () => Boolean(currentUser),
        run() {
          const n = myItems().length;
          toast(n ? `${n} tin đang chờ có mạng để gửi.` : 'Không có tin nào trong hàng chờ.', 'info');
        }
      });
    },
    authChanged() {
      // Đổi phiên: gỡ listener cũ, gắn lại cho phiên mới (nếu còn database).
      detach();
      load();
      refreshBar();
      if (currentUser) attach();
    },
    /** Dùng cho composer + test. */
    enqueue(entry) { return enqueue(entry); },
    flush() { return flush(); },
    list() { return myItems().map((item) => ({ ...item })); },
    count() { return myItems().length; },
    /** Test: giãn thời gian giữa các lần gửi lại. */
    setFlushDelay(ms) { flushDelayMs = Math.max(0, Number(ms) || 0); }
  });

  // Namespace tiện ích cho composer.js và test (không phụ thuộc hook nào khác).
  CatChat.outbox = {
    enqueue: (entry) => enqueue(entry),
    flush: () => flush(),
    list: () => myItems().map((item) => ({ ...item })),
    count: () => myItems().length,
    setFlushDelay: (ms) => { flushDelayMs = Math.max(0, Number(ms) || 0); }
  };
})();
