import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'site', 'index.html'), 'utf8');

test('site honors explicit ?lang= query parameter before browser locale', () => {
  assert.match(html, /new URLSearchParams\(location\.search\)\.get\('lang'\)/);
  assert.match(html, /langParam === 'zh' \|\| langParam === 'en'/);
  assert.match(html, /navigator\.language/);
});

test('site uses dynamic --header-offset and protects #top hash visibility', () => {
  assert.match(html, /--header-offset:\s*72px/);
  assert.match(html, /scroll-padding-top:\s*calc\(var\(--header-offset\)\s*\+\s*16px\)/);
  assert.match(html, /scroll-margin-top:\s*calc\(var\(--header-offset\)\s*\+\s*16px\)/);
  assert.match(html, /function syncHeaderOffset\(\)/);
  assert.match(html, /new ResizeObserver\(syncHeaderOffset\)/);
  assert.match(html, /location\.hash === '#top'/);
  assert.doesNotMatch(html, /scroll-margin-top:\s*176px/);
});

test('site clipboard handler reports honest status on failure or missing API', () => {
  assert.match(html, /<span id="copy-status"[^>]*role="status"[^>]*aria-live="polite"><\/span>/);
  assert.match(html, /<pre id="cfg-out" tabindex="-1"><\/pre>/);
  assert.match(html, /navigator\.clipboard && typeof navigator\.clipboard\.writeText === 'function'/);
  assert.match(html, /await navigator\.clipboard\.writeText\(currentConfig\(\)\);\s*if \(request !== copyRequest\) return;\s*btn\.textContent = dict\.copied;/);
  assert.match(html, /Clipboard blocked — text selected, press Ctrl\/Cmd\+C/);
  assert.match(html, /无法自动写入剪贴板，已选中内容，请手动复制/);
  assert.match(html, /Select & copy/);
  assert.match(html, /手动复制/);
});

test('sqlite-restore-drill renders compact live summary banner above toggles and scroll hint', () => {
  const summaryIdx = html.indexOf('id="sim-summary"');
  const firstToggleIdx = html.indexOf('id="flt-missing"');
  assert.ok(summaryIdx > -1 && firstToggleIdx > summaryIdx, '#sim-summary must appear before first toggle');
  assert.match(html, /id="sim-summary-state"/);
  assert.match(html, /id="sim-summary-counts"/);
  assert.match(html, /项异常 · .*孤儿/);
  assert.match(html, /scroll-hint/);
});

test('site includes restrained back-link to xunqiao.xyz with safe local preview override', () => {
  assert.match(html, /<a class="btn" id="home-link" href="https:\/\/xunqiao\.xyz\/" data-i18n="navHome">← Xunqiao<\/a>/);
  assert.match(html, /navHome:\s*'← Xunqiao'/);
  assert.match(html, /navHome:\s*'← 寻桥'/);
  assert.match(html, /#home-link\s*\{[^}]*white-space:\s*nowrap;/);
  assert.match(html, /\(location\.hostname === '127\.0\.0\.1' \|\| location\.hostname === 'localhost'\) && location\.port === '4191'/);
  assert.match(html, /const homeBase = isLocalBundle \? 'http:\/\/127\.0\.0\.1:3010' : 'https:\/\/xunqiao\.xyz';/);
  assert.match(html, /fromParam === 'projects'/);
  assert.match(html, /homeLink\.href = `\$\{homeBase\}\$\{fromParam === 'projects' \? '\/projects' : '\/'\}`;/);
  assert.match(html, /window\.history\.back\(\)/);
});

test('snippet changes keep focus, scroll position and clipboard feedback in sync', () => {
  assert.match(html, /clearCopyFeedback\(\);\s*output\.textContent = content;\s*output\.scrollTop = 0;\s*output\.scrollLeft = 0;/);
  assert.match(html, /if \(request !== copyRequest\) return;\s*const range = document\.createRange/);
  assert.match(html, /t\.tabIndex = selected \? 0 : -1/);
  assert.match(html, /snippetTabs\[next\]\.focus/);
});
