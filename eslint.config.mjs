/* CatChat · ESLint flat config.
   Chạy: tests/node_modules/.bin/eslint tests scripts functions
   (eslint cài trong tests/package.json để dùng chung npm ci với CI).

   - tests/ + scripts/ + functions/ — module, no-undef + no-unused-vars đầy đủ.
   - assets/js + sw.js — script kinh điển chung global qua 50 file nạp theo thứ
     tự; TẮT no-undef (false positive hàng loạt), chỉ giữ no-unused-vars cảnh báo. */

const RECOMMENDED = {
  'no-constant-condition': ['error', { checkLoops: false }],
  'no-control-regex': 'error',
  'no-debugger': 'error',
  'no-dupe-args': 'error',
  'no-dupe-class-members': 'error',
  'no-dupe-else-if': 'error',
  'no-dupe-keys': 'error',
  'no-duplicate-case': 'error',
  'no-empty-character-class': 'error',
  'no-empty-pattern': 'error',
  'no-ex-assign': 'error',
  'no-extra-boolean-cast': 'error',
  'no-fallthrough': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-irregular-whitespace': 'error',
  'no-loss-of-precision': 'error',
  'no-new-native-nonconstructor': 'error',
  'no-obj-calls': 'error',
  'no-prototype-builtins': 'error',
  'no-self-assign': 'error',
  'no-setter-return': 'error',
  'no-shadow-restricted-names': 'error',
  'no-sparse-arrays': 'error',
  'no-unexpected-multiline': 'error',
  'no-unreachable': 'error',
  'no-unreachable-loop': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unused-labels': 'error',
  'no-useless-backreference': 'error',
  'no-useless-catch': 'error',
  'no-useless-escape': 'error',
  'no-with': 'error',
  'require-atomic-updates': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error'
};

const MODULE_GLOBALS = {
  console: 'readonly', process: 'readonly', Buffer: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly',
  setInterval: 'readonly', clearInterval: 'readonly',
  queueMicrotask: 'readonly',
  URL: 'readonly', URLSearchParams: 'readonly',
  TextEncoder: 'readonly', TextDecoder: 'readonly', crypto: 'readonly',
  fetch: 'readonly', window: 'readonly', document: 'readonly',
  localStorage: 'readonly', sessionStorage: 'readonly',
  navigator: 'readonly', location: 'readonly',
  CustomEvent: 'readonly', Event: 'readonly', MouseEvent: 'readonly',
  KeyboardEvent: 'readonly', Notification: 'readonly',
  requestAnimationFrame: 'readonly', cancelAnimationFrame: 'readonly',
  JSDOM: 'readonly', firebase: 'readonly', CatChat: 'readonly',
  module: 'readonly', require: 'readonly', __dirname: 'readonly', exports: 'writable'
};

export default [
  {
    ignores: ['**/node_modules/**', 'dist/**', 'tests/package-lock.json', 'functions/package-lock.json']
  },
  {
    files: ['tests/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: MODULE_GLOBALS
    },
    rules: {
      ...RECOMMENDED,
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': 'off'
    }
  },
  {
    files: ['functions/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: MODULE_GLOBALS
    },
    rules: {
      ...RECOMMENDED,
      'no-undef': 'error',
      'no-unused-vars': ['error', { args: 'none', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': 'off'
    }
  },
  {
    // App source: 50 script kinh điển chung global — no-undef/no-unused-vars
    // báo hàng trăm false positive (biến dùng liên file). Giữ rules “bug thật”:
    // cú pháp, duplicate key, unreachable, escape thừa…
    files: ['assets/js/**/*.js', 'sw.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script'
    },
    rules: {
      ...RECOMMENDED,
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
      // Cờ `busy/flushing = true; try {} finally { busy = false }` là mẫu chuẩn
      // của app single-thread — rule này báo sai.
      'require-atomic-updates': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-console': 'off'
    }
  }
];
