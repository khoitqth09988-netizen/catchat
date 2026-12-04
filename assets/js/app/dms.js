/* CatChat · Tin nhắn riêng (DM).
   Cấu trúc dữ liệu:
     /userDms/<uid>/<dmId> = { dm:true, name, createdAt, members:{uidA,uidB} }
     /dmMessages/<dmId>/<messageId> = tin nhắn (Rules: chỉ thành viên)
   Danh sách kênh gộp entry DM vào `channels` (đã lọc theo mình) để
   switchChannel/renderChannelList dùng lại như kênh thường.
   Tách từ index.html — nạp bằng <script defer> sau channels.js. */
'use strict';

/** Id DM ổn định cho 2 người: dm-<uidA>-<uidB> (sắp xếp, lowercase). */
function directMessageId(uidA, uidB) {
  return `dm-${[uidA, uidB].sort().join('-')}`.toLowerCase().replace(/[^a-z0-9-]/g, '');
}

function isDirectMessage(channelId) {
  return Boolean(channelId && channels[channelId]?.dm);
}

/** Mở (hoặc tạo) tin nhắn riêng với `otherUid`. */
async function startDirectMessage(otherUid) {
  if (!currentUser || !otherUid || otherUid === currentUser.uid) {
    toast('Không mở được tin nhắn riêng với chính mình.', 'error');
    return false;
  }
  const myUid = currentUser.uid;
  const dmId = directMessageId(myUid, otherUid);
  const existing = channels[dmId];
  if (existing?.members?.[myUid]) {
    closeMemberProfile?.();
    return switchChannel(dmId, { skipConfirm: true, force: true });
  }
  const otherName = (typeof memberDisplayName === 'function'
    ? memberDisplayName(otherUid, members[otherUid] || {})
    : '') || 'Thành viên';
  const meta = {
    dm: true,
    name: otherName.slice(0, 32),
    createdAt: currentTimestamp(),
    members: { [myUid]: true, [otherUid]: true }
  };
  try {
    // Ghi cả hai bản để hai bên đều thấy trong /userDms của mình.
    const updates = {};
    updates[`userDms/${myUid}/${dmId}`] = meta;
    updates[`userDms/${otherUid}/${dmId}`] = meta;
    await database.ref().update(updates);
    channels[dmId] = meta;
    closeMemberProfile?.();
    setWorkspaceView?.('chat');
    const ok = await switchChannel(dmId, { skipConfirm: true, force: true });
    if (ok) toast(`Đã mở tin nhắn riêng với ${meta.name}.`, 'success');
    return ok;
  } catch (error) {
    showDatabaseError(error, 'Không mở được tin nhắn riêng. Kiểm tra Rules /userDms.');
    return false;
  }
}

/**
 * Nhận /userDms/<uid> — gộp vào channels (chỉ entry của mình) rồi vẽ lại danh sách.
 * Gọi từ session listener; `generation` do caller kiểm tra.
 */
function applyUserDms(snapshotVal) {
  // Bỏ DM cũ khỏi channels trước khi gộp lại (tránh dính DM đã xoá).
  for (const id of Object.keys(channels)) {
    if (id.startsWith('dm-') && channels[id]?.dm) delete channels[id];
  }
  const entries = snapshotVal && typeof snapshotVal === 'object' ? snapshotVal : {};
  for (const [dmId, meta] of Object.entries(entries)) {
    if (meta && typeof meta === 'object') channels[dmId] = { ...meta, dm: true };
  }
  // Kênh đang xem bị gỡ (bị thu hồi DM) → về phòng chung.
  if (activeChannelId.startsWith('dm-') && !channels[activeChannelId]) {
    void switchChannel('general', { skipConfirm: true, force: true });
    return;
  }
  renderChannelList();
  updateActiveChannelUI?.();
}

/** DM không ghi activity/typing/read-marker (tránh rò rỉ preview ra node chung). */
function channelPrivacyBlocksSharedMeta(channelId) {
  return isDirectMessage(channelId);
}
