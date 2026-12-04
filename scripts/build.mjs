#!/usr/bin/env node
/* CatChat · Build trang tĩnh sang thư mục dist/ (không cần thư viện ngoài).

   Mục tiêu: 54 script + 30 stylesheet → 1 JS bundle + 1 CSS bundle (giữ nguyên
   thứ tự nạp, không đổi hành vi), tên tệp có hash nội dung để cache vĩnh viễn.

   Giữ NGUYÊN hai script không-defer ở <head> (phải chạy trước paint):
     · ui-mode.js      — gắn data-ui trước khi vẽ, tránh nhấp nháy mobile
     · early-guard.js  — gác cổng trước cả Firebase SDK (mạng yếu)
   Script Firebase SDK (gstatic) và icon/manifest/sw giữ nguyên.

   Chạy: node scripts/build.mjs   →  dist/ (cần cho firebase deploy / emulator)
   Kiểm tra: scripts/verify.mjs tự gọi build và validate output. */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

/** Script bắt buộc phải giữ dạng thẻ riêng, không được gộp vào bundle. */
const KEEP_SEPARATE = new Set([
  'assets/js/app/ui-mode.js',
  'assets/js/app/early-guard.js'
]);

function read(rel) { return readFileSync(path.join(root, rel), 'utf8'); }

function hash8(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 8);
}

function walkCopy(fromRel, toRel) {
  const from = path.join(root, fromRel);
  const to = path.join(dist, toRel);
  mkdirSync(path.dirname(to), { recursive: true });
  writeFileSync(to, readFileSync(from));
}

/* ── 1. Đọc index.html nguồn ───────────────────────────────────────────── */
const html = read('index.html');

const cssHrefs = [...html.matchAll(/<link rel="stylesheet" href="(assets\/css\/[^"]+)"/g)].map((m) => m[1]);
const deferScripts = [...html.matchAll(/<script defer src="(assets\/js\/[^"]+)"><\/script>/g)].map((m) => m[1]);
const headScripts = [...html.matchAll(/<script src="(assets\/js\/[^"]+)"><\/script>/g)].map((m) => m[1]);

if (cssHrefs.length < 5) {
  console.error(`build: tìm thấy quá ít CSS (${cssHrefs.length}) — index.html đổi cấu trúc?`);
  process.exit(1);
}
if (deferScripts.length < 20) {
  console.error(`build: tìm thấy quá ít script defer (${deferScripts.length}) — index.html đổi cấu trúc?`);
  process.exit(1);
}
for (const src of headScripts) {
  if (!KEEP_SEPARATE.has(src)) {
    console.error(`build: script head không-defer mới “${src}” — thêm vào KEEP_SEPARATE hoặc chuyển sang defer.`);
    process.exit(1);
  }
}
const bundledScripts = deferScripts.filter((src) => !KEEP_SEPARATE.has(src));
for (const src of [...bundledScripts, ...cssHrefs, ...headScripts]) {
  if (!existsSync(path.join(root, src))) {
    console.error(`build: tệp không tồn tại: ${src}`);
    process.exit(1);
  }
}

/* ── 2. Gộp JS (giữ nguyên nội dung từng file, nối bằng “;” chặn ASI) ───── */
const jsParts = bundledScripts.map((src) => `/* ── ${src} ── */\n${read(src)}`);
const jsBundle = `/* CatChat bundle · ${bundledScripts.length} tệp · KHÔNG sửa tệp này bằng tay (scripts/build.mjs) */\n${jsParts.join('\n;\n')}\n`;
const jsName = `app.${hash8(jsBundle)}.js`;

/* ── 3. Gộp CSS (thứ tự như index.html — mobile.css phải giữ cuối) ─────── */
const cssParts = cssHrefs.map((src) => `/* ── ${src} ── */\n${read(src)}`);
const cssBundle = `/* CatChat css bundle · ${cssHrefs.length} tệp */\n${cssParts.join('\n')}\n`;
const cssName = `app.${hash8(cssBundle)}.css`;

/* ── 4. Dựng dist/ ─────────────────────────────────────────────────────── */
rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, 'assets/bundle'), { recursive: true });
mkdirSync(path.join(dist, 'assets/js/app'), { recursive: true });
mkdirSync(path.join(dist, 'assets/icons'), { recursive: true });

writeFileSync(path.join(dist, `assets/bundle/${jsName}`), jsBundle);
writeFileSync(path.join(dist, `assets/bundle/${cssName}`), cssBundle);

// Hai script head giữ nguyên đường dẫn (CSP cấm inline script).
for (const src of KEEP_SEPARATE) {
  if (!existsSync(path.join(root, src))) {
    console.error(`build: thiếu ${src}`);
    process.exit(1);
  }
  walkCopy(src, src);
}

// Icon PWA + manifest + sw.
for (const rel of [
  'manifest.webmanifest',
  'sw.js',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/icon-maskable-512.png',
  'assets/icons/apple-touch-icon.png'
]) {
  walkCopy(rel, rel);
}

/* ── 5. Viết dist/index.html: thay CSS/JS bằng bundle ──────────────────── */
let outHtml = html;

// Bỏ toàn bộ link stylesheet nội bộ → một bundle.
outHtml = outHtml.replace(/[ \t]*<link rel="stylesheet" href="assets\/css\/[^"]+">\r?\n?/g, '');
// Chèn bundle CSS ngay trước </head> (thứ tự cascade: bundle giữ đúng thứ tự nguồn).
outHtml = outHtml.replace('</head>', `  <link rel="stylesheet" href="assets/bundle/${cssName}">\n</head>`);

// Bỏ script defer nội bộ (trừ KEEP_SEPARATE — chúng không nằm trong nhóm defer regex này
// vì KEEP_SEPARATE nằm ở head không-defer; vẫn lọc cho chắc).
outHtml = outHtml.replace(/[ \t]*<script defer src="assets\/js\/[^"]+"><\/script>\r?\n?/g, (line) => {
  const src = (line.match(/src="([^"]+)"/) || [])[1];
  return KEEP_SEPARATE.has(src) ? line : '';
});
// Chèn bundle JS sau thẻ Firebase SDK cuối (defer giữ thứ tự với SDK).
outHtml = outHtml.replace(
  /(<script defer src="https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+firebase-storage-compat\.js"><\/script>)/,
  `$1\n  <script defer src="assets/bundle/${jsName}"></script>`
);

if (!outHtml.includes(`assets/bundle/${jsName}`) || !outHtml.includes(`assets/bundle/${cssName}`)) {
  console.error('build: không chèn được bundle vào dist/index.html');
  process.exit(1);
}
if (/<link rel="stylesheet" href="assets\/css\//.test(outHtml)) {
  console.error('build: dist/index.html vẫn còn link CSS nguồn');
  process.exit(1);
}
if (/<script defer src="assets\/js\//.test(outHtml)) {
  console.error('build: dist/index.html vẫn còn script JS nguồn (defer)');
  process.exit(1);
}
for (const src of KEEP_SEPARATE) {
  if (!outHtml.includes(src)) {
    console.error(`build: dist/index.html mất ${src}`);
    process.exit(1);
  }
}
writeFileSync(path.join(dist, 'index.html'), outHtml);

/* ── 6. Validate output ────────────────────────────────────────────────── */
const checks = [];
function must(cond, message) {
  if (!cond) {
    console.error(`build: ${message}`);
    process.exit(1);
  }
  checks.push(message);
}

must(statSync(path.join(dist, `assets/bundle/${jsName}`)).size > 50_000, 'JS bundle đủ lớn');
must(statSync(path.join(dist, `assets/bundle/${cssName}`)).size > 10_000, 'CSS bundle đủ lớn');
must(!outHtml.includes('assets/css/'), 'không còn CSS nguồn trong HTML');
must(!outHtml.includes('src="assets/js/app/config.js"'), 'không còn JS nguồn trong HTML');

// Cú pháp bundle phải hợp lệ.
try {
  execFileSync(process.execPath, ['--check', path.join(dist, `assets/bundle/${jsName}`)], { stdio: 'pipe' });
  checks.push('node --check JS bundle');
} catch (error) {
  console.error(`build: JS bundle lỗi cú pháp\n${error.stderr}`);
  process.exit(1);
}

// Mọi tham chiếu nội bộ trong dist/index.html phải tồn tại.
const refs = [...outHtml.matchAll(/(?:src|href)="((?!https?:|data:|mailto:|#)[^"]+)"/g)].map((m) => m[1]);
for (const ref of refs) {
  const clean = ref.replace(/^\.\//, '');
  must(existsSync(path.join(dist, clean)), `tham chiếu còn thiếu: ${clean}`);
}

console.log(`✓ Build dist/ · JS ${jsName} (${bundledScripts.length} tệp) · CSS ${cssName} (${cssHrefs.length} tệp) · ${checks.length} kiểm tra.`);
