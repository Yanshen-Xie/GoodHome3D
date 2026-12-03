// 离线检查：用 file:// 直接打开构建出的单文件 HTML，确认能启动、无报错，并且没有任何联网请求。
// 用法：node tools/offline_check.mjs [dist/index.html]
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from './browser.mjs';

const file = path.resolve(process.argv[2] ?? 'dist/index.html');
if (!fs.existsSync(file)) { console.log('找不到 ' + file + '，先执行 npm run build'); process.exit(1); }
const sizeMB = fs.statSync(file).size / 1024 / 1024;
const browser = await launchBrowser();
const context = await browser.newContext({ offline: true, viewport: { width: 1600, height: 900 } });
const page = await context.newPage();
const errors = [];
const network = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('request', (r) => { if (!/^(data|blob|file):/.test(r.url())) network.push(r.url()); });
const t0 = Date.now();
await page.goto(pathToFileURL(file).href);
let loaded = true;
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 180000 }).catch(() => { loaded = false; });
const seconds = (Date.now() - t0) / 1000;
if (loaded) await page.waitForTimeout(3000);
console.log(`文件 ${path.basename(file)}，${sizeMB.toFixed(1)} MB，启动用时 ${seconds.toFixed(1)} 秒`);
console.log(loaded ? '离线启动成功' : '离线启动失败（180 秒内没有进入主界面）');
console.log(`联网请求 ${network.length} 个` + (network.length ? '：\n' + network.slice(0, 10).join('\n') : ''));
console.log(`报错 ${errors.length} 个` + (errors.length ? '：\n' + errors.slice(0, 10).join('\n') : ''));
await browser.close();
if (!loaded || network.length || errors.length) process.exitCode = 1;
