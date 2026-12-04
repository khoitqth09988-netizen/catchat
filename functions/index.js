/* CatChat · Cloud Function xoá tài khoản Firebase Auth (tuỳ chọn).
   Trình duyệt không thể xoá tài khoản Auth của người khác — chỉ Admin SDK làm được.
   Hàm này là bước cuối của tính năng "admin xoá tài khoản thành viên" trong app.

   Deploy:
     cd functions && npm install
     firebase deploy --only functions:deleteUserAccount
   Sau đó bật `enableAccountDeletionFunction: true` trong assets/js/app/config.js.

   Bảo vệ: chỉ tài khoản có custom claim `admin === true`, hoặc email nằm trong ADMIN_EMAILS,
   hoặc UID có /admins/<uid> = true mới gọi được. Không ai tự xoá được chính mình. */
'use strict';

const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();

const ADMIN_EMAILS = ['admin@com.vn'];
const REGION = 'us-central1';

exports.deleteUserAccount = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Cần đăng nhập.');
    }

    const caller = context.auth;
    const callerIsAdmin =
      caller.token?.admin === true ||
      ADMIN_EMAILS.includes(caller.token?.email || '') ||
      (await admin.database().ref(`admins/${caller.uid}`).once('value')).val() === true;

    if (!callerIsAdmin) {
      throw new functions.https.HttpsError('permission-denied', 'Chỉ quản trị viên được xoá tài khoản.');
    }

    const uid = String(data?.uid || '').trim();
    if (!uid) {
      throw new functions.https.HttpsError('invalid-argument', 'Thiếu uid.');
    }
    if (uid === caller.uid) {
      throw new functions.https.HttpsError('failed-precondition', 'Không thể tự xoá tài khoản đang đăng nhập.');
    }

    const targetIsAdmin = (await admin.database().ref(`admins/${uid}`).once('value')).val() === true;
    if (targetIsAdmin) {
      throw new functions.https.HttpsError('failed-precondition', 'Hạ quyền admin của thành viên này trước khi xoá.');
    }

    let deleted = false;
    try {
      await admin.auth().deleteUser(uid);
      deleted = true;
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        deleted = true;
      } else {
        throw new functions.https.HttpsError('internal', `Không xoá được tài khoản Auth: ${error.message}`);
      }
    }

    // Dọn nốt dữ liệu phía server cho chắc, kể cả khi client đã dọn.
    const db = admin.database();
    await Promise.allSettled([
      db.ref(`members/${uid}`).remove(),
      db.ref(`memberEmails/${uid}`).remove(),
      db.ref(`mutes/${uid}`).remove(),
      db.ref(`admins/${uid}`).remove(),
      db.ref(`deletedUsers/${uid}/authDeleted`).set(true),
      db.ref(`deletedUsers/${uid}/authDeletedAt`).set(admin.database.ServerValue.TIMESTAMP)
    ]);

    await db.ref('adminLog').push({
      type: 'deleteAccount',
      detail: `Xoá tài khoản Auth của UID ${uid}`.slice(0, 220),
      targetUid: uid,
      adminUid: caller.uid,
      adminName: (caller.token?.name || caller.token?.email || 'Quản trị viên').slice(0, 32),
      timestamp: admin.database.ServerValue.TIMESTAMP
    });

    return { deleted: true, uid };
  });

/* ────────────────────────────────────────────────────────────────
   Định danh thiết bị / IP (tuỳ chọn, cần deploy để chặn được IP thật).

   getClientIdentity  — trả về mã IP đã băm (không lộ IP thô cho trình duyệt).
                        Bật `enableIdentityFunction: true` trong config.js sau khi deploy.
   enforceIdentityLock — admin dọn toàn bộ tài khoản trong một khoá định danh.
   onIdentityLedgerWrite — tự khoá + tự xoá khi một thiết bị tạo quá 2 tài khoản,
                        kể cả khi client không chạy (server là nơi quyết định).

   Biến môi trường: IDENTITY_SALT (chuỗi bí mật, đặt bằng
   firebase functions:config:set identity.salt="..." hoặc biến môi trường mới).
   ──────────────────────────────────────────────────────────────── */
const crypto = require('crypto');

const MAX_ACCOUNTS_PER_IDENTITY = 2;

function identitySalt() {
  const cfg = (() => {
    try { return functions.config().identity || {}; } catch (_) { return {}; }
  })();
  return process.env.IDENTITY_SALT || cfg.salt || 'catchat-identity-salt';
}

function hashIp(ip) {
  return crypto.createHash('sha256').update(`${identitySalt()}|${ip || 'unknown'}`).digest('hex').slice(0, 32);
}

async function isAdminUid(uid) {
  if (!uid) return false;
  const snap = await admin.database().ref(`admins/${uid}`).once('value');
  return snap.val() === true;
}

exports.getClientIdentity = functions
  .region(REGION)
  .https.onCall(async (_data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Cần đăng nhập.');
    }
    const raw = context.rawRequest?.ip || context.rawRequest?.connection?.remoteAddress || '';
    const ip = String(raw).replace(/^::ffff:/, '');
    return { ipHash: hashIp(ip) };
  });

exports.enforceIdentityLock = functions
  .region(REGION)
  .https.onCall(async (data, context) => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'Cần đăng nhập.');
    }
    const callerIsAdmin =
      context.auth.token?.admin === true ||
      ADMIN_EMAILS.includes(context.auth.token?.email || '') ||
      (await isAdminUid(context.auth.uid));
    if (!callerIsAdmin) {
      throw new functions.https.HttpsError('permission-denied', 'Chỉ quản trị viên được dọn khoá định danh.');
    }
    const hash = String(data?.hash || '').trim();
    if (!hash) throw new functions.https.HttpsError('invalid-argument', 'Thiếu mã định danh.');

    const db = admin.database();
    const lock = (await db.ref(`identityLocks/${hash}`).once('value')).val() || {};
    const uids = Object.keys(lock.uids || {}).filter((uid) => uid !== context.auth.uid);
    const results = [];
    for (const uid of uids) {
      if (await isAdminUid(uid)) {
        results.push({ uid, deleted: false, reason: 'admin' });
        continue;
      }
      try { await admin.auth().deleteUser(uid); } catch (_) { /* có thể đã bị xoá */ }
      await Promise.allSettled([
        db.ref(`members/${uid}`).remove(),
        db.ref(`memberEmails/${uid}`).remove(),
        db.ref(`mutes/${uid}`).remove(),
        db.ref(`memberIdentity/${uid}`).remove(),
        db.ref(`deletedUsers/${uid}`).set({
          uid,
          reason: lock.reason || 'Vượt hạn mức định danh.',
          deletedBy: context.auth.uid,
          deletedAt: admin.database.ServerValue.TIMESTAMP,
          authDeleted: true
        })
      ]);
      results.push({ uid, deleted: true });
    }
    await db.ref('adminLog').push({
      type: 'deleteAccount',
      detail: `Dọn ${results.filter((r) => r.deleted).length} tài khoản trong khoá định danh ${hash.slice(0, 12)}`.slice(0, 220),
      adminUid: context.auth.uid,
      timestamp: admin.database.ServerValue.TIMESTAMP
    });
    return { hash, results };
  });

/** Tự động khoá khi một thiết bị vượt hạn mức, chạy ở phía máy chủ. */
exports.onIdentityLedgerWrite = functions
  .region(REGION)
  .database.ref('/identityLedger/{deviceHash}/{uid}')
  .onWrite(async (change, context) => {
    if (!change.after.exists()) return null;
    const { deviceHash } = context.params;
    const db = admin.database();
    const entries = (await db.ref(`identityLedger/${deviceHash}`).once('value')).val() || {};
    const uids = Object.keys(entries).slice(0, 50);
    if (uids.length <= MAX_ACCOUNTS_PER_IDENTITY) return null;

    const reason = `Tự khoá: thiết bị ${deviceHash.slice(0, 8)}… đã tạo quá ${MAX_ACCOUNTS_PER_IDENTITY} tài khoản.`;
    const uidsMap = uids.reduce((acc, uid) => { acc[uid] = true; return acc; }, {});
    await db.ref(`identityLocks/${deviceHash}`).set({
      kind: 'device',
      reason,
      at: admin.database.ServerValue.TIMESTAMP,
      by: 'server',
      uids: uidsMap
    });

    for (const uid of uids) {
      if (await isAdminUid(uid)) continue;
      await db.ref(`bans/${uid}`).set({
        reason,
        bannedBy: 'server',
        bannedAt: admin.database.ServerValue.TIMESTAMP,
        permanent: true,
        identityLock: deviceHash
      });
      try { await admin.auth().deleteUser(uid); } catch (_) { /* đã xoá trước đó */ }
      await Promise.allSettled([
        db.ref(`members/${uid}`).remove(),
        db.ref(`memberEmails/${uid}`).remove(),
        db.ref(`mutes/${uid}`).remove(),
        db.ref(`memberIdentity/${uid}`).remove()
      ]);
    }

    await db.ref('adminLog').push({
      type: 'ban',
      detail: `${reason} Đã xoá ${uids.length} tài khoản.`.slice(0, 220),
      adminUid: 'server',
      timestamp: admin.database.ServerValue.TIMESTAMP
    });
    return null;
  });

/* ────────────────────────────────────────────────────────────────
   Thông báo đẩy (FCM Web Push) — đọc /pushTokens rồi gửi khi có tin mới.

   Client (assets/js/features/push.js) lưu token khi người dùng bật;
   hai trigger dưới đây bắn thông báo cho MỌI token (trừ người gửi).
   Không gửi khi: thiếu nội dung, vượt hạn mức 20 lần/phút/uid, hoặc
   không có token nào — server không bao giờ tin dữ liệu từ trình duyệt
   để tự cho phép gửi (đây là nơi quyết định, không phải client).

   Bật ở client: enablePushNotifications + fcmVapidKey trong config.js.
   ──────────────────────────────────────────────────────────────── */
const PUSH_MAX_PER_MINUTE = 20;
const PUSH_BATCH = 500; // giới hạn của sendEachForMulticast

/** Chặn một uid đốt quota FCM bằng cách ghi tin ầm ầm (transaction ≈ atomic). */
async function takePushQuota(db, uid) {
  if (!uid) return true;
  const bucket = Math.floor(Date.now() / 60000);
  const ref = db.ref(`pushRate/${uid}`);
  try {
    const result = await ref.transaction((current) => {
      const slot = current && typeof current === 'object' ? current : { bucket: 0, count: 0 };
      if (slot.bucket === bucket) {
        if ((slot.count || 0) >= PUSH_MAX_PER_MINUTE) return; // vượt hạn mức → bỏ qua
        return { bucket, count: (slot.count || 0) + 1 };
      }
      return { bucket, count: 1 };
    });
    return Boolean(result && result.committed);
  } catch (_) {
    // Lỗi transaction không được chặn tin — chỉ bỏ qua việc đẩy.
    return false;
  }
}

function pushLinkFor(channelId, kind) {
  if (kind === 'announcement') return '/?view=announcements';
  const channel = String(channelId || 'general');
  return channel === 'general' ? '/?view=chat' : `/?view=chat&channel=${encodeURIComponent(channel)}`;
}

async function sendPushForNewMessage(channelId, messageId, message) {
  if (!message || typeof message !== 'object') return null;
  const kind = String(message.kind || 'message');
  if (kind !== 'message' && kind !== 'announcement') return null;
  const text = String(message.text || '').trim();
  const hasImage = typeof message.imageURL === 'string' && message.imageURL.length > 0;
  if (!text && !hasImage) return null;

  const db = admin.database();
  const authorUid = String(message.uid || '');
  if (!(await takePushQuota(db, authorUid))) return null;

  const tokensSnap = await db.ref('pushTokens').once('value');
  const tokensByUid = tokensSnap.val();
  if (!tokensByUid || typeof tokensByUid !== 'object') return null;

  const recipients = [];
  for (const [ownerUid, entries] of Object.entries(tokensByUid)) {
    if (!ownerUid || ownerUid === authorUid) continue; // không tự báo cho người gửi
    if (!entries || typeof entries !== 'object') continue;
    for (const entry of Object.values(entries)) {
      const token = entry && typeof entry.token === 'string' ? entry.token : '';
      if (token.length >= 20 && token.length <= 4096) recipients.push({ ownerUid, token });
    }
  }
  if (!recipients.length) return null;

  const authorName = String(message.name || (kind === 'announcement' ? 'Quản trị viên' : 'Thành viên')).slice(0, 60);
  const channelLabel = kind === 'announcement' || channelId === 'general'
    ? ''
    : ` · #${String(channelId).slice(0, 32)}`;
  const title = `${authorName}${channelLabel}`;
  const body = (text || '[Ảnh đính kèm]').slice(0, 180);
  const link = pushLinkFor(channelId, kind);
  const messageIdStr = String(messageId || '').slice(0, 128);

  const payload = {
    notification: { title, body, icon: '/assets/icons/icon-192.png' },
    data: {
      kind,
      channelId: String(channelId || 'general'),
      messageId: messageIdStr,
      url: link
    },
    webpush: {
      fcmOptions: { link },
      notification: {
        badge: '/assets/icons/icon-192.png',
        tag: `catchat-${messageIdStr || 'msg'}`,
        renotify: false
      }
    }
  };

  const stale = [];
  for (let offset = 0; offset < recipients.length; offset += PUSH_BATCH) {
    const batch = recipients.slice(offset, offset + PUSH_BATCH);
    let response;
    try {
      response = await admin.messaging().sendEachForMulticast({ ...payload, tokens: batch.map((item) => item.token) });
    } catch (_) {
      break; // lỗi hạ tầng (quota FCM…) — thử lần sau, không xoá token
    }
    if (!response || !Array.isArray(response.responses)) continue;
    response.responses.forEach((result, index) => {
      if (result && result.success) return;
      const code = String((result && result.error && result.error.code) || '');
      if (
        code.includes('registration-token-not-registered')
        || code.includes('registration-token-not-valid')
        || code.includes('invalid-argument')
      ) {
        stale.push(batch[index]);
      }
    });
  }

  // Dọn token đã chết để lần sau không gửi cho rác.
  await Promise.all(stale.map(async ({ ownerUid, token }) => {
    try {
      const owned = await db.ref(`pushTokens/${ownerUid}`).orderByChild('token').equalTo(token).once('value');
      const updates = {};
      owned.forEach((child) => { updates[child.key] = null; });
      if (Object.keys(updates).length) await db.ref(`pushTokens/${ownerUid}`).update(updates);
    } catch (_) { /* token rác không xoá được thì lần sau tự loại khi gửi */ }
  }));
  return null;
}

/** Tin trong kênh (#…) — gồm cả “general”. */
exports.onChannelMessagePush = functions
  .region(REGION)
  .database.ref('/channelMessages/{channelId}/{messageId}')
  .onCreate((snapshot, context) => sendPushForNewMessage(
    context.params.channelId,
    context.params.messageId,
    snapshot.val()
  ));

/** Tin chung + thông báo toàn máy chủ (node /messages). */
exports.onGeneralMessagePush = functions
  .region(REGION)
  .database.ref('/messages/{messageId}')
  .onCreate((snapshot, context) => sendPushForNewMessage(
    'general',
    context.params.messageId,
    snapshot.val()
  ));

/* ────────────────────────────────────────────────────────────────
   Chống spam gửi tin Ở SERVER (P0): client ghi thẳng vào RTDB cho mượt,
   nhưng onCreate dưới đây là nơi quyết định tin có được GIỮ lại hay không.
   Vượt 12 tin / 10 giây / uid → xoá ngay tin vừa ghi + ghi /rateViolations.
   Gọi thẳng REST API cũng vậy — Rules validate hình thức, trigger này chặn
   tần suất. Logic thuần nằm ở rate-limit.js (có test riêng). */
const { nextRateState, MESSAGE_RATE_MAX, MESSAGE_RATE_WINDOW_MS } = require('./rate-limit');

async function enforceMessageRate(snapshot, authorUid) {
  if (!authorUid || !snapshot || !snapshot.ref) return null;
  const db = admin.database();
  // Admin được miễn: kiểm duyệt/announcement không bị kẹt bởi hạn mức thường.
  if (await isAdminUid(authorUid)) return null;

  const bucket = Math.floor(Date.now() / MESSAGE_RATE_WINDOW_MS);
  const rateRef = db.ref(`messageRate/${authorUid}/${bucket}`);
  let blocked = false;
  try {
    const result = await rateRef.transaction((current) => {
      const next = nextRateState(current, Date.now());
      if (!next.allowed) return; // vượt hạn mức → abort, không ghi
      return { bucket: next.bucket, count: next.count };
    });
    blocked = !result || !result.committed;
  } catch (_) {
    // Lỗi transaction: KHÔNG xoá tin của người dùng thật (fail-open).
    return null;
  }
  if (!blocked) return null;

  // Vượt hạn mức: xoá tin vừa tạo và để lại dấu vết cho admin.
  try { await snapshot.ref.remove(); } catch (_) { /* đã bị xoá */ }
  try {
    await db.ref('rateViolations').push({
      uid: String(authorUid),
      path: String(snapshot.ref.toString()).slice(0, 300),
      limit: MESSAGE_RATE_MAX,
      windowMs: MESSAGE_RATE_WINDOW_MS,
      at: admin.database.ServerValue.TIMESTAMP
    });
  } catch (_) { /* ghi vết lỗi không được chặn luồng chính */ }
  return null;
}

/** Tin trong kênh — chặn tần suất trước/đồng thời với việc đẩy thông báo. */
exports.enforceChannelMessageRate = functions
  .region(REGION)
  .database.ref('/channelMessages/{channelId}/{messageId}')
  .onCreate((snapshot) => {
    const message = snapshot.val() || {};
    return enforceMessageRate(snapshot, String(message.uid || ''));
  });

/** Tin chung + thông báo ở node /messages. */
exports.enforceGeneralMessageRate = functions
  .region(REGION)
  .database.ref('/messages/{messageId}')
  .onCreate((snapshot) => {
    const message = snapshot.val() || {};
    return enforceMessageRate(snapshot, String(message.uid || ''));
  });
