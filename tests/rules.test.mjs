#!/usr/bin/env node
/* CatChat · mô phỏng Rules Realtime Database (không cần Firebase Emulator).
   Chạy: node tests/rules.test.mjs

   Cách làm: biểu thức Rules gần như JS thuần (&&, ||, ===, .val(), .child(), now, auth…),
   nên chỉ cần:
     1. đổi `$var` → `vars.var`,
     2. đổi `.val().length` → `.valLength()`,
     3. chạy bằng new Function với các tham số root/newData/data/now/auth/vars.
   Mục tiêu không phải mô phỏng 100% Firebase, mà là chốt các quy tắc quan trọng:
   không giả danh admin, không ghi tin người khác, không đẩy timestamp tương lai,
   adminLog chỉ ghi thêm, khách chưa đăng nhập không ghi được gì. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RULES = JSON.parse(readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
const NOW = 1_800_000_000_000;

class Node {
  constructor(value) { this._value = value ?? null; }
  child(key) { return new Node(this._value && typeof this._value === 'object' ? this._value[key] : null); }
  val() { return this._value; }
  valLength() { return typeof this._value === 'string' ? this._value.length : 0; }
  exists() { return this._value !== null && this._value !== undefined; }
  isString() { return typeof this._value === 'string'; }
  isNumber() { return typeof this._value === 'number' && Number.isFinite(this._value); }
  isBoolean() { return typeof this._value === 'boolean'; }
  hasChildren(keys) {
    return Boolean(this._value) && typeof this._value === 'object'
      && keys.every((key) => this._value[key] !== null && this._value[key] !== undefined);
  }
}

const DB = {
  admins: { admin1: true },
  moderators: { mod1: true },
  members: {
    u1: { uid: 'u1', name: 'Mèo con' },
    u2: { uid: 'u2', name: 'admin' },
    admin1: { uid: 'admin1', name: 'Quản trị' }
  },
  channels: { general: { name: 'general' }, k1: { name: 'k1' } },
  displayNames: { 'meo-con': 'u1', admin: 'admin1' },
  adminBadges: { admin1: true },
  messages: { m1: { uid: 'u1', name: 'Mèo con', text: 'cũ', kind: 'message', timestamp: 1_700_000_000_000 } },
  channelMessages: { k1: { cm1: { uid: 'u1', name: 'Mèo con', text: 'cũ', kind: 'message', timestamp: 1_700_000_000_000 } } },
  adminLog: { log1: { type: 'edit', detail: 'x', adminUid: 'admin1', timestamp: 1_700_000_000_000 } }
};

const auth = (uid, email) => ({ uid, token: { email, admin: false } });
const AUTH_U1 = auth('u1', 'meo@x.vn');
const AUTH_U2 = auth('u2', 'ke@x.vn');
const AUTH_ADMIN = auth('admin1', 'admin@com.vn');
const AUTH_MOD = auth('mod1', 'mod@x.vn');

function evaluate(source, env) {
  let code = String(source);
  code = code.replace(/\$([A-Za-z0-9_]+)/g, 'vars.$1');
  code = code.replace(/\.val\(\)\.length/g, '.valLength()');
  let fn;
  try {
    fn = new Function('root', 'newData', 'data', 'now', 'auth', 'vars', `return Boolean(${code});`);
  } catch (error) {
    throw new Error(`Rules không dịch được: ${error.message}\n  ${source}`);
  }
  try {
    return fn(new Node(env.db ?? DB), new Node(env.new), new Node(env.old), env.now ?? NOW, env.auth, env.vars ?? {});
  } catch (_) {
    // Truy cập auth.uid khi chưa đăng nhập: Firebase coi biểu thức là sai, không phải lỗi.
    return false;
  }
}

/** Kiểm cả .write lẫn .validate của node. */
function allowed(node, env) {
  if (node['.write'] !== undefined && !evaluate(node['.write'], env)) return false;
  if (node['.validate'] !== undefined && !evaluate(node['.validate'], env)) return false;
  return true;
}

const MESSAGES = RULES.messages.$messageId;
const CHANNEL = RULES.channelMessages.$channelId.$messageId;
const LOG = RULES.adminLog.$entryId;

const message = (uid, name, extra = {}) => ({ uid, name, text: 'xin chào', kind: 'message', timestamp: NOW, ...extra });
const env = (a, next, prev = null, vars = {}) => ({ auth: a, new: next, old: prev, vars, now: NOW });

const cases = [];
const test = (label, expected, run) => cases.push({ label, expected, run });

/* Tên hiển thị duy nhất (tên kiểu “admin” do client không giữ khoá, xem features/name-guard.js) */
const DISPLAY = RULES.displayNames.$slug;
test('thành viên thường vẫn giữ được tên riêng của mình', true,
  () => allowed(DISPLAY, env(AUTH_U1, 'u1', null, { slug: 'meo-con' })));
test('không giữ chỗ tên cho uid khác', false,
  () => allowed(DISPLAY, env(AUTH_U2, 'u1', null, { slug: 'meo-con' })));
test('không cướp tên người khác đã giữ', false,
  () => allowed(DISPLAY, env(AUTH_U2, 'u2', 'u1', { slug: 'meo-con' })));
test('tự bỏ giữ chỗ tên của mình được', true,
  () => allowed(DISPLAY, env(AUTH_U1, null, 'u1', { slug: 'meo-con' })));
test('quản trị bỏ giữ chỗ tên của thành viên đã xoá (để tên được dùng lại)', true,
  () => allowed(DISPLAY, env(AUTH_ADMIN, null, 'u1', { slug: 'meo-con' })));
test('thành viên thường không xoá được khoá tên của người khác', false,
  () => allowed(DISPLAY, env(AUTH_U2, null, 'u1', { slug: 'meo-con' })));

/* Nhãn quyền hạn công khai: ai đọc cũng được, chỉ quản trị ghi được cờ của chính mình */
const BADGE = RULES.adminBadges.$uid;
test('mọi thành viên đọc được /adminBadges (để hiện nhãn)', true,
  () => evaluate(RULES.adminBadges['.read'], env(AUTH_U2, null, null, { uid: 'u1' })));
test('quản trị ghi được cờ của chính mình', true,
  () => allowed(BADGE, env(AUTH_ADMIN, true, null, { uid: 'admin1' })));
test('thành viên thường KHÔNG ghi được cờ quản trị', false,
  () => allowed(BADGE, env(AUTH_U2, true, null, { uid: 'u2' })));
test('không ghi cờ cho uid của người khác', false,
  () => allowed(BADGE, env(AUTH_U2, true, null, { uid: 'u1' })));
test('cờ phải là boolean', false,
  () => allowed(BADGE, env(AUTH_ADMIN, 'admin', null, { uid: 'admin1' })));

/* Tin nhắn chung */
test('thành viên gửi tin của mình, đúng tên', true, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con'), null, { messageId: 'm9' })));
test('giả uid admin', false, () => allowed(MESSAGES, env(AUTH_U1, message('admin1', 'Mèo con'), null, { messageId: 'm9' })));
test('giả tên admin', false, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'admin'), null, { messageId: 'm9' })));
test('tên quá 32 ký tự', false, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'M'.repeat(33)), null, { messageId: 'm9' })));
test('timestamp tương lai 10 phút', false, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: NOW + 600_000 }), null, { messageId: 'm9' })));
test('timestamp lệch 2 phút (đồng hồ máy)', true, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: NOW - 120_000 }), null, { messageId: 'm9' })));
test('sửa nội dung, giữ timestamp', true, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'mới' }), DB.messages.m1, { messageId: 'm1' })));
test('sửa tin người khác', false, () => allowed(MESSAGES, env(AUTH_U2, message('u2', 'admin', { timestamp: 1_700_000_000_000 }), DB.messages.m1, { messageId: 'm1' })));
test('admin sửa tin người khác', true, () => allowed(MESSAGES, env(AUTH_ADMIN, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'admin sửa' }), DB.messages.m1, { messageId: 'm1' })));
/* Lịch sử sửa: JSON string ≤4000 ký tự (Rules không dùng numChildren) */
const historyJson = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ text: 'bản cũ '.repeat(100), at: NOW - i })));
test('sửa kèm lịch sử JSON hợp lệ', true,
  () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'mới', editHistory: JSON.stringify([{ text: 'cũ', at: NOW }]) }), DB.messages.m1, { messageId: 'm1' })));
test('lịch sử không phải chuỗi', false,
  () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'mới', editHistory: { text: 'cũ' } }), DB.messages.m1, { messageId: 'm1' })));
test('lịch sử quá 4000 ký tự', false,
  () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'mới', editHistory: historyJson(8) }), DB.messages.m1, { messageId: 'm1' })));
test('xoá tin của mình', true, () => allowed(MESSAGES, env(AUTH_U1, null, DB.messages.m1, { messageId: 'm1' })));
test('xoá tin người khác', false, () => allowed(MESSAGES, env(AUTH_U2, null, DB.messages.m1, { messageId: 'm1' })));
/* Moderator: xoá được tin người khác, KHÔNG ghi đè nội dung; admin cấp/thu hồi */
const MODS = RULES.moderators.$uid;
const MOD_PINS = RULES.pins;
test('moderator xoá tin người khác', true,
  () => allowed(MESSAGES, env(AUTH_MOD, null, DB.messages.m1, { messageId: 'm1' })));
test('moderator ghi đè nội dung tin người khác', false,
  () => allowed(MESSAGES, env(AUTH_MOD, message('u1', 'Mèo con', { timestamp: 1_700_000_000_000, text: 'mod sửa' }), DB.messages.m1, { messageId: 'm1' })));
test('moderator ghim được (ghim = ghi /pins)', true,
  () => allowed(MOD_PINS, env(AUTH_MOD, { messageId: 'm1', name: 'x', text: 'y', by: 'mod1', at: NOW }, null, { channelId: 'general' })));
test('thành viên tự cấp moderator cho mình', false,
  () => allowed(MODS, env(AUTH_U1, true, null, { uid: 'u1' })));
test('admin cấp moderator', true,
  () => allowed(MODS, env(AUTH_ADMIN, true, null, { uid: 'u1' })));
test('admin thu hồi moderator (xoá nút)', true,
  () => allowed(MODS, env(AUTH_ADMIN, null, true, { uid: 'u1' })));
test('moderator ghi giá trị khác true', false,
  () => allowed(MODS, env(AUTH_ADMIN, 'yes', null, { uid: 'u1' })));
test('thành viên đăng thông báo toàn máy chủ', false, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { kind: 'announcement', text: 'báo' }), null, { messageId: 'a9' })));
test('admin đăng thông báo', true, () => allowed(MESSAGES, env(AUTH_ADMIN, message('admin1', 'Quản trị', { kind: 'announcement', text: 'báo' }), null, { messageId: 'a9' })));
test('ảnh từ liên kết https', true, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { imageURL: 'https://example.com/a.png', imageName: 'Ảnh từ liên kết' }), null, { messageId: 'm9' })));
test('ảnh có URL quá dài', false, () => allowed(MESSAGES, env(AUTH_U1, message('u1', 'Mèo con', { imageURL: `https://example.com/${'a'.repeat(4100)}` }), null, { messageId: 'm9' })));

/* Tin nhắn trong kênh */
test('kênh: tin đúng tên', true, () => allowed(CHANNEL, env(AUTH_U1, message('u1', 'Mèo con'), null, { channelId: 'k1', messageId: 'cm9' })));
test('kênh: giả tên', false, () => allowed(CHANNEL, env(AUTH_U1, message('u1', 'Quản trị'), null, { channelId: 'k1', messageId: 'cm9' })));
test('kênh: kênh không tồn tại', false, () => allowed(CHANNEL, env(AUTH_U1, message('u1', 'Mèo con'), null, { channelId: 'khong-co', messageId: 'cm9' })));

/* Nhật ký quản trị: append-only */
test('nhật ký: admin thêm mục', true, () => allowed(LOG, env(AUTH_ADMIN, { type: 'edit', detail: 'x', adminUid: 'admin1', timestamp: NOW }, null, { entryId: 'log9' })));
test('nhật ký: mạo adminUid', false, () => allowed(LOG, env(AUTH_ADMIN, { type: 'edit', detail: 'x', adminUid: 'u1', timestamp: NOW }, null, { entryId: 'log9' })));
test('nhật ký: xoá mục cũ', false, () => allowed(LOG, env(AUTH_ADMIN, null, DB.adminLog.log1, { entryId: 'log1' })));
test('nhật ký: sửa mục cũ', false, () => allowed(LOG, env(AUTH_ADMIN, DB.adminLog.log1, DB.adminLog.log1, { entryId: 'log1' })));
test('nhật ký: người thường thêm', false, () => allowed(LOG, env(AUTH_U1, { type: 'edit', detail: 'x', adminUid: 'u1', timestamp: NOW }, null, { entryId: 'log9' })));

/* Token thông báo đẩy: chỉ chủ sở hữu ghi/xoá được của mình */
const PUSH = RULES.pushTokens.$uid.$tokenKey;
const PUSH_UID = RULES.pushTokens.$uid;
const pushToken = (extra = {}) => ({ token: 'eXaMpLeToKeN' + 'a'.repeat(30), at: NOW, platform: 'web', ...extra });
test('push: chủ sở hữu lưu token hợp lệ', true,
  () => allowed(PUSH, env(AUTH_U1, pushToken(), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: ghi token cho uid khác', false,
  () => allowed(PUSH, env(AUTH_U1, pushToken(), null, { uid: 'u2', tokenKey: 'k1' })));
test('push: token thiếu trường at', false,
  () => allowed(PUSH, env(AUTH_U1, { token: 'eXaMpLeToKeN' + 'a'.repeat(30), platform: 'web' }, null, { uid: 'u1', tokenKey: 'k1' })));
test('push: token quá dài', false,
  () => allowed(PUSH, env(AUTH_U1, pushToken({ token: 't'.repeat(4097) }), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: token không phải chuỗi', false,
  () => allowed(PUSH, env(AUTH_U1, pushToken({ token: 12345 }), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: at tương lai quá 5 giây', false,
  () => allowed(PUSH, env(AUTH_U1, pushToken({ at: NOW + 60_000 }), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: chủ sở hữu xoá một token', true,
  () => allowed(PUSH, env(AUTH_U1, null, pushToken(), { uid: 'u1', tokenKey: 'k1' })));
test('push: người khác xoá token của mình', false,
  () => allowed(PUSH, env(AUTH_U2, null, pushToken(), { uid: 'u1', tokenKey: 'k1' })));
test('push: chủ sở hữu xoá cả nhánh token', true,
  () => allowed(PUSH_UID, env(AUTH_U1, null, { k1: pushToken() }, { uid: 'u1' })));
test('push: người thường không ghi rác vào nhánh của người khác', false,
  () => allowed(PUSH_UID, env(AUTH_U2, 'rác', null, { uid: 'u1' })));
test('push: admin không ghi được token thay người khác', false,
  () => allowed(PUSH, env(AUTH_ADMIN, pushToken(), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: khách chưa đăng nhập', false,
  () => allowed(PUSH, env(null, pushToken(), null, { uid: 'u1', tokenKey: 'k1' })));
test('push: chủ sở hữu đọc được token của mình', true,
  () => evaluate(PUSH_UID['.read'], env(AUTH_U1, null, null, { uid: 'u1' })));
test('push: người khác không đọc được token', false,
  () => evaluate(PUSH_UID['.read'], env(AUTH_U2, null, null, { uid: 'u1' })));
test('push: gốc node token không công khai', true,
  () => evaluate(RULES.pushTokens['.read'], env(AUTH_U1, null, null, {})) === false);

/* Đã xem (read receipt) — chỉ ghi được mốc của chính mình */
const READS = RULES.channelReads.$channelId.$uid;
test('read: tự ghi mốc đã xem kênh chung', true,
  () => allowed(READS, env(AUTH_U1, NOW, null, { channelId: 'general', uid: 'u1' })));
test('read: ghi mốc cho người khác', false,
  () => allowed(READS, env(AUTH_U1, NOW, null, { channelId: 'general', uid: 'u2' })));
test('read: mốc không phải số', false,
  () => allowed(READS, env(AUTH_U1, 'x', null, { channelId: 'general', uid: 'u1' })));
test('read: mốc tương lai', false,
  () => allowed(READS, env(AUTH_U1, NOW + 60_000, null, { channelId: 'general', uid: 'u1' })));
test('read: khách chưa đăng nhập', false,
  () => allowed(READS, env(null, NOW, null, { channelId: 'general', uid: 'u1' })));

/* Hoạt động kênh (chấm tin mới) — chỉ ghi được của mình, đúng kênh */
const ACTIVITY = RULES.channelActivity.$channelId;
const activity = (uid, extra = {}) => ({ at: NOW, uid, preview: 'xin chào', ...extra });
test('activity: gửi hoạt động của mình đúng kênh', true,
  () => allowed(ACTIVITY, env(AUTH_U1, activity('u1'), null, { channelId: 'general' })));
test('activity: mạo uid khác', false,
  () => allowed(ACTIVITY, env(AUTH_U1, activity('u2'), null, { channelId: 'general' })));
test('activity: at tương lai', false,
  () => allowed(ACTIVITY, env(AUTH_U1, activity('u1', { at: NOW + 60_000 }), null, { channelId: 'general' })));
test('activity: preview quá dài', false,
  () => allowed(ACTIVITY, env(AUTH_U1, activity('u1', { preview: 'x'.repeat(81) }), null, { channelId: 'general' })));
test('activity: thiếu preview', false,
  () => allowed(ACTIVITY, env(AUTH_U1, { at: NOW, uid: 'u1' }, null, { channelId: 'general' })));
test('activity: khách chưa đăng nhập', false,
  () => allowed(ACTIVITY, env(null, activity('u1'), null, { channelId: 'general' })));

/* Tin nhắn riêng (DM): /userDms + /dmMessages */
const DM_META = (extra = {}) => ({
  dm: true, name: 'Mèo con', createdAt: NOW, members: { u1: true, u2: true }, ...extra
});
const USER_DM = RULES.userDms.$uid.$dmId;
const DM_MSG = RULES.dmMessages.$dmId.$messageId;
test('DM: mình tạo entry của mình (có mình trong members)', true,
  () => allowed(USER_DM, env(AUTH_U1, DM_META(), null, { uid: 'u1', dmId: 'dm-u1-u2' })));
test('DM: mình tạo entry cho người kia (members đủ 2 người, !data.exists)', true,
  () => allowed(USER_DM, env(AUTH_U1, DM_META(), null, { uid: 'u2', dmId: 'dm-u1-u2' })));
test('DM: ghi entry của người khác khi đã tồn tại', false,
  () => allowed(USER_DM, env(AUTH_U1, DM_META(), DM_META(), { uid: 'u2', dmId: 'dm-u1-u2' })));
test('DM: entry không có mình trong members', false,
  () => allowed(USER_DM, env(AUTH_U1, DM_META({ members: { u2: true, u3: true } }), null, { uid: 'u1', dmId: 'dm-u1-u2' })));
test('DM: không phải cờ dm', false,
  () => allowed(USER_DM, env(AUTH_U1, DM_META({ dm: false }), null, { uid: 'u1', dmId: 'dm-u1-u2' })));
test('DM: khách chưa đăng nhập', false,
  () => allowed(USER_DM, env(null, DM_META(), null, { uid: 'u1', dmId: 'dm-u1-u2' })));
const dmEnv = (a, next, prev, vars, userDms) =>
  ({ ...env(a, next, prev, vars), db: { ...DB, userDms } });
test('DM: gửi tin vào dmMessages khi là thành viên', true,
  () => allowed(DM_MSG, dmEnv(AUTH_U1, message('u1', 'Mèo con'), null, { dmId: 'dm-u1-u2', messageId: 'm1' }, { u1: { 'dm-u1-u2': DM_META() } })));
test('DM: gửi tin vào dmMessages khi KHÔNG thành viên', false,
  () => allowed(DM_MSG, dmEnv(AUTH_U2, message('u2', 'admin'), null, { dmId: 'dm-u1-u2', messageId: 'm1' }, { u1: { 'dm-u1-u2': DM_META() } })));
test('DM: sửa tin của người khác trong dmMessages', false,
  () => allowed(DM_MSG, dmEnv(AUTH_U2, message('u2', 'admin', { text: 'hack' }), { uid: 'u1', name: 'Mèo con', text: 'cũ', kind: 'message', timestamp: 1_700_000_000_000 }, { dmId: 'dm-u1-u2', messageId: 'm1' },
    { u1: { 'dm-u1-u2': DM_META() }, u2: { 'dm-u1-u2': DM_META() } })));
test('DM: không tạo dm dưới /channels', false,
  () => allowed(RULES.channels.$channelId, env(AUTH_U1, { name: 'x', dm: true, members: { u1: true, u2: true } }, null, { channelId: 'dm-x' })));

/* Chưa đăng nhập */
test('khách gửi tin', false, () => allowed(MESSAGES, env(null, message('u1', 'Mèo con'), null, { messageId: 'm9' })));

/* Cấu trúc tổng quát */
test('gốc Rules phải đóng', true, () => RULES['.read'] === false && RULES['.write'] === false);
test('không dùng numChildren()', true, () => !readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8').includes('numChildren'));
test('không có node nào mở toàn bộ', true, () => JSON.stringify(RULES).replace(/"\.(?:read|write)":"true"/g, '').length === JSON.stringify(RULES).length);

let failed = 0;
for (const { label, expected, run } of cases) {
  let got;
  try { got = run(); } catch (error) { got = `LỖI: ${error.message}`; }
  const ok = got === expected;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : ` — mong đợi ${expected}, nhận ${got}`}`);
}
console.log(`\n${cases.length - failed}/${cases.length} tình huống Rules đạt.`);
process.exit(failed ? 1 : 0);
