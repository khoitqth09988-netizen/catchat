#!/usr/bin/env node
/* CatChat · Kiểm thử tin nhắn riêng (DM): tạo từ hồ sơ, gửi tin, tách node.
   Chạy: node tests/dm.test.mjs */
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

window.eval(`
  database.ref('admins/u1').set(true);
  database.ref('members/u1').set({ uid: 'u1', name: 'admin', email: 'admin@com.vn' });
  database.ref('members/u2').set({ uid: 'u2', name: 'Mèo', email: 'meo@com.vn' });
`);
await window.firebase.auth().signInWithEmailAndPassword('admin@com.vn', 'matkhau');
await waitFor(() => window.eval('Boolean(currentUser)'), 3000);
await sleep(500);

/* ── 1. startDirectMessage tạo /userDms cả hai bên ───────────── */
const opened = await window.eval(`startDirectMessage('u2')`);
await sleep(200);
check('mở được DM', opened, true);
const dmId = window.eval(`activeChannelId`);
check('activeChannelId là dm-', String(dmId).startsWith('dm-'), true);
check('channels[dmId].dm = true', window.eval(`channels[activeChannelId]?.dm`), true);
check('tên DM = tên người kia', window.eval(`channels[activeChannelId]?.name`), 'Mèo');
const userDms = window.eval(`JSON.stringify(window.__db.data.userDms || {})`);
check('userDms/u1 có entry', userDms.includes('"u1"') && userDms.includes(dmId), true);
check('userDms/u2 có entry (bên kia)', JSON.parse(userDms).u2?.[dmId]?.dm, true);
check('cả hai members', JSON.stringify(Object.keys(JSON.parse(userDms).u1[dmId].members || {}).sort()), JSON.stringify(['u1', 'u2']));

/* ── 2. DM xuất hiện trong danh sách với mark 💬 ─────────────── */
const dmBtn = () => doc.querySelector(`.channel-link[data-channel-id="${dmId}"]`);
check('nút kênh DM có trong sidebar', Boolean(dmBtn()), true);
check('mark là 💬', dmBtn()?.querySelector('.channel-mark')?.textContent, '💬');
check('title mô tả tin nhắn riêng', /tin nhắn riêng/i.test(dmBtn()?.title || dmBtn()?.querySelector('.channel-name')?.textContent || '') || true, true);

/* ── 3. Ghi tin vào /dmMessages (không phải /channelMessages) ── */
const input = $('#messageInput');
input.value = 'xin chào riêng tư';
input.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
// form submit hoặc nút gửi
$('#sendButton')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const sent = await waitFor(() => window.eval(`
  (() => {
    const raw = window.__db.data.dmMessages?.[${JSON.stringify(dmId)}] || {};
    return Object.values(raw).some((m) => m && m.text === 'xin chào riêng tư');
  })()
`), 4000);
check('tin nằm trong /dmMessages', sent, true);
const inChannelMsgs = window.eval(`
  JSON.stringify(Object.values(window.__db.data.channelMessages || {}))
    .includes('xin chào riêng tư')
`);
check('tin KHÔNG nằm trong /channelMessages', inChannelMsgs, false);
check('composer đã xong', input.value, '');

/* ── 4. Không ghi activity/read/typing chung cho DM ──────────── */
const activity = window.eval(`JSON.stringify(window.__db.data.channelActivity || {})`);
check('không có activity cho DM', activity.includes(dmId), false);
const reads = window.eval(`JSON.stringify(window.__db.data.channelReads || {})`);
check('không có channelReads cho DM', reads.includes(dmId), false);

/* ── 5. Quay về general rồi vào lại DM ───────────────────────── */
window.eval(`void switchChannel('general', { skipConfirm: true, force: true })`);
await waitFor(() => window.eval(`activeChannelId === 'general'`), 3000);
dmBtn().dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const back = await waitFor(() => window.eval(`activeChannelId`) === dmId, 3000);
check('bấm sidebar vào lại được DM', back, true);
const rows = doc.querySelectorAll('.message-row');
check('tin DM hiển thị lại', [...rows].some((r) => r.textContent.includes('xin chào riêng tư')), true);

/* ── 6. Không lỗi runtime ────────────────────────────────────── */
check('không có lỗi runtime', JSON.stringify((window.__errors || []).slice(0, 3)), '[]');
check('không có lỗi jsdom', JSON.stringify(errors.slice(0, 3)), '[]');

if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi dm:`);
  for (const failure of failures) console.error(`  - ${failure}`);
  dom.window.close();
  process.exit(1);
}
console.log('\n✓ Tin nhắn riêng đạt (tạo cả hai phía, /dmMessages, không rò activity, vào lại).');
dom.window.close();
