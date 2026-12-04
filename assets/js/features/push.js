/* CatChat · Feature: thông báo đẩy (Firebase Cloud Messaging / Web Push).
   Mục tiêu: đóng tab vẫn nhận được tin nhắn và thông báo toàn máy chủ.

   Bật (cần cả hai trong assets/js/app/config.js):
     1) enablePushNotifications: true
     2) fcmVapidKey — Firebase Console → Cloud Messaging → Web Push certificates
   Kèm server: Cloud Function `onChannelMessagePush` / `onGeneralMessagePush`
   trong functions/index.js đọc /pushTokens và gửi FCM.

   Cách hoạt động:
     · Người dùng bật trong hộp thoại giao diện (themeExtras) hoặc bảng lệnh Alt+K.
     · Khi bật: xin quyền Notification → lấy FCM token → lưu
       /pushTokens/<uid>/<khóa-băm> = { token, at, platform }.
     · Đăng xuất: gỡ toàn bộ token của uid đó (không nhận thông báo khi đã đăng xuất).
     · Đăng nhập lại (pref vẫn "1" + quyền còn hiệu lực): tự đăng ký lại token.
     · Tab đang mở ở đúng kênh tin → bỏ qua (app đã có toast/divider); tab ẩn hoặc
       đang ở kênh khác → hiện thông báo hệ thống.
     · Khi tắt (mặc định): không tải SDK, không xin quyền, không ghi gì cả.

   Không có Secrets trong file này — apiKey Firebase là public theo thiết kế.
   VAPID key cũng là public; thứ giữ quyền gửi là server key phía Cloud Function. */
'use strict';

(() => {
  const PREF_KEY = 'catchat-push-v1';
  const MESSAGING_SDK = 'https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js';
  const TOKEN_MAX_LENGTH = 4096;

  /** Ưu tiên người dùng đã lưu (đã từng bật/tắt). Khác với cờ cấu hình trên máy chủ. */
  let wantPush = false;
  let messaging = null;
  let watchingForeground = false;
  let lastUid = null;
  let busy = false;

  function configEnabled() {
    try { return firebaseConfig?.enablePushNotifications === true; } catch (_) { return false; }
  }

  function vapidKey() {
    try { return String(firebaseConfig?.fcmVapidKey || ''); } catch (_) { return ''; }
  }

  function loadPref() {
    try { wantPush = localStorage.getItem(PREF_KEY) === '1'; } catch (_) { wantPush = false; }
  }

  function savePref() {
    try { localStorage.setItem(PREF_KEY, wantPush ? '1' : '0'); } catch (_) { /* riêng tư bị chặn */ }
  }

  function notificationSupported() {
    return typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function';
  }

  /* ── Khóa an toàn cho FCM token ───────────────────────────────────────────
     Firebase cấm `.` `#` `$` `[` `]` `/` trong khoá nút. FCM token có thể chứa
     ký tự đó, nên băm SHA-256 (hoặc mã hoá an toàn khi Web Crypto thiếu). */
  async function tokenKey(token) {
    try {
      if (globalThis.crypto?.subtle) {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
        return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
      }
    } catch (_) { /* rơi xuống cách an toàn bên dưới */ }
    return String(token).replace(/[^a-zA-Z0-9_-]/g, (char) => `x${char.charCodeAt(0).toString(16)}x`);
  }

  async function ensureMessaging() {
    if (messaging) return messaging;
    if (typeof firebase === 'undefined' || !firebase.database) throw new Error('Firebase chưa sẵn sàng.');
    if (!firebase.messaging) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = MESSAGING_SDK;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Không tải được Firebase Messaging SDK.'));
        document.head.appendChild(script);
      });
    }
    if (typeof firebase.messaging.isSupported === 'function' && !firebase.messaging.isSupported()) {
      throw new Error('Trình duyệt này chưa hỗ trợ thông báo đẩy.');
    }
    messaging = firebase.messaging();
    return messaging;
  }

  async function saveToken(rawToken) {
    if (!currentUser?.uid || !database) throw new Error('Cần đăng nhập để lưu mã nhận thông báo.');
    if (!rawToken || rawToken.length > TOKEN_MAX_LENGTH) throw new Error('Mã nhận thông báo không hợp lệ.');
    const key = await tokenKey(rawToken);
    await database.ref(`pushTokens/${currentUser.uid}/${key}`).set({
      token: rawToken,
      at: firebase.database.ServerValue.TIMESTAMP,
      platform: 'web'
    });
  }

  async function removeTokens(uid) {
    if (!uid || !database) return;
    try { await database.ref(`pushTokens/${uid}`).remove(); } catch (error) {
      console.warn('Không gỡ được token đẩy:', error);
    }
  }

  /* ── Thông báo khi tab đang mở nhưng không ở kênh đó ──────────────────────
     Đúng kênh + đang thấy trang → app tự có “tin nhắn mới”/toast, bỏ qua để
     khỏi báo trùng. Kênh khác hoặc tab ẩn → hiện thông báo hệ thống. */
  function shouldShowForegroundNotification(payload) {
    const data = payload?.data || {};
    const visible = document.visibilityState === 'visible';
    if (!visible) return true;
    const channelId = String(data.channelId || '');
    if (channelId && channelId === activeChannelId && workspaceView === 'chat' && !announcementMode) return false;
    if (String(data.kind || '') === 'announcement' && announcementMode) return false;
    return true;
  }

  function showForegroundNotification(payload) {
    if (!shouldShowForegroundNotification(payload)) return;
    const notification = payload?.notification || {};
    const data = payload?.data || {};
    const title = String(notification.title || 'CatChat');
    const body = String(notification.body || '');
    try {
      if (notificationSupported() && Notification.permission === 'granted') {
        const options = {
          body,
          icon: './assets/icons/icon-192.png',
          badge: './assets/icons/icon-192.png',
          tag: String(data.messageId || data.channelId || 'catchat'),
          data: { url: String(data.url || './') }
        };
        // jsdom / trình duyệt cũ có thể ném — fallback sang toast phía dưới.
        const instance = new Notification(title, options);
        instance.onclick = () => { try { instance.close(); } catch (_) { /* bỏ qua */ } focusApp(data.url); };
        return;
      }
    } catch (_) { /* rơi xuống toast */ }
    toast(`${title}: ${body || 'Có tin nhắn mới'}`, 'info');
  }

  function focusApp(url) {
    try {
      if (window.focus) window.focus();
      const target = String(url || './');
      if (target && target !== './') window.location.href = target;
    } catch (_) { /* bỏ qua */ }
  }

  function watchForeground() {
    if (watchingForeground || !messaging) return;
    watchingForeground = true;
    try {
      messaging.onMessage((payload) => {
        try { showForegroundNotification(payload); } catch (error) {
          console.warn('Không hiện được thông báoForeground:', error);
        }
      });
    } catch (error) {
      watchingForeground = false;
      console.warn('Không gắn được onMessage:', error);
    }
  }

  /* ── Bật / tắt ──────────────────────────────────────────────────────────── */
  async function enablePush() {
    if (busy) return false;
    if (!configEnabled()) {
      toast('Thông báo đẩy chưa bật trên máy chủ: đặt enablePushNotifications: true trong config.js.', 'error');
      return false;
    }
    if (!vapidKey()) {
      toast('Thiếu fcmVapidKey trong config.js (Firebase Console → Cloud Messaging → Web Push certificates).', 'error');
      return false;
    }
    if (!currentUser) {
      toast('Cần đăng nhập để bật thông báo đẩy.', 'error');
      return false;
    }
    if (!notificationSupported()) {
      toast('Trình duyệt này không hỗ trợ thông báo đẩy.', 'error');
      return false;
    }
    busy = true;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        toast('Trình duyệt đang chặn quyền thông báo. Cho phép trong cài đặt trang rồi thử lại.', 'error');
        return false;
      }
      await ensureMessaging();
      const rawToken = await messaging.getToken({ vapidKey: vapidKey() });
      if (!rawToken) throw new Error('Không lấy được mã nhận thông báo.');
      await saveToken(rawToken);
      wantPush = true;
      savePref();
      watchForeground();
      toast('Đã bật thông báo đẩy — bạn sẽ nhận tin kể cả khi tắt tab.', 'success');
      refreshToggleUi(true);
      return true;
    } catch (error) {
      console.warn('Bật thông báo đẩy lỗi:', error);
      wantPush = false;
      savePref();
      refreshToggleUi(false);
      toast(`Không bật được thông báo đẩy: ${error?.message || error}`, 'error');
      return false;
    } finally {
      busy = false;
    }
  }

  async function disablePush() {
    wantPush = false;
    savePref();
    if (currentUser) await removeTokens(currentUser.uid);
    refreshToggleUi(false);
    toast('Đã tắt thông báo đẩy.', 'info');
  }

  function refreshToggleUi(on) {
    document.querySelectorAll('[data-push-toggle]').forEach((button) => {
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
      button.textContent = on ? 'Đang bật' : 'Đang tắt';
    });
  }

  function togglePush() {
    if (wantPush) void disablePush();
    else void enablePush();
  }

  /* ── Phiên đổi: đăng ký token khi vào, gỡ khi đăng xuất ─────────────────── */
  async function onAuthChanged(user) {
    const uid = user?.uid || null;
    if (uid === lastUid) return;
    const previousUid = lastUid;
    lastUid = uid;
    if (previousUid && !uid) {
      // Đăng xuất: token của phiên trước không được nhận thông báo nữa.
      await removeTokens(previousUid);
      return;
    }
    if (!uid || !wantPush || !configEnabled() || !vapidKey()) return;
    if (!notificationSupported() || Notification.permission !== 'granted') {
      // Người dùng đã thu hồi quyền: tắt pref để lần sau không tự thử vô ích.
      if (notificationSupported() && Notification.permission === 'denied') {
        wantPush = false;
        savePref();
        refreshToggleUi(false);
      }
      return;
    }
    try {
      await ensureMessaging();
      const rawToken = await messaging.getToken({ vapidKey: vapidKey() });
      if (rawToken) await saveToken(rawToken);
      watchForeground();
      refreshToggleUi(true);
    } catch (error) {
      console.warn('Đăng ký lại token đẩy lỗi:', error);
    }
  }

  /* ── Đăng ký tính năng ──────────────────────────────────────────────────── */
  CatChat.features.register({
    id: 'push-notifications',
    name: 'Thông báo đẩy (FCM)',
    description: 'Nhận tin nhắn và thông báo khi tab đang tắt. Cần cấu hình FCM ở config.js.',
    start() {
      loadPref();
      CatChat.actions.register({
        id: 'push-toggle',
        label: 'Bật/tắt thông báo đẩy',
        hint: 'Nhận tin khi tab đang tắt (cần cấu hình FCM)',
        icon: 'bell',
        group: 'Thông báo',
        when: () => Boolean(currentUser),
        run() { togglePush(); }
      });
      // Bấm nút trong hộp thoại Giao diện (themeExtras dựng nút có data-push-toggle).
      document.addEventListener('click', (event) => {
        const button = event.target instanceof Element ? event.target.closest('[data-push-toggle]') : null;
        if (!button) return;
        togglePush();
      });
    },
    authChanged(user) {
      void onAuthChanged(user);
    },
    themeExtras(container) {
      const row = document.createElement('div');
      row.className = 'appearance-row';
      const label = document.createElement('span');
      label.className = 'appearance-label';
      label.textContent = 'Thông báo đẩy';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `appearance-toggle${wantPush ? ' on' : ''}`;
      button.dataset.pushToggle = '1';
      button.setAttribute('aria-pressed', String(wantPush));
      button.textContent = wantPush ? 'Đang bật' : 'Đang tắt';
      row.append(label, button);
      container.appendChild(row);
    }
  });
})();
