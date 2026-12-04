/* CatChat · Quyền admin theo kênh: danh sách kênh, chuyển/tạo kênh, listener tin nhắn.
   Tách từ index.html — nạp bằng <script defer> theo đúng thứ tự trong index.html. */
'use strict';

function channelNameFor(channelId) {
  if (channelId === 'general') return channels.general?.name || 'phòng-chung';
  const entry = channels[channelId];
  return typeof entry?.name === 'string' && entry.name.trim() ? entry.name : channelId;
}

function channelDescriptionFor(channelId) {
  if (channelId === 'general') return channels.general?.description || 'Nơi mọi người cùng trò chuyện';
  const entry = channels[channelId];
  if (entry?.dm) return `Tin nhắn riêng với ${entry.name || 'thành viên'}`;
  return typeof entry?.description === 'string' && entry.description.trim() ? entry.description : 'Kênh cộng đồng';
}

/* ── Chấm “tin mới” ở danh sách kênh ──────────────────────────────────────
   /channelActivity/<id> = { at, uid, preview } do người gửi ghi kèm lúc gửi
   (một listener cho MỌI kênh — không cần nghe từng kênh). Mốc đã đọc lưu ở
   localStorage theo thiết bị; tự đánh dấu khi chuyển kênh. */
const CHANNEL_READ_KEY = 'catchat-channel-read-v1';
let channelReads = {};
// Nạp mốc đã đọc sau khi `channelReads` khởi tạo (tránh TDZ).
loadChannelReads();

function loadChannelReads() {
  try {
    const raw = localStorage.getItem(CHANNEL_READ_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    channelReads = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    channelReads = {};
  }
}

function saveChannelReads() {
  try { localStorage.setItem(CHANNEL_READ_KEY, JSON.stringify(channelReads)); } catch (_) { /* hết dung lượng */ }
}

function markChannelRead(channelId) {
  if (!channelId) return;
  channelReads[channelId] = Date.now();
  saveChannelReads();
}

function isChannelUnread(channelId) {
  if (!channelId || !currentUser) return false;
  // Đang xem kênh này → không còn “mới”.
  if (channelId === activeChannelId && !announcementMode) return false;
  const activity = channelActivity[channelId];
  if (!activity || typeof activity !== 'object') return false;
  const at = Number(activity.at || 0);
  if (!at) return false;
  // Tin của chính mình không tự báo unread.
  if (activity.uid && activity.uid === currentUser.uid) return false;
  return at > Number(channelReads[channelId] || 0);
}

/** Ghi hoạt động mới nhất của kênh (gọi sau khi gửi tin thành công). */
async function writeChannelActivity(channelId, uid, text) {
  if (!channelActivityRef || !channelId || !uid) return;
  try {
    await channelActivityRef.child(channelId).set({
      at: firebase.database.ServerValue.TIMESTAMP,
      uid: String(uid),
      preview: String(text || '[Ảnh đính kèm]').slice(0, 80)
    });
  } catch (error) {
    console.warn('Không ghi được hoạt động kênh:', error);
  }
}

function renderChannelList() {
  if (!channels.general) channels.general = { name: 'phòng-chung', description: 'Nơi mọi người cùng trò chuyện', system: true };
  const entries = Object.entries(channels)
    .filter(([id, value]) => id === 'general' || (value && typeof value === 'object'))
    .sort(([idA], [idB]) => idA === 'general' ? -1 : idB === 'general' ? 1 : channelNameFor(idA).localeCompare(channelNameFor(idB), 'vi'));
  const channelFragment = document.createDocumentFragment();
  const selectFragment = document.createDocumentFragment();
  entries.forEach(([id]) => {
    const name = channelNameFor(id);
    const unread = isChannelUnread(id);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `channel-link${id === activeChannelId ? ' active' : ''}`;
    button.dataset.channelId = id;
    button.setAttribute('aria-current', String(id === activeChannelId));
    button.title = unread ? `#${name} · có tin mới` : `#${name}`;
    // DM hiện 💬 thay vì # để phân biệt với kênh công khai.
    const mark = channels[id]?.dm ? '💬' : '#';
    button.append(textElement('span', 'channel-mark', mark), textElement('span', 'channel-name', name));
    if (unread) {
      const dot = textElement('span', 'channel-unread');
      dot.setAttribute('aria-label', 'Có tin mới');
      button.appendChild(dot);
    }
    channelFragment.appendChild(button);
    const option = document.createElement('option');
    option.value = id;
    option.textContent = channels[id]?.dm ? `💬 ${name}` : `# ${name}`;
    selectFragment.appendChild(option);
  });
  const announcementsOption = document.createElement('option');
  announcementsOption.value = '__announcements';
  announcementsOption.textContent = 'Thông báo';
  selectFragment.appendChild(announcementsOption);
  els.channelList.replaceChildren(channelFragment);
  els.mobileChannelSelect.replaceChildren(selectFragment);
  els.mobileChannelSelect.value = activeChannelId;
}

function updateActiveChannelUI() {
  if (announcementMode) {
    els.channelSymbol.textContent = '📣';
    els.channelTitle.textContent = 'thông-báo';
    els.channelMemberSummary.textContent = isAdmin
      ? 'Đăng thông báo tới toàn bộ tổ mèo'
      : 'Chỉ quản trị viên được đăng thông báo';
    els.mobileChannelSelect.value = activeChannelId;
    syncChannelChrome();
    return;
  }
  const name = channelNameFor(activeChannelId);
  const isDm = channels[activeChannelId]?.dm;
  els.channelTitle.textContent = name;
  els.channelSymbol.textContent = isDm ? '💬' : '#';
  els.channelMemberSummary.textContent = channelDescriptionFor(activeChannelId);
  els.chatMessages.setAttribute('aria-label', isDm ? `Tin nhắn riêng với ${name}` : `Tin nhắn trong kênh ${name}`);
  els.messageInput.placeholder = isDm ? `Nhắn riêng cho ${name}...` : `Nhắn tin trong #${name}...`;
  els.chatEmptyState.querySelector('h3').textContent = isDm ? `Bắt đầu trò chuyện riêng với ${name}` : `Bắt đầu trò chuyện tại #${name}`;
  els.chatEmptyState.querySelector('p').textContent = channelDescriptionFor(activeChannelId);
  els.mobileChannelSelect.value = activeChannelId;
  $$('.channel-link[data-channel-id]', els.channelList).forEach((button) => {
    const active = button.dataset.channelId === activeChannelId;
    button.classList.toggle('active', active);
    button.setAttribute('aria-current', String(active));
  });
  els.clearChannelButton.title = `Xóa toàn bộ tin nhắn trong #${name}`;
  els.clearChannelButton.setAttribute('aria-label', `Xóa toàn bộ tin nhắn trong #${name}`);
  syncChannelChrome();
}

/** Kênh hệ thống (phòng-chung, thông-báo) không cho xoá. */
const PROTECTED_CHANNEL_IDS = ['general', 'thong-bao'];

function canDeleteChannel(channelId) {
  if (!channelId || PROTECTED_CHANNEL_IDS.includes(channelId)) return false;
  const entry = channels[channelId];
  if (entry?.dm) return false; // tin riêng không “xoá kênh” như kênh công khai
  return Boolean(entry && typeof entry === 'object' && !entry.system);
}

/**
 * Xoá hẳn một kênh: dọn tin nhắn → ghim/khoá/đang nhập → rồi mới xoá kênh.
 * Thứ tự này quan trọng: Rules xoá tin nhắn yêu cầu /channels/<id> còn tồn tại.
 */
async function deleteActiveChannel() {
  if (!isAdmin || !currentUser || !channelsRef) {
    toast('Chỉ quản trị viên được xoá kênh.', 'error');
    return;
  }
  const channelId = activeChannelId;
  if (!canDeleteChannel(channelId)) {
    toast('Kênh hệ thống (#phòng-chung, #thông-báo) không thể xoá.', 'info');
    return;
  }
  if (isSendingMessage) {
    toast('Đợi tin nhắn đang gửi xong rồi mới xoá kênh nhé.', 'info');
    return;
  }
  const name = channelNameFor(channelId);
  const messageCount = activeChannelId === channelId ? messages.size : 0;
  const result = await openConfirm({
    title: `Xoá #${name}?`,
    description: `Toàn bộ tin nhắn trong kênh (khoảng ${messageCount} tin đang hiển thị) sẽ bị xoá vĩnh viễn với mọi thành viên, sau đó kênh biến mất khỏi danh sách. Thao tác này không thể hoàn tác.`,
    acceptLabel: 'Xoá kênh', tone: 'danger', reason: true, iconName: 'channel-x'
  });
  if (!result) return;
  const user = currentUser;
  try {
    // 1) Tin nhắn + reaction của kênh.
    const channelMessagesRef = database.ref(`channelMessages/${channelId}`);
    const snapshot = await channelMessagesRef.once('value');
    const ids = [];
    snapshot.forEach((child) => ids.push(child.key));
    await channelMessagesRef.remove();
    for (let index = 0; index < ids.length; index += 100) {
      const chunk = ids.slice(index, index + 100);
      await Promise.allSettled(chunk.map((id) => messageReactionsRef.child(id).remove()));
    }
    // 2) Trạng thái phụ của kênh (ghim, khoá, đang nhập) — lỗi ở đây không chặn bước 3.
    await Promise.allSettled([
      pinsRef ? pinsRef.child(channelId).remove() : Promise.resolve(),
      locksRef ? locksRef.child(channelId).remove() : Promise.resolve(),
      typingRef ? typingRef.child(channelId).remove() : Promise.resolve()
    ]);
    // 3) Bản ghi kênh — listener /channels sẽ tự đưa mọi người về phòng-chung.
    await channelsRef.child(channelId).remove();
    delete channels[channelId];
    if (currentUser?.uid === user.uid && activeChannelId === channelId) {
      await switchChannel('general', { skipConfirm: true, force: true });
    }
    renderChannelList();
    renderAdminPanel();
    void logAdminAction('channel', `Xoá kênh #${name} (${ids.length} tin nhắn)${result.reason ? ` · ${result.reason}` : ''}`);
    toast(`Đã xoá #${name}.`, 'success');
  } catch (error) {
    showDatabaseError(error, 'Không thể xoá kênh. Kiểm tra quyền ghi /channels và /channelMessages trong Firebase Rules.');
  }
}

function openChannelDialog() {
  if (!isAdmin || !currentUser) {
    toast('Chỉ quản trị viên được cấp quyền trên Firebase mới có thể tạo kênh.', 'error');
    return;
  }
  els.channelNameInput.value = '';
  els.channelDialog.hidden = false;
  els.channelDialog.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => els.channelDialog.classList.add('open'));
  document.body.classList.add('body-locked');
  window.setTimeout(() => els.channelNameInput.focus(), 30);
}

function closeChannelDialog() {
  els.channelDialog.classList.remove('open');
  els.channelDialog.setAttribute('aria-hidden', 'true');
  els.channelDialog.hidden = true;
  if (!els.confirmLayer.classList.contains('open') && !els.adminOverlay.classList.contains('open')) document.body.classList.remove('body-locked');
}

function normalizeChannelId(value) {
  return String(value || '').trim().toLocaleLowerCase('vi')
    .replace(/đ/g, 'd')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32).replace(/-+$/g, '');
}

async function createChannel(event) {
  event.preventDefault();
  if (!isAdmin || !currentUser || !channelsRef) {
    toast('Bạn không có quyền tạo kênh.', 'error');
    return;
  }
  const channelId = normalizeChannelId(els.channelNameInput.value);
  if (!channelId) {
    toast('Nhập tên kênh gồm chữ, số hoặc dấu gạch ngang.', 'error');
    els.channelNameInput.focus();
    return;
  }
  if (['general', 'thong-bao', 'constructor', 'prototype'].includes(channelId)) {
    toast('Tên này đã được dành riêng cho kênh hệ thống.', 'error');
    return;
  }
  if (Object.keys(channels).length >= 50) {
    toast('Không gian đã đạt giới hạn 50 kênh.', 'error');
    return;
  }
  const user = currentUser;
  const channel = { name: channelId, description: 'Kênh cộng đồng', createdBy: user.uid, createdAt: currentTimestamp() };
  els.createChannelSubmit.disabled = true;
  try {
    const result = await channelsRef.child(channelId).transaction((existing) => existing === null ? channel : undefined);
    if (!result.committed) {
      toast('Tên kênh này đã tồn tại. Hãy chọn tên khác.', 'error');
      els.channelNameInput.focus();
      return;
    }
    if (currentUser?.uid !== user.uid) return;
    channels[channelId] = result.snapshot.val() || channel;
    renderChannelList();
    closeChannelDialog();
    toast(`Đã tạo #${channelId}.`, 'success');
    void logAdminAction('channel', `Tạo kênh #${channelId}`);
    if (currentUser?.uid === user.uid) await switchChannel(channelId);
  } catch (error) {
    showDatabaseError(error, 'Không thể tạo kênh. Hãy kiểm tra quyền ghi /channels trong Firebase Rules.');
  } finally {
    els.createChannelSubmit.disabled = false;
  }
}

async function switchChannel(channelId, { skipConfirm = false, force = false } = {}) {
  if (!currentUser || !database) return false;
  if (channelId !== 'general' && (!Object.prototype.hasOwnProperty.call(channels, channelId) || !channels[channelId] || typeof channels[channelId] !== 'object')) return false;
  if (!force && activeChannelId === channelId) return true;
  const requestedUser = currentUser;
  const requestedGeneration = authGeneration;
  if (isSendingMessage) {
    toast('Đợi tin nhắn đang gửi xong rồi mới đổi kênh nhé.', 'info');
    return false;
  }
  // Chỉ hỏi lại khi thứ sắp mất là thứ KHÔNG lưu được: ảnh đính kèm hoặc tin đang
  // trả lời. Nội dung đang gõ thì tính năng "Bản nháp theo kênh" (drafts.js) tự lưu
  // và khôi phục, nên hỏi "Bỏ bản nháp?" vừa thừa vừa sai (trước đây nói sẽ xoá
  // trong khi thực tế vẫn lưu) và làm người dùng ngại chuyển kênh.
  const hasAttachment = Boolean(pendingImageFile || replyTarget);
  if (!skipConfirm && hasAttachment) {
    const result = await openConfirm({
      title: 'Đổi kênh và bỏ ảnh đang soạn?',
      description: 'Ảnh đính kèm hoặc tin nhắn đang trả lời sẽ bị bỏ khi chuyển kênh. Nội dung đang gõ vẫn được lưu thành bản nháp cho kênh này.',
      acceptLabel: 'Đổi kênh', tone: 'primary', iconName: 'hash'
    });
    if (!result) return false;
  }
  if (currentUser?.uid !== requestedUser.uid || authGeneration !== requestedGeneration) return false;
  const user = requestedUser;
  const generation = requestedGeneration;
  // DM dùng node riêng /dmMessages — Rules chỉ cho thành viên đọc/ghi.
  const ref = channelId === 'general'
    ? generalMessagesRef
    : channels[channelId]?.dm
      ? database.ref(`dmMessages/${channelId}`)
      : database.ref(`channelMessages/${channelId}`);
  if (!ref) return false;
  if (announcementMode) {
    announcementMode = false;
    $('#announcementModeBar').hidden = true;
    els.channelAnnouncements.classList.remove('active');
    els.appView.classList.remove('announcement-focus');
  }
  stopChannelRealtime();
  const previousChannelId = activeChannelId;
  const channelRun = ++channelGeneration;
  activeChannelId = channelId;
  // Rời kênh cũ → đánh dấu đã đọc; vào kênh mới → mốc đọc lúc vào.
  if (previousChannelId && previousChannelId !== channelId) markChannelRead(previousChannelId);
  markChannelRead(channelId);
  messagesRef = ref;
  messages.clear();
  hasOlderMessages = false;
  isLoadingOlderMessages = false;
  messageReactions = {};
  clearReplyTarget();
  clearPendingImage();
  editingMessageId = null;
  editingDraft = '';
  els.messageInput.value = '';
  messageSearchQuery = '';
  els.messageSearchInput.value = '';
  els.messageSearchBar.hidden = true;
  $('#searchMessagesButton').setAttribute('aria-expanded', 'false');
  announcementDismissedId = null;
  renderChannelList();
  updateActiveChannelUI();
  syncChannelChrome();
  renderAllMessages(false);
  void syncChannelReadMarker({ force: true });
  updateAnnouncementBanner();
  await startChannelMessageListeners(user, generation, channelId, channelRun, ref);
  CatChat.features.run('channelChanged', channelId);
  return true;
}

async function startChannelMessageListeners(user, generation, channelId, channelRun, channelRef) {
  const messageQuery = channelRef.orderByChild('timestamp').limitToLast(100);
  const isCurrent = () => generation === authGeneration && channelRun === channelGeneration && activeChannelId === channelId && currentUser?.uid === user.uid;
  renderMessageSkeleton();
  CatChat.bootScreen?.step(`Đang tải tin nhắn #${channelNameFor(channelId)}…`, 90);
  try {
    const snapshot = await messageQuery.once('value');
    if (!isCurrent()) return;
    messages.clear();
    snapshot.forEach((child) => messages.set(child.key, child.val() || {}));
    // Đầy 100 tin nghĩa là có thể còn lịch sử cũ hơn để lật thêm.
    hasOlderMessages = snapshot.numChildren() >= 100;
    renderAllMessages(true);
    updateAnnouncementBanner();
    renderAdminPanel();
    syncReactionListeners(generation, channelRun);
    subscribe(messageQuery, 'child_added', (child) => {
      // Đang ở cuối kênh khi tin tới → cập nhật mốc “đã xem” (giãn 3s).
      if (messagesNearBottom()) void syncChannelReadMarker();
      if (!isCurrent()) return;
      const isNew = !messages.has(child.key);
      messages.set(child.key, child.val() || {});
      if (isNew) {
        renderAllMessages(false, true);
        syncReactionListeners(generation, channelRun);
        CatChat.features.run('incomingMessage', { id: child.key, data: child.val() || {}, channelId });
      }
      updateAnnouncementBanner();
      renderAdminPanel();
    }, (error) => showDatabaseError(error, `Không thể tải tin nhắn trong #${channelNameFor(channelId)}.`), channelCleanupFns);
    subscribe(messageQuery, 'child_changed', (child) => {
      if (!isCurrent()) return;
      messages.set(child.key, child.val() || {});
      renderAllMessages(false);
      updateAnnouncementBanner();
      renderAdminPanel();
    }, (error) => showDatabaseError(error, 'Không thể cập nhật tin nhắn.'), channelCleanupFns);
    subscribe(messageQuery, 'child_removed', (child) => {
      if (!isCurrent()) return;
      messages.delete(child.key);
      syncReactionListeners(generation, channelRun);
      renderAllMessages(false);
      updateAnnouncementBanner();
      renderAdminPanel();
    }, (error) => showDatabaseError(error, 'Không thể đồng bộ thao tác xóa tin nhắn.'), channelCleanupFns);
  } catch (error) {
    if (!isCurrent()) return;
    showDatabaseError(error, 'Không thể tải tin nhắn. Kiểm tra quyền đọc kênh trong Firebase.');
    renderAllMessages(true);
  }
}

function startAnnouncementListeners(user, generation) {
  const announcementQuery = generalMessagesRef.orderByChild('timestamp').limitToLast(100);
  const isCurrent = () => generation === authGeneration && currentUser?.uid === user.uid;
  announcementQuery.once('value').then((snapshot) => {
    if (!isCurrent()) return;
    announcementMessages.clear();
    snapshot.forEach((child) => {
      const data = child.val() || {};
      if (data.kind === 'announcement') announcementMessages.set(child.key, data);
    });
    updateAnnouncementBanner();
    renderAdminPanel();
    subscribe(announcementQuery, 'child_added', (child) => {
      if (!isCurrent()) return;
      const data = child.val() || {};
      if (data.kind !== 'announcement') return;
      announcementMessages.set(child.key, data);
      updateAnnouncementBanner();
      renderAdminPanel();
    }, (error) => showDatabaseError(error, 'Không thể đồng bộ thông báo máy chủ.'));
    subscribe(announcementQuery, 'child_changed', (child) => {
      if (!isCurrent()) return;
      const wasAnnouncement = announcementMessages.has(child.key);
      const data = child.val() || {};
      if (data.kind === 'announcement') announcementMessages.set(child.key, data);
      else announcementMessages.delete(child.key);
      if (wasAnnouncement || data.kind === 'announcement') {
        updateAnnouncementBanner();
        renderAdminPanel();
      }
    }, (error) => showDatabaseError(error, 'Không thể cập nhật thông báo máy chủ.'));
    subscribe(announcementQuery, 'child_removed', (child) => {
      if (!isCurrent() || !announcementMessages.delete(child.key)) return;
      updateAnnouncementBanner();
      renderAdminPanel();
    }, (error) => showDatabaseError(error, 'Không thể đồng bộ thao tác xóa thông báo.'));
  }).catch((error) => {
    if (isCurrent()) showDatabaseError(error, 'Không thể tải thông báo trong /messages.');
  });
}

async function enterWorkspace(user, generation) {
  setConnectionState('connecting');
  currentUser = user;
  updateCurrentUserUI();
  try {
    // Có hạn chót: RTDB khi mất mạng không báo lỗi mà treo, nếu chờ vô hạn thì
    // splash đứng ở “Đang xác thực phiên đăng nhập…” mãi dù mạng vẫn “khoẻ”.
    const banSnapshot = await withTimeout(
      bansRef.child(user.uid).once('value'), 6000, null, 'kiểm tra trạng thái chặn'
    );
    if (generation !== authGeneration) return;
    if (banSnapshot?.exists?.()) {
      const ban = banSnapshot.val() || {};
      const reason = banSnapshot.child('reason').val();
      const autoBan = window.CatChat?.identity?.isAutoBan?.(ban) === true;
      // Kiểm tra quyền admin bằng cả cờ đồng bộ lẫn /admins/<uid>: listener quyền
      // thường chưa kịp chạy ở bước này, thiếu lớp thứ hai là admin bị đá ra.
      const adminNow = (typeof isAdminNow === 'function' ? isAdminNow() : false)
        || await (window.CatChat?.identity?.isAdminUid?.(user.uid) ?? Promise.resolve(false));
      if (autoBan && adminNow) {
        // Bản ghi do cổng định danh cũ tự ghi (bannedBy: 'system') — chính là kiểu
        // “tự ban mình” khi thử tạo nhiều tài khoản. Admin phải vào được app của mình.
        console.warn('Tự gỡ bản ghi cấm do máy tạo cho tài khoản quản trị:', user.uid);
        await withTimeout(bansRef.child(user.uid).remove(), 6000, null, 'gỡ cấm tự động');
      } else {
        signedOutNotice = reason
          ? `Tài khoản của bạn đang bị chặn truy cập ứng dụng. Lý do: ${reason}`
          : 'Tài khoản của bạn đang bị chặn truy cập ứng dụng. Hãy liên hệ quản trị viên.';
        if (autoBan) signedOutNotice += ' Đây là khoá tự động do vượt hạn mức tài khoản trên một máy/IP; quản trị viên mở khoá trong Cài đặt quản trị.';
        await auth.signOut();
        return;
      }
    }
  } catch (error) {
    // Nếu Security Rules chưa cho đọc bans/<uid>, các listener bảo vệ vẫn cần được cấu hình ở Firebase.
    console.warn('Không kiểm tra được trạng thái ban:', error);
  }
  if (generation !== authGeneration) return;
  // Cổng định danh: cấm thiết bị/IP, hoặc vượt hạn mức 2 tài khoản mỗi máy.
  // Feature identity-guard tự khoá + dọn dữ liệu rồi mới trả về blocked.
  if (window.CatChat?.identity?.enforce) {
    CatChat.bootScreen?.step('Đang kiểm tra thiết bị…', 80);
    let gate = null;
    try {
      // Hai lớp hạn chót: enforce() tự canh giờ bên trong, còn đây chặn trường hợp
      // bản thân enforce() treo (ví dụ kẹt ở bước tạo dấu vân tay thiết bị).
      const gateLimit = Number(window.__catchatGateTimeout) > 0 ? Number(window.__catchatGateTimeout) : 15000;
      gate = await withTimeout(CatChat.identity.enforce(user.uid), gateLimit, { blocked: false, timedOut: true }, 'cổng định danh');
    } catch (error) {
      console.warn('Không kiểm tra được định danh thiết bị:', error);
    }
    if (generation !== authGeneration) return;
    if (gate?.blocked) {
      signedOutNotice = gate.reason || 'Thiết bị/IP của bạn đã bị chặn khỏi CatChat.';
      if (gate.help) signedOutNotice += ` ${gate.help}`;
      // Đóng splash TRƯỚC khi đăng xuất: người bị chặn phải thấy lý do trên màn đăng
      // nhập, không được để họ nhìn màn hình chờ mãi.
      CatChat.bootScreen?.finish();
      await auth.signOut();
      return;
    }
    if (gate?.timedOut) {
      // Mạng quá chậm: cho vào app, Rules mới là lớp chặn thật.
      console.warn('Bỏ qua cổng định danh vì quá hạn chót (mạng chậm).');
    }
    try { await CatChat.identity.watch(user.uid); } catch (error) { console.warn('Không theo dõi được trạng thái chặn:', error); }
  }
  els.authView.hidden = true;
  els.appView.hidden = false;
  CatChat.bootScreen?.step('Đang mở tổ mèo của bạn…', 84);
  try {
    await withTimeout(syncMemberProfile(user), 7000, null, 'lưu hồ sơ thành viên');
  } catch (error) {
    showDatabaseError(error, 'Không thể lưu hồ sơ thành viên. Hãy kiểm tra Security Rules.');
  }
  if (generation !== authGeneration) return;
  startRealtimeListeners(user, generation);
  setupPresence(user, generation);
  // Báo cho các phần phụ (lối tắt PWA, giao diện mobile…) biết không gian đã sẵn
  // sàng: #appView hiện ra TRƯỚC khi có messagesRef, nên chỉ nhìn thuộc tính hidden
  // sẽ chạy quá sớm và thao tác chuyển kênh bị bỏ qua.
  try { window.dispatchEvent(new CustomEvent('catchat:workspace-ready', { detail: { uid: user.uid } })); }
  catch (error) { console.warn('Không phát được sự kiện workspace-ready:', error); }
  CatChat.bootScreen?.step('Sẵn sàng trò chuyện', 100);
  CatChat.bootScreen?.finish();
}
