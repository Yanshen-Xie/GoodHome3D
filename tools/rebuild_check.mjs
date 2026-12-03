// 销毁与重建检查：连续三轮「使用 → app.dispose() → startApp()」，每轮比较页面元素和显存资源数量，确认没有泄漏。
// 用法：node tools/rebuild_check.mjs [地址]
import { launchBrowser } from './browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 120000 });

const use = () => page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const id of ['safety', 'comfort', 'green', 'smart', 'layers', 'overview']) { app.activateTab(id); await wait(300); }
  app.toggleDashboard(); await wait(800); app.toggleDashboard();
  app.activateTab('safety'); app.features.safety.startFire(); await wait(4000); app.features.safety.resetFire(true);
  app.activateTab('overview'); await wait(1500);
});
const measure = () => page.evaluate(() => ({
  画布: document.querySelectorAll('canvas').length,
  标签页按钮: document.querySelectorAll('#tabs button').length,
  场景标签: document.querySelectorAll('.label-layer .lbl').length,
  几何体: app.renderer.info.memory.geometries,
  纹理: app.renderer.info.memory.textures,
  导航占地: app.footprints.list().length,
  场景模块: app.moduleHost.modules().length,
}));

const rounds = [];
for (let round = 1; round <= 3; round++) {
  await use();
  rounds.push(await measure());
  console.log(`第 ${round} 轮`, JSON.stringify(rounds[round - 1]));
  if (round === 3) break;
  await page.evaluate(async () => {
    const old = window.app;
    old.dispose();
    window.__rebuilt = await window.startApp();
    if (window.app === old) throw new Error('重建后 window.app 没有更新');
  });
  await page.waitForTimeout(2000);
}
const same = rounds.every((r) => JSON.stringify(r) === JSON.stringify(rounds[0]));
console.log(same ? '三轮数量一致' : '各轮数量不一致，可能有资源没有释放');
console.log(`报错 ${errors.length} 个`, errors.slice(0, 5));
await browser.close();
if (!same || errors.length) process.exitCode = 1;
