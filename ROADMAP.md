# CatChat — lộ trình thành một web full stack thật

> Đánh giá dựa trên mã nguồn hiện tại (2026-10): `index.html` + 50 file JS (~11k dòng) chạy trực tiếp
> trên Firebase Hosting, không build step; dữ liệu ở Realtime Database; Auth Email/Password; ảnh ở
> Storage; 4 Cloud Function tuỳ chọn.

## 0. Trạng thái sau đợt 29 — phần nào đã xong

| Hạng mục | Trạng thái | Ở đâu |
|---|---|---|
| `functions/package.json` (Node 22, firebase-admin, firebase-functions), `functions/.gitignore` | ✅ xong | `functions/` |
| Emulator (auth 9099, database 9000, storage 9199, functions 5001, hosting 5000, UI 4000) | ✅ xong | `firebase.json → emulators` |
| `storage.rules` + khai báo `storage` trong `firebase.json` | ✅ xong (cần dán vào Console) | `storage.rules` |
| CI kiểm tra tĩnh + deploy hosting tuỳ chọn | ✅ xong | `.github/workflows/deploy.yml`, `scripts/verify.mjs` |
| Build step: bundle 49 JS + 20 CSS → dist/ có hash | ✅ xong (đợt 30) | `scripts/build.mjs`, `firebase.json public=dist`, `tests/dist-smoke.test.mjs` |
| Bịt lỗ hổng `name` / `timestamp` / `adminLog` trong Rules | ✅ xong (JSON mới ở chat) | `database.rules.json` |
| PWA: manifest, icon, Service Worker network-first, cache-bust theo `VERSION` | ✅ xong | `manifest.webmanifest`, `sw.js`, `assets/js/features/pwa.js` |
| Menu ⋯ gộp Trả lời / Lưu / Sao chép / Sửa / Ghim / Xoá | ✅ xong | `assets/js/app/messages.js`, `chat-pro.css` |
| Chạy được khi **không có Storage** (gói miễn phí) | ✅ xong | `assets/js/app/media.js`: ảnh bằng liên kết https, avatar chữ |
| Tự kiểm thử trong CI: mô phỏng Rules + smoke test jsdom | ✅ xong | `tests/`, `.github/workflows/deploy.yml` |
| Tối ưu mobile: ⋯ luôn hiện trên cảm ứng, vùng chạm 44px, safe-area trên, chữ 15–16px | ✅ xong | `assets/css/mobile.css`, `index.html` |
| Giao diện app riêng cho điện thoại: nhận diện lúc tải, thanh tab 4 mục, ngăn kéo kênh, bảng cài đặt | ✅ xong | `assets/js/app/ui-mode.js`, `assets/js/app/mobile-ui.js`, `assets/css/mobile-app.css` |
| Sửa cảnh báo `apple-mobile-web-app-capable` và lỗi `keydown` của bản nháp (`event.key` undefined) | ✅ xong | `index.html`, `assets/js/features/drafts.js` |
| Sửa ngăn kéo kênh bị lớp mờ che trên điện thoại + thêm nút ✕, lọc kênh, vuốt để đóng | ✅ xong | `assets/css/mobile-app.css`, `assets/js/app/mobile-ui.js` |
| Bỏ `backdrop-filter` ở các dải cố định, giới hạn ảnh tin nhắn, cache Google Fonts khi ngoại tuyến | ✅ xong | `assets/css/mobile-app.css`, `sw.js` |
| Lối tắt PWA (`?view=chat` · `members` · `announcements`) đọc đúng sau khi đăng nhập | ✅ xong (đợt 26) | `assets/js/app/deep-link.js`, `manifest.webmanifest` |
| Chuyển kênh khi đang gõ dở: lưu nháp, không hỏi lại vô ích | ✅ xong (đợt 26) | `assets/js/app/channels.js`, `assets/js/features/drafts.js` |
| Vuốt đóng ngăn kéo luôn kết thúc đúng (kể cả khi nhấc tay ngoài ngăn kéo) | ✅ xong (đợt 26) | `assets/js/app/mobile-ui.js` |
| Test dùng chung một harness + 7 tệp chạy trong CI | ✅ xong (đợt 26) | `tests/harness.mjs`, `tests/package.json` |
| Màn hình chờ cho mạng yếu: tiến trình tự nhích, số giây đã chờ, chẩn đoán nguyên nhân, nút Thử lại | ✅ xong (đợt 29) | `assets/js/features/boot-screen.js`, `assets/js/app/ui-helpers.js` |
| Cổng định danh không treo cửa (mọi bước có hạn chót, quá hạn thì cho vào) | ✅ xong (đợt 29) | `assets/js/features/identity-guard.js`, `assets/js/app/channels.js` |
| Khoá theo máy/IP: chỉ khoá đăng nhập, không tự `/bans`/không tự xoá; admin không bị khoá; sổ định danh tự lành | ✅ xong (đợt 29, không đổi Rules) | `assets/js/features/identity-guard.js` |
| Mạng yếu: báo lỗi sớm + nút Thử lại, SW trả cache sau 3,2 giây | ✅ xong (đợt 27) | `assets/js/app/early-guard.js`, `sw.js` |
| Ngăn kéo mobile: bấm kênh luôn đóng, lớp mờ không thể kẹt | ✅ xong (đợt 27) | `assets/js/app/mobile-ui.js`, `assets/css/mobile-app.css` |
| Tên “admin” dùng chung + nhãn “Quản trị”/“Thành viên” theo uid thật | ✅ xong (đợt 27, **cần dán Rules mới**) | `assets/js/features/{name-guard,admin-badges}.js`, `database.rules.json` |
| App Check **enforce** cho RTDB + Storage | ⏳ việc trong Console (xem `SECURITY.md` §2) |
| Rate limit thật ở Functions | ✅ trigger `enforce*MessageRate` (đợt 30) — giữ ghi trực tiếp cho mượt, server xoá tin vượt 12/10s |
| Chuyển ghi tin nhắn sang Function (callable) | ⏳ P2 — cân nhắc nếu trigger chưa đủ; hiện trigger + App Check đã là nơi quyết định |
| Tìm kiếm lịch sử, phân trang, DM, vai trò | ⏳ P1 |
| Push notification (FCM) — code + Rules + Function đã xong, chờ bật Console | ✅ code (đợt 30) | `assets/js/features/push.js`, `/pushTokens`, `functions/index.js` |
| Hàng chờ gửi ngoại tuyến (outbox) | ✅ code (đợt 30) | `assets/js/features/outbox.js`: localStorage + tự gửi khi có mạng, giãn 1s/tin |
| Chấm “tin mới” ở danh sách kênh | ✅ code (đợt 30) | `/channelActivity` + `isChannelUnread` trong `channels.js` |
| ESLint (flat config) + CI | ✅ code (đợt 30) | `eslint.config.mjs`, `scripts/eslint-run.mjs`, job tests trong deploy.yml |
| Biết “đã xem” (read receipt) | ✅ code (đợt 30) | `/channelReads/<kênh>/<uid>` + nhãn `Đã xem bởi …` dưới tin mình |
| Lịch sử sửa tin nhắn | ✅ code (đợt 30) | `editHistory` JSON trong tin + panel bật/tắt ở nhãn “đã chỉnh sửa” |
| Vai trò moderator | ✅ code (đợt 30) | `/moderators/<uid>`, xoá/ghim tin người khác, nút cấp ở tab admin |
| Tìm kiếm đào sâu (tải thêm khi 0 kết quả) | ✅ code (đợt 30) | `maybeDeepenSearch` trong `messages.js`, harness `once()` tôn trọng endAt/limit |
| Tin nhắn riêng (DM) | ✅ code (đợt 30) | `/userDms` + `/dmMessages`, `dms.js`, nút trong hồ sơ thành viên |
| Báo lỗi client + checklist Console | ✅ code (đợt 30) | `error-report.js` / `errorReportUrl`; README mục “bật thật” |

## 1. Đang có gì (không cần làm lại)

| Lớp | Hiện trạng |
|---|---|
| Frontend | SPA thuần JS, tách module theo tính năng, CSS 20 lớp, theme + giảm chuyển động, giao diện mobile riêng |
| Auth | Email/Password, phân quyền admin 3 nguồn (`/admins`, email, custom claim) |
| Database | RTDB 23 node, Rules gốc đóng, validate độ dài/kiểu, whitelist reaction |
| Storage | Ảnh chat + avatar (chưa có `storage.rules` trong repo) |
| Backend | 4 Cloud Function: xoá Auth, lấy mã IP, khoá định danh, trigger hạn mức |
| Vận hành | Hosting + CSP/header bảo mật trong `firebase.json` |

## 2. Việc **bắt buộc** để gọi là full stack (P0)

### 2.1 Backend phải là nơi quyết định, không phải trình duyệt

Hiện tại mọi thứ quan trọng đều do client tự khai. Ba lỗ hổng cụ thể trong Rules hiện tại:

| Lỗ hổng | Hệ quả | Cách sửa |
|---|---|---|
| `messages/$id/.validate` chỉ kiểm `name` là chuỗi ≤ 32 | Người dùng gửi tin với `name: "admin"` ⇒ **giả danh quản trị viên** | Bỏ `name` khỏi dữ liệu client, hoặc Cloud Function đối chiếu `/members/<uid>/name` rồi mới ghi |
| `timestamp` chỉ kiểm `isNumber()` | Client gửi timestamp tương lai ⇒ **tin nhắn ghim vĩnh viễn trên cùng**, phá sắp xếp | Dùng `ServerValue.TIMESTAMP`; Rules so `newData.timestamp === now` (sai số ±5s) |
| `/adminLog` cho admin `remove()` | Xoá dấu vết quản trị | Tách node append-only: chỉ `push`, không cho xoá/sửa; hoặc ghi bằng Function |
| `/bans`, `/identityLocks` do client tạo | Người bị cấm tự gỡ nếu Rules sai một dòng | Chuyển sang callable Function có kiểm tra quyền |

**Kết luận:** dứt điểm 4 mục trên = chuyển các luồng ghi nhạy cảm (gửi tin, cấm, xoá, khoá định danh)
sang Cloud Functions (callable + trigger), client chỉ gửi ý định.

### 2.2 Dự án Functions phải deploy được

- Thiếu `functions/package.json` (không có `engines`, `firebase-functions`, `firebase-admin`, lockfile)
  ⇒ `firebase deploy --only functions` hiện **thất bại**.
- Thêm `functions/.eslintrc` hoặc bật kiểm tra cú pháp trong CI.
- Thêm `firebase.json → "emulators"` (auth, database, storage, functions, hosting) để chạy thử ở máy.

### 2.3 Storage Rules

- Chưa có `storage.rules` trong repo ⇒ quyền ghi ảnh/avatar đang phụ thuộc Console.
- Cần: chỉ chủ tài khoản ghi vào `chatImages/<uid>/…` và `avatars/<uid>…`; giới hạn ≤ 5 MB,
  `contentType` ∈ jpeg/png/webp; chặn ghi đè ảnh người khác; thêm `"storage"` vào `firebase.json`.
- Kèm giới hạn phía client (đã có nén) và dọn ảnh mồ côi khi tin nhắn bị xoá (Function theo lịch).

### 2.4 App Check + chống lạm dụng phía server

- Bật App Check (reCAPTCHA v3) và **enforce** cho RTDB + Storage; hiện chỉ có khung `appcheck.js`.
- Rate limit thật ở Functions: N tin/phút/uid, N ảnh/ngày/uid (client bucket chỉ là trải nghiệm).
- Cloud Armor/budget alert đã ghi trong `SECURITY.md`, cần bật thực tế.

### 2.5 CI/CD

- GitHub Actions: `node --check` toàn bộ JS → rules unit test (Firebase Emulator + `@firebase/rules-unit-testing`)
  → deploy `hosting` / `rules` / `functions` khi merge `main`.
- Hai môi trường: `staging` + `production` (`.firebaserc` hai project, `firebase use`).
- Không có build step nên asset không có hash ⇒ phải thêm version vào query hoặc Service Worker cache-bust
  để tránh trình duyệt dùng CSS/JS cũ sau khi deploy.

## 3. Việc nên làm để dùng được lâu dài (P1)

| Hạng mục | Vì sao | Gợi ý triển khai |
|---|---|---|
| **Tìm kiếm tin nhắn** | Hiện chỉ tìm trong 100 tin đang tải | Đồng bộ `messages` sang BigQuery/Algolia bằng Extension; hoặc Firestore + `where` |
| **Phân trang & lịch sử** | `limitToLast(100)` + "tải thêm 50" là chặn cứng | Giữ RTDB cho realtime, archive tin cũ sang Firestore/BigQuery |
| **Thông báo (push)** | Đóng tab là mất tin | Service Worker + FCM, token lưu `/devices`; Rules theo `auth.uid` |
| **PWA / offline** | Web chat cần cài như app | `manifest.webmanifest` + SW cache app shell, offline queue cho tin nhắn |
| **DM / phòng riêng** | Chat chỉ có kênh công khai | Node `/threads/<id>` + Rules theo thành viên; hoặc chuyển sang Firestore |
| **Tệp đính kèm** | Chỉ có ảnh | Storage + validate loại/dung lượng + quét virus (Extension) |
| **Vai trò chi tiết** | Chỉ có admin/không | `/roles/<uid> = {moderator, …}`, Rules đọc theo role, không hard-code email |
| **Chỉ số & log** | Không biết lỗi thật khi người dùng báo | Firebase Analytics + Sentry (web) + Structured logs của Functions |

## 4. Vận hành & dữ liệu (P2 nhưng đừng bỏ)

- **Backup**: bật RTDB daily backup + export định kỳ ra GCS; thử khôi phục 1 lần.
- **Retention**: chính sách xoá tin > N tháng, ảnh mồ côi, `/adminLog` > 90 ngày (Function theo lịch).
- **Chi phí**: RTDB tính theo lượt tải; các listener `value` trên node lớn (`/identityLedger`,
  `/members`) nên chuyển sang đọc có giới hạn hoặc cache server.
- **Tuân thủ**: xuất dữ liệu của một người, xoá hoàn toàn (Auth + RTDB + Storage) trong 1 lệnh admin.
- **Kiểm thử**: đã có Rules + jsdom (7 tệp, chạy trong CI) nhưng **chưa có E2E trên trình duyệt thật**.
  Bước tiếp theo: Playwright cho đăng nhập, gửi tin, sửa/xoá, cấm, xoá kênh, cài PWA — chạy trên
  Chromium + WebKit để bắt lỗi iOS Safari mà jsdom không thấy.

## 5. Thứ tự làm đề xuất

1. ~~`functions/package.json` + emulator + CI~~ — **đã xong (đợt 19)**.
2. ~~`storage.rules`~~ — **đã xong**; còn **enforce App Check** trong Console (bước tay, 15 phút).
3. ~~Bịt 3 lỗ hổng Rules ở §2.1~~ — **đã xong ở mức Rules** (tên/timestamp/adminLog append-only);
   bước còn lại là chuyển ghi tin nhắn sang Function để chống spam ở phía server (2–3 ngày).
4. ~~Push notification~~ — **code xong (đợt 30)**: `push.js` + `/pushTokens` Rules + hai Function
   `onChannelMessagePush`/`onGeneralMessagePush` + SW `notificationclick`. Còn bước tay:
   deploy Functions, lấy VAPID key, đặt `enablePushNotifications` + `fcmVapidKey` trong `config.js`.
5. Tìm kiếm + phân trang lịch sử (BigQuery sync) (2–3 ngày).
6. DM + tệp đính kèm + vai trò chi tiết (1 tuần).

> Tiêu chí "đã là full stack": một người dùng ác ý gọi thẳng REST API Firebase **không** làm được gì
> ngoài việc app cho phép; mọi thay đổi đi qua một pipeline có test và có thể rollback; khi có sự cố
> có log, có backup, có thông báo.
