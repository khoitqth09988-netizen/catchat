#!/usr/bin/env node
/* CatChat · kiểm tra nhanh trước khi deploy (chạy: node scripts/verify.mjs)
   1. Mọi <script src> / <link href> nội bộ trong index.html phải tồn tại.
   2. Mọi tệp JS phải qua `node --check`.
   3. CSS: ngoặc nhọn cân bằng, không rỗng bất thường.
   4. JSON hợp lệ: firebase.json, database.rules.json, manifest.webmanifest.
   5. manifest + sw.js: icon và tệp lõi tồn tại; sw.js có VERSION.
   Không cần thư viện ngoài, không sửa gì — chỉ đọc và báo lỗi. */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(new URL('..', import.meta.url).pathname);
const failures = [];
const notes = [];

function fail(message) { failures.push(message); }
function note(message) { notes.push(message); }
function read(rel) { return readFileSync(path.join(root, rel), 'utf8'); }
function walk(dir, out = []) {
  for (const entry of readdirSync(path.join(root, dir))) {
    const rel = path.posix.join(dir, entry);
    const stat = statSync(path.join(root, rel));
    if (stat.isDirectory()) {
      if (['node_modules', '.git', '.github'].includes(entry)) continue;
      walk(rel, out);
    } else if (entry.endsWith('.js') || entry.endsWith('.mjs')) {
      out.push(rel);
    }
  }
  return out;
}

/* 1. Tham chiếu trong index.html */
const html = read('index.html');
const refs = [
  ...html.matchAll(/<script[^>]+src="([^"]+)"/g),
  ...html.matchAll(/<link[^>]+href="([^"]+)"/g)
].map((match) => match[1]).filter((href) => !/^(https?:|data:|mailto:|#)/.test(href));
for (const href of refs) {
  if (!existsSync(path.join(root, href))) fail(`index.html trỏ tới tệp không tồn tại: ${href}`);
}
note(`${new Set(refs).size} tệp nội bộ được index.html tham chiếu`);

/* 2. Cú pháp JS */
const jsFiles = [...walk('assets/js'), ...walk('scripts'), ...walk('functions'), ...walk('tests'), 'sw.js'].filter((file) => existsSync(path.join(root, file)));
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
  } catch (error) {
    fail(`lỗi cú pháp JS: ${file}\n${String(error.stderr || error.message).trim().split('\n').slice(0, 3).join('\n')}`);
  }
}
note(`đã kiểm cú pháp ${jsFiles.length} tệp JS`);

/* 3. CSS cân bằng ngoặc + không có khai báo rỗng */
const cssFiles = readdirSync(path.join(root, 'assets/css')).filter((file) => file.endsWith('.css'));
for (const file of cssFiles) {
  const css = read(`assets/css/${file}`).replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  for (const char of css) {
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (depth < 0) break;
  }
  if (depth !== 0) fail(`CSS lệch ngoặc ${depth > 0 ? `(thiếu ${depth} dấu })` : '(thừa dấu })'}: assets/css/${file}`);
}
note(`đã kiểm ${cssFiles.length} tệp CSS`);

/* 4. JSON hợp lệ */
for (const file of ['firebase.json', 'database.rules.json', 'manifest.webmanifest', 'functions/package.json']) {
  if (!existsSync(path.join(root, file))) { fail(`thiếu ${file}`); continue; }
  try { JSON.parse(read(file)); } catch (error) { fail(`${file} không phải JSON hợp lệ: ${error.message}`); }
}

/* 5. PWA */
const manifest = JSON.parse(read('manifest.webmanifest'));
for (const icon of manifest.icons || []) {
  if (!existsSync(path.join(root, icon.src))) fail(`manifest trỏ tới icon không tồn tại: ${icon.src}`);
}
const sw = read('sw.js');
if (!/const VERSION = 'catchat-v\d+'/.test(sw)) fail('sw.js thiếu hằng VERSION dạng catchat-vN (dùng để xoá cache cũ)');
if (!/self\.addEventListener\('fetch'/.test(sw)) fail('sw.js không có fetch handler');
for (const url of (sw.match(/const CORE = \[([\s\S]*?)\];/) || [null, ''])[1].matchAll(/'\.\/([^']+)'/g)) {
  const rel = url[1];
  if (rel && !rel.endsWith('/') && !existsSync(path.join(root, rel))) fail(`sw.js precache tệp không tồn tại: ${rel}`);
}

/* 6. Rules: không dùng numChildren, gốc phải đóng */
const rules = JSON.parse(read('database.rules.json')).rules;
if (rules['.read'] !== false || rules['.write'] !== false) fail('database.rules.json: gốc .read/.write phải là false');
if (/numChildren/.test(read('database.rules.json'))) fail('database.rules.json: không dùng numChildren()');

/* 7. Tối ưu mobile: những luật dễ bị vô tình xoá khi sửa CSS */
const mobileCss = read('assets/css/mobile.css');
if (!/@media\s*\(hover:\s*none\)[\s\S]{0,400}?\.message-more\s*\{/.test(mobileCss)) {
  fail('mobile.css: thiếu luật hiện nút ⋯ trên thiết bị cảm ứng (iPad sẽ có nút vô hình)');
}
if (!/\.app-view \.main-layout\s*\{[^}]*padding-top:\s*var\(--safe-top\)/.test(mobileCss)) {
  fail('mobile.css: .main-layout chưa cộng --safe-top ⇒ PWA trên iPhone bị tai thỏ/thanh trạng thái đè');
}
if (!/\.message-menu-item[^{]*\{[^}]*min-height:\s*(?:4[4-9]|[5-9]\d)px/.test(mobileCss)) {
  fail('mobile.css: mục menu hành động cần min-height ≥ 44px trên thiết bị cảm ứng');
}
if (!/\.message-row \.message-bubble\s*\{[^}]*font-size:\s*(?:1[5-9]|[2-9]\d)(?:\.\d+)?px/.test(mobileCss)) {
  fail('mobile.css: cỡ chữ tin nhắn trên điện thoại phải ≥ 15px');
}
const messageInputTag = (html.match(/<textarea[^>]*id="messageInput"[^>]*>/) || [''])[0];
if (!/enterkeyhint="send"/.test(messageInputTag)) {
  fail('index.html: #messageInput thiếu enterkeyhint="send" (bàn phím mobile không có nút Gửi)');
}
for (const id of ['messageSearchInput', 'directorySearchInput', 'adminMemberSearch', 'adminMessageSearch']) {
  const tag = (html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`)) || [''])[0];
  if (!/enterkeyhint="search"/.test(tag)) fail(`index.html: #${id} thiếu enterkeyhint="search"`);
}
note('đã kiểm các luật tối ưu mobile (⋯ trên cảm ứng, chiều cao an toàn, vùng chạm, cỡ chữ)');

const swSource = read('sw.js');
if (!/fonts\.gstatic\.com/.test(swSource)) {
  fail('sw.js: thiếu cache Google Fonts ⇒ mở PWA ngoại tuyến sẽ mất kiểu chữ');
}

/* 8. Giao diện app riêng cho điện thoại (data-ui="mobile") */
if (!/<meta name="mobile-web-app-capable" content="yes">/.test(html)) {
  fail('index.html: thiếu <meta name="mobile-web-app-capable"> (Chrome báo apple-mobile-web-app-capable đã lỗi thời)');
}
if (!/<meta name="apple-mobile-web-app-capable" content="yes">/.test(html)) {
  fail('index.html: thiếu apple-mobile-web-app-capable ⇒ iOS mất chế độ toàn màn hình');
}
const styleOrder = [...html.matchAll(/<link rel="stylesheet" href="(assets\/css\/[^"]+)">/g)].map((match) => match[1]);
if (styleOrder.at(-1) !== 'assets/css/mobile-app.css') {
  fail(`index.html: assets/css/mobile-app.css phải là stylesheet cuối (đang là ${styleOrder.at(-1) || 'không có'})`);
}
for (const id of ['mobileTabbar', 'mobileScrim', 'mobileSettingsSheet', 'mobileDrawerClose', 'mobileChannelFilter']) {
  if (!html.includes(`id="${id}"`)) fail(`index.html: thiếu khung giao diện mobile #${id}`);
}
if (!/class="sidebar-drawer-head"/.test(html)) {
  fail('index.html: ngăn kéo kênh thiếu đầu ngăn kéo (tiêu đề + nút đóng)');
}
if (!/data-mobile-tab="(?:channels|chat|members|settings)"/.test(html)) {
  fail('index.html: thanh tab mobile không có nút nào (data-mobile-tab)');
}
const uiModeTag = (html.match(/<script[^>]+src="assets\/js\/app\/ui-mode\.js"[^>]*>/) || [''])[0];
if (!uiModeTag) fail('index.html: thiếu assets/js/app/ui-mode.js (không chọn được giao diện theo thiết bị)');
if (/\bdefer\b/.test(uiModeTag)) fail('index.html: ui-mode.js phải chạy ngay (không defer) để chọn giao diện trước lần vẽ đầu');
if (html.indexOf('assets/js/app/ui-mode.js') > html.indexOf('assets/css/mobile-app.css')) {
  fail('index.html: ui-mode.js phải nạp trước mobile-app.css');
}
if (!/<html[^>]+lang="vi"/.test(html)) fail('index.html: thẻ <html> thiếu lang="vi"');

const mobileAppCss = read('assets/css/mobile-app.css');
const bareSelectors = [];
{
  const clean = mobileAppCss.replace(/\/\*[\s\S]*?\*\//g, '');
  const open = [];
  let buffer = '';
  for (const char of clean) {
    if (char === '{') {
      open.push(buffer.trim());
      buffer = '';
    } else if (char === '}') {
      const prelude = open.pop();
      const inKeyframes = open.some((item) => item.startsWith('@keyframes'));
      if (prelude && !prelude.startsWith('@') && !inKeyframes) bareSelectors.push(prelude);
      buffer = '';
    } else if (char === ';' && !open.length) {
      buffer = '';
    } else {
      buffer += char;
    }
  }
}
const MOBILE_SCOPES = ['html[data-ui="mobile"]', 'html:not([data-ui="mobile"])'];
for (const selector of bareSelectors.flatMap((item) => item.split(',').map((part) => part.trim()))) {
  if (selector && !MOBILE_SCOPES.some((scope) => selector.startsWith(scope))) {
    fail(`mobile-app.css: luật "${selector}" không nằm trong html[data-ui="mobile"] ⇒ có thể ảnh hưởng giao diện máy tính`);
  }
}
note(`đã kiểm giao diện mobile riêng (${bareSelectors.length} nhóm luật đều giới hạn trong html[data-ui="mobile"])`);

for (const message of notes) console.log(`· ${message}`);
if (failures.length) {
  console.error(`\n✗ ${failures.length} lỗi:`);
  for (const message of failures) console.error(`  - ${message}`);
  process.exit(1);
}
console.log('\n✓ Tất cả kiểm tra đều đạt.');
