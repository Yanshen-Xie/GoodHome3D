#!/usr/bin/env node
// 从运行中的 GoodHome3D 页面直接导出用于 Blender Cycles 烘焙的精确几何（含确定性 uv1）与灯光清单。
// 输出写入指定临时目录（默认 /tmp/goodhome3d-bake，不污染仓库工作区）。
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser } from '../tools/browser.mjs';

const outDir = process.argv[2] ?? '/tmp/goodhome3d-bake';
const url = process.argv[3] ?? 'http://127.0.0.1:5188/';
fs.mkdirSync(outDir, { recursive: true });

const browser = await launchBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.error('PAGEERROR:', e.message));

await page.goto(url);
await page.waitForFunction(() => window.app && !document.getElementById('loading'), null, { timeout: 120000 });
await page.waitForTimeout(800);

const payload = await page.evaluate(async () => {
  const THREE = await import('/node_modules/three/build/three.module.js');
  const { GLTFExporter } = await import('/node_modules/three/examples/jsm/exporters/GLTFExporter.js');

  const exportRoot = new THREE.Group();
  exportRoot.name = 'BakeRoot';
  const targetsGroup = new THREE.Group();
  targetsGroup.name = 'BakeTargets';
  const occludersGroup = new THREE.Group();
  occludersGroup.name = 'Occluders';
  exportRoot.add(targetsGroup, occludersGroup);

  // 为漫反射反弹提供真实物理反照率颜色（让木地板、地砖、壁纸产生真实暖色 Color Bleeding）
  const albedoPalette = {
    woodFloor: 0x9b724d,
    tileFloor: 0xd6cfc2,
    bathTile: 0xd9d4cb,
    ceiling: 0xf4f1ea,
    ceilingAlu: 0xefede8,
    wallPaint: 0xede8df,
    wallHall: 0xf0eae0,
    wallPlaster: 0xebe1d2,
    wallLinenWarm: 0xe8d7c0,
    wallMaster: 0xe0d5c8,
    wallStudy: 0xc5d2d9,
    wallKid: 0xd7e1d2,
    wallGuest: 0xe4dbce,
    wallKitchen: 0xe6e1d7,
  };
  const bakeMatCache = new Map();
  const getBakeMat = (rawName) => {
    const baseName = rawName.replace(/__ao$/, '');
    let m = bakeMatCache.get(baseName);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        name: 'Bake_' + baseName,
        color: albedoPalette[baseName] ?? 0xe8e3da,
        roughness: 0.92,
        metalness: 0.0,
      });
      bakeMatCache.set(baseName, m);
    }
    return m;
  };
  const occMat = new THREE.MeshStandardMaterial({ name: 'Occ_Solid', color: 0x9e958a, roughness: 0.9, metalness: 0.0 });
  const furnMat = new THREE.MeshStandardMaterial({ name: 'Occ_Furniture', color: 0x8e7c6a, roughness: 0.9, metalness: 0.0 });

  // 辅助：克隆几何只保留 position/normal/uv/uv1，避免自定义属性干扰导出
  const cleanGeo = (src, keepUv1) => {
    const g = new THREE.BufferGeometry();
    const pos = src.attributes.position;
    if (!pos) return null;
    const copyAttr = (attr) => {
      const arr = new Float32Array(attr.count * attr.itemSize);
      for (let i = 0; i < attr.count; i++) {
        const b = i * attr.itemSize;
        arr[b] = attr.getX(i);
        if (attr.itemSize > 1) arr[b + 1] = attr.getY(i);
        if (attr.itemSize > 2) arr[b + 2] = attr.getZ(i);
      }
      return new THREE.BufferAttribute(arr, attr.itemSize);
    };
    g.setAttribute('position', copyAttr(pos));
    if (src.attributes.normal) g.setAttribute('normal', copyAttr(src.attributes.normal));
    if (src.attributes.uv) g.setAttribute('uv', copyAttr(src.attributes.uv));
    if (keepUv1 && src.attributes.uv1) g.setAttribute('uv1', copyAttr(src.attributes.uv1));
    if (src.index) g.setIndex(src.index.clone());
    return g;
  };

  let targetCount = 0;
  let occCount = 0;
  let sampleUv1 = null;

  // 1. 遍历房屋：带 uv1 且材质名以 __ao 结尾的进 BakeTargets；其余不透明建筑实体（外墙/屋顶/楼板/窗框）进 Occluders
  app.sceneLayers.house.updateMatrixWorld(true);
  app.sceneLayers.house.traverse((obj) => {
    if (!obj.isMesh || !obj.visible || obj.userData.noPick) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const m0 = mats[0];
    if (!m0) return;
    // 跳过玻璃与透明透光片，让真实室外天光毫无阻碍穿过窗洞照进室内
    if (m0.name === 'glass' || (m0.transparent && m0.opacity < 0.6)) return;

    const isIndoorTarget = !!obj.geometry.attributes.uv1 && m0.name.endsWith('__ao');
    const g = cleanGeo(obj.geometry, isIndoorTarget);
    if (!g) return;
    g.applyMatrix4(obj.matrixWorld);
    if (isIndoorTarget) {
      if (!sampleUv1 && g.attributes.uv1 && g.attributes.uv1.count > 0) {
        sampleUv1 = [
          +g.attributes.position.getX(0).toFixed(4),
          +g.attributes.position.getY(0).toFixed(4),
          +g.attributes.position.getZ(0).toFixed(4),
          +g.attributes.uv1.getX(0).toFixed(6),
          +g.attributes.uv1.getY(0).toFixed(6),
        ];
      }
      const mesh = new THREE.Mesh(g, getBakeMat(m0.name));
      mesh.name = `target_${targetCount++}_${m0.name}`;
      targetsGroup.add(mesh);
    } else {
      const mesh = new THREE.Mesh(g, occMat);
      mesh.name = `occ_house_${occCount++}`;
      occludersGroup.add(mesh);
    }
  });

  // 2. 遍历室内家具作为真实 GI 遮挡体（跳过透明玻璃、极薄地毯和门窗帘）
  app.sceneLayers.furniture.updateMatrixWorld(true);
  app.sceneLayers.furniture.traverse((obj) => {
    if (!obj.isMesh || !obj.visible || obj.userData.noPick) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const m0 = mats[0];
    if (m0 && (m0.name === 'glass' || m0.name.startsWith('glass__') || m0.name === 'rug' || m0.name.startsWith('rug__') || (m0.transparent && m0.opacity < 0.6))) return;
    const g = cleanGeo(obj.geometry, false);
    if (!g) return;
    g.applyMatrix4(obj.matrixWorld);
    g.computeBoundingBox();
    // 极薄装饰画或贴片跳过，避免干扰贴墙 GI
    const sz = g.boundingBox.getSize(new THREE.Vector3());
    if (Math.min(sz.x, sz.y, sz.z) < 0.025 && Math.max(sz.x, sz.y, sz.z) < 0.5) return;
    const mesh = new THREE.Mesh(g, furnMat);
    mesh.name = `occ_furn_${occCount++}`;
    occludersGroup.add(mesh);
  });

  // 3. 收集全部室内照明灯具精确位置（供 Blender 夜间间接光烘焙）
  const lights = [];
  for (const d of app.devices.registry.byType('light')) {
    const l = app.devices.registry.getLighting(d.id);
    const pos = l?.getSourcePosition?.();
    if (!pos) continue;
    lights.push({
      id: d.id,
      room: d.room,
      floor: d.floor ?? 0,
      pos: [pos.x, pos.y, pos.z],
      cove: d.id === 'light-living' || d.id === 'light-master' || d.id === 'light-family',
    });
  }

  const { WALLS, FLOORS, WALL_T } = await import('/src/scene/layout.ts');
  const windows = [];
  const portalOffset = WALL_T * 0.5 + 0.04;
  for (const wd of WALLS) {
    if (!wd.exterior) continue;
    const alongX = wd.z1 === wd.z2;
    const fy = FLOORS[wd.floor].y;
    const c = alongX ? wd.z1 : wd.x1;
    for (const op of wd.openings) {
      if (op.kind !== 'window' && op.kind !== 'slide') continue;
      const mid = (op.a + op.b) * 0.5;
      const width = op.b - op.a;
      const height = op.top - op.bottom;
      const cy = fy + (op.bottom + op.top) * 0.5;
      let pos;
      let inward;
      if (wd.exterior === '-z') {
        pos = [mid, cy, c - portalOffset];
        inward = [0, 0, 1];
      } else if (wd.exterior === '+z') {
        pos = [mid, cy, c + portalOffset];
        inward = [0, 0, -1];
      } else if (wd.exterior === '-x') {
        pos = [c - portalOffset, cy, mid];
        inward = [1, 0, 0];
      } else {
        pos = [c + portalOffset, cy, mid];
        inward = [-1, 0, 0];
      }
      windows.push({ id: op.id, floor: wd.floor, width, height, pos, inward });
    }
  }

  const exporter = new GLTFExporter();
  const glbBuffer = await exporter.parseAsync(exportRoot, { binary: true });
  const bytes = new Uint8Array(glbBuffer);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return {
    glbBase64: btoa(bin),
    lights,
    windows,
    stats: { targetCount, occCount, sampleUv1 },
  };
});

fs.writeFileSync(path.join(outDir, 'bake_scene.glb'), Buffer.from(payload.glbBase64, 'base64'));
fs.writeFileSync(path.join(outDir, 'bake_lights.json'), JSON.stringify(payload.lights, null, 2));
fs.writeFileSync(path.join(outDir, 'bake_windows.json'), JSON.stringify(payload.windows, null, 2));
console.log('EXPORTED BAKE SOURCE:', outDir, payload.stats, 'lights:', payload.lights.length, 'windows:', payload.windows.length);
await browser.close();
