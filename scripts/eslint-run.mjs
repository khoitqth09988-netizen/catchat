#!/usr/bin/env node
/* CatChat · chạy ESLint từ repo root bằng bản cài trong tests/node_modules.
   Gọi: node scripts/eslint-run.mjs  (hoặc: cd tests && npm run lint) */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(root, 'tests', 'node_modules', '.bin', 'eslint');
if (!existsSync(bin)) {
  console.error('Chưa cài ESLint — chạy trước: cd tests && npm ci');
  process.exit(1);
}
const result = spawnSync(bin, [
  'tests', 'scripts', 'functions', 'assets/js', 'sw.js'
], { cwd: root, stdio: 'inherit' });
process.exit(result.status ?? 1);
