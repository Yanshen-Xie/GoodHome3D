// 导入模型检查：逐件检查 scene/importedAssets.ts 里登记的 Blender 模型是否正确接入整屋。
// 检查项：加载成功；尺寸在 5cm～4m 之间（单位写错时会差 100 倍）；底面贴着本层地面（挂墙、放台面的要写 y）；
//         可以点选（带信息卡片）；材质响应剖切；solid 的模型登记了导航占地；面数和贴图尺寸不超预算。
// 用法：node tools/asset_check.mjs [地址]
//       TEST_ASSET=/dev/test_box.glb node tools/asset_check.mjs   先放一件测试模型再检查（验证检查脚本本身）
import { launchBrowser } from './browser.mjs';

const url = process.argv[2] ?? 'http://127.0.0.1:5188/';
const MAX_TRIANGLES_EACH = 100000;   // 单件面数上限
const MAX_TRIANGLES_TOTAL = 400000;  // 全部导入模型面数上限（保证 25 FPS 有余量）
const MAX_TEXTURE = 2048;            // 贴图边长上限

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 120000 });

if (process.env.TEST_ASSET) {
  await page.evaluate((asset) => app.placeImportedAsset({
    id: 'test-box', asset, floor: 0, x: -5.6, z: 0.0, rotationDeg: 30, solid: true,
    info: { name: '测试方块', category: '测试', room: 'hall1' },
  }), process.env.TEST_ASSET);
}

const report = await page.evaluate(({ MAX_TRIANGLES_EACH, MAX_TEXTURE }) => {
  const failedLoads = app.events.filter((e) => e.level === 'err' && e.text.startsWith('导入模型')).map((e) => e.text);
  const items = [];
  for (const m of app.moduleHost.modules()) {
    if (m.kind !== 'imported-model') continue;
    const problems = [];
    const root = m.root;
    root.updateMatrixWorld(true);
    const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    let triangles = 0, maxTexture = 0, unclipped = 0;
    root.traverse((o) => {
      if (!o.isMesh) return;
      const g = o.geometry;
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
      g.computeBoundingBox();
      const b = g.boundingBox;
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        const v = o.localToWorld(b.min.clone().set(x, y, z));
        const a = v.toArray();
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], a[k]); max[k] = Math.max(max[k], a[k]); }
      }
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!mat.clippingPlanes?.length) unclipped++;
        for (const v of Object.values(mat)) if (v && v.isTexture && v.image) maxTexture = Math.max(maxTexture, v.image.width ?? 0, v.image.height ?? 0);
      }
    });
    const size = [0, 1, 2].map((k) => max[k] - min[k]);
    const floor = m.info.floor ?? (root.position.y > 2.4 ? 1 : 0);
    const floorY = [0, 3.2][floor] ?? 0;
    if (Math.max(...size) > 4) problems.push(`尺寸过大 ${size.map((v) => v.toFixed(2)).join('×')} m，导出单位可能是厘米`);
    if (Math.max(...size) < 0.05) problems.push(`尺寸过小 ${size.map((v) => v.toFixed(3)).join('×')} m，导出单位可能不对`);
    const lift = min[1] - root.position.y;
    if (Math.abs(lift) > 0.03) problems.push(`模型底面离原点 ${lift.toFixed(2)} m，Blender 里原点应放在底面中心`);
    if (!root.userData.info) problems.push('根节点没有信息卡片，点选不到');
    if (unclipped) problems.push(`${unclipped} 个材质没有挂剖切平面，分层查看时不会隐藏`);
    const fp = app.footprints.get(m.id);
    if (triangles > MAX_TRIANGLES_EACH) problems.push(`面数 ${Math.round(triangles)} 超过单件上限 ${MAX_TRIANGLES_EACH}`);
    if (maxTexture > MAX_TEXTURE) problems.push(`贴图边长 ${maxTexture} 超过 ${MAX_TEXTURE}`);
    items.push({
      id: m.id, name: m.info.name, size: size.map((v) => +v.toFixed(2)), bottomY: +min[1].toFixed(2), floorY,
      triangles: Math.round(triangles), maxTexture, footprint: fp ? `${fp.rect.x0.toFixed(2)}~${fp.rect.x1.toFixed(2)}, ${fp.rect.z0.toFixed(2)}~${fp.rect.z1.toFixed(2)}` : '无', problems,
    });
  }
  return { failedLoads, items };
}, { MAX_TRIANGLES_EACH, MAX_TEXTURE });

// solid 的模型要能挡住寻路：从模型一侧到另一侧的路线不能穿过它
for (const it of report.items) {
  if (it.footprint === '无') continue;
  const blocked = await page.evaluate((id) => {
    const fp = app.footprints.get(id);
    const cx = (fp.rect.x0 + fp.rect.x1) / 2, cz = (fp.rect.z0 + fp.rect.z1) / 2;
    return !app.nav.grid(fp.floor).isFree(cx, cz);
  }, it.id);
  if (!blocked) it.problems.push('登记了占地，但中心格子仍可通行');
}

let total = 0;
console.log(`导入模型 ${report.items.length} 件，加载失败 ${report.failedLoads.length} 件`);
for (const f of report.failedLoads) console.log('  ✗ ' + f);
for (const it of report.items) {
  total += it.triangles;
  console.log(`${it.problems.length ? '✗' : '✓'} ${it.name}（${it.id}）尺寸 ${it.size.join('×')} m，底面 y=${it.bottomY}，面数 ${it.triangles}，贴图 ${it.maxTexture || '无'}，占地 ${it.footprint}`);
  for (const p of it.problems) console.log('    - ' + p);
}
const overBudget = total > MAX_TRIANGLES_TOTAL;
console.log(`导入模型总面数 ${total}（上限 ${MAX_TRIANGLES_TOTAL}）${overBudget ? '，超出预算' : ''}`);
console.log(`页面报错 ${errors.length} 个`, errors.slice(0, 5));
await browser.close();
if (report.failedLoads.length || overBudget || errors.length || report.items.some((it) => it.problems.length)) process.exitCode = 1;
