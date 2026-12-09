// 乱点测试：依次点击每个功能页里的每一个按钮和开关（再打乱顺序点第二轮），检查页面是否报错、帧率是否正常。
import { launchBrowser } from './browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('[console.error]', m.text().slice(0, 300)); } });
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 90000 });
await page.waitForTimeout(1500);

const tabs = await page.$$eval('#tabs button', (bs) => bs.map((b) => b.textContent));
let clicks = 0, minFps = 99;
const rnd = (() => { let s = 7; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })();
for (const round of [1, 2]) {
  for (const t of tabs) {
    await page.click(`#tabs button:has-text("${t}")`);
    await page.waitForTimeout(250);
    const subtabs = await page.$$('#left > div:not([style*="none"]) .subtab');
    const subCount = Math.max(1, subtabs.length);
    let tabClicks = 0;
    for (let si = 0; si < subCount; si++) {
      if (subtabs.length) {
        const curSub = (await page.$$('#left > div:not([style*="none"]) .subtab'))[si];
        if (curSub) { await curSub.click(); await page.waitForTimeout(180); }
      }
      // 当前可见子页签里所有按钮和开关
      const sel = '#left > div:not([style*="none"]) .subtab-pane.active button.btn, #left > div:not([style*="none"]) .subtab-pane.active .switch span';
      let items = await page.$$eval(sel, (els) => els.map((e, i) => i));
      if (round === 2) items = items.sort(() => rnd() - 0.5);
      for (const i of items) {
        const el = (await page.$$(sel))[i];
        if (!el) continue;
        try { await el.scrollIntoViewIfNeeded(); await el.click({ timeout: 2000 }); clicks++; tabClicks++; } catch { /* 被遮挡或已隐藏 */ }
        await page.waitForTimeout(round === 1 ? 500 : 220);
        // 大屏打开时会遮住左侧面板，关掉
        if (await page.evaluate(() => app.dashboard.visible)) await page.evaluate(() => app.dashboard.toggle());
        if (await page.evaluate(() => app.rig.mode === 'walk')) await page.keyboard.press('Escape');
      }
    }
    const fps = await page.evaluate(() => app.fps);
    minFps = Math.min(minFps, fps);
    console.log(`第 ${round} 轮 ${t}：点击 ${tabClicks} 个控件，当前帧率 ${fps.toFixed(0)}`);
  }
}
// 视点（含更多视角弹窗）、楼层、漫游、大屏
for (const b of await page.$$('#views button')) {
  if (await b.isVisible()) { await b.click(); await page.waitForTimeout(350); clicks++; }
}
const moreBtn = await page.$('#views .view-more-btn');
if (moreBtn) {
  for (const idx of await page.$$eval('#views-popover button', (bs) => bs.map((_, i) => i))) {
    const isOpen = await page.$eval('#views-popover', (el) => el.classList.contains('show'));
    if (!isOpen) await moreBtn.click();
    const btn = (await page.$$('#views-popover button'))[idx];
    if (btn) { await btn.click(); await page.waitForTimeout(300); clicks++; }
  }
}
await page.keyboard.press('Escape');
for (const b of await page.$$('.floor-switch button')) { await b.click(); await page.waitForTimeout(300); clicks++; }
await page.click('.dash-btn'); await page.waitForTimeout(800); await page.click('.dash-btn');
await page.waitForTimeout(3000);
const state = await page.evaluate(() => ({
  fps: app.fps.toFixed(0),
  people: app.people.list.map((p) => `${p.name}:${p.floor}层${p.room ?? '室外'}(${p.mode})`).join(' '),
  calls: app.renderer.info.render.calls,
  geos: app.renderer.info.memory.geometries, texs: app.renderer.info.memory.textures,
}));
console.log('最终状态', JSON.stringify(state));
console.log(`共点击 ${clicks} 次，最低帧率 ${minFps.toFixed(0)}，错误 ${errors.length} 个`);
await page.screenshot({ path: 'dev/monkey_end.png' });
await browser.close();
if (errors.length || minFps < 25) process.exitCode = 1;
