/* CatChat · Logic giới hạn tần suất gửi tin ở SERVER (thuần, không phụ thuộc Firebase).
   Dùng bởi hai trigger trong index.js; tách riêng để test được bằng Node thuần
   (tests/rate-limit.test.mjs) không cần Emulator.

   Nguyên tắc: cửa sổ trượt theo xô (bucket) 10 giây — mỗi uid tối đa MAX tin
   tạo mới trong cùng xô. Vượt thì Function xoá tin vừa ghi và ghi vết vi phạm.
   Trình duyệt chỉ là lớp UX (anti-flood.js); chỗ này mới là nơi quyết định. */
'use strict';

const MESSAGE_RATE_MAX = 12;
const MESSAGE_RATE_WINDOW_MS = 10_000;

/** Xô hiện tại theo thời gian (epoch ms). */
function rateBucket(now = Date.now()) {
  return Math.floor(now / MESSAGE_RATE_WINDOW_MS);
}

/**
 * Tính trạng thái MỚI sau khi ghi thêm 1 tin.
 * @param {{bucket?: number, count?: number}|null|undefined} current Giá trị hiện trong RTDB
 * @param {number} now epoch ms
 * @param {number} max số tin tối đa trong một xô
 * @returns {{bucket: number, count: number, allowed: boolean}}
 *   - allowed=false → KHÔNG ghi trạng thái mới (gọi transaction.abort) và phải xoá tin.
 *   - allowed=true  → ghi returned object vào RTDB.
 */
function nextRateState(current, now = Date.now(), max = MESSAGE_RATE_MAX) {
  const bucket = rateBucket(now);
  const slot = current && typeof current === 'object' && Number.isFinite(current.bucket)
    ? current
    : { bucket: 0, count: 0 };
  if (slot.bucket === bucket) {
    const count = (Number.isFinite(slot.count) ? slot.count : 0) + 1;
    return { bucket, count, allowed: count <= max };
  }
  // Xô mới (hoặc dữ liệu rác) → đếm lại từ 1.
  return { bucket, count: 1, allowed: true };
}

module.exports = {
  MESSAGE_RATE_MAX,
  MESSAGE_RATE_WINDOW_MS,
  rateBucket,
  nextRateState
};
