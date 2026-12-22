// 落地家具底部软接触影：使用单张 128×128 程序软渐变贴图 + 单个 InstancedMesh（仅 1 次 Draw Call）
// 为主要落地家具（沙发、茶几、桌椅、床、柜体等）在地面/地毯表面贴一层柔和接触暗影，与 N8AO 互补消除漂浮感。
// 挂在 house.details 下并禁掉射线命中（raycast 空操作），不影响 float_check、overlap_check、asset_check 与鼠标点选。
import * as THREE from 'three';
import type { SceneModuleHost } from '../modules/host.js';
import { FLOORS } from '../scene/layout.js';
import { sectionPlane } from '../scene/common.js';

const EXCLUDE_NAME_RE = /地毯|挂画|装饰画|风景画|油画|镜子|隔断|扶手|淋浴|窗帘|护栏|栏杆|抓杆|灯|茶具|汤锅|干衣机|燃气灶|油烟机|吊柜/;
const TIGHT_PAD_RE = /柜|书架|冰箱|洗衣机|浴缸|洗手台|马桶|坐便器/;

interface RugRegion {
  floor: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  topY: number;
}

/** 生成 128×128 圆角矩形高斯羽化软接触阴影贴图（边缘严格归零，无硬框） */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  // 居中柔和圆角矩形距离场：中心平缓压暗，四周平滑羽化至 0
  const halfCore = 0.38;
  const falloff = 0.62;
  for (let py = 0; py < size; py++) {
    const v = ((py + 0.5) / size) * 2 - 1;
    for (let px = 0; px < size; px++) {
      const u = ((px + 0.5) / size) * 2 - 1;
      const dx = Math.max(0, Math.abs(u) - halfCore);
      const dy = Math.max(0, Math.abs(v) - halfCore);
      const dist = Math.hypot(dx, dy) / falloff;
      const t = Math.min(1, Math.max(0, dist));
      // smoothstep 反相 + 柔化曲线，确保边缘干净归零
      const s = 1 - t * t * (3 - 2 * t);
      const alpha = Math.pow(s, 1.85);
      const idx = (py * size + px) * 4;
      data[idx] = 10;
      data[idx + 1] = 13;
      data[idx + 2] = 18;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 计算物体在自身局部坐标系下的包围盒（保持家具自身朝向，避免旋转后 AABB 变形） */
function computeLocalBounds(root: THREE.Object3D): THREE.Box3 | null {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const rel = new THREE.Matrix4();
  const box = new THREE.Box3();
  const corner = new THREE.Vector3();
  let hasMesh = false;

  root.traverseVisible((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    mesh.geometry.computeBoundingBox();
    const bb = mesh.geometry.boundingBox;
    if (!bb || bb.isEmpty()) return;
    rel.multiplyMatrices(invRoot, mesh.matrixWorld);
    for (const x of [bb.min.x, bb.max.x]) {
      for (const y of [bb.min.y, bb.max.y]) {
        for (const z of [bb.min.z, bb.max.z]) {
          corner.set(x, y, z).applyMatrix4(rel);
          box.expandByPoint(corner);
          hasMesh = true;
        }
      }
    }
  });
  return hasMesh ? box : null;
}

/** 为全屋主要落地家具生成单 Draw Call 软接触阴影层，挂入 parent（如 house.details） */
export function buildFurnitureContactShadows(host: SceneModuleHost, parent: THREE.Object3D): THREE.InstancedMesh | null {
  const modules = host.modules().filter((m) => m.kind === 'furniture' || m.kind === 'imported-model');

  // 1. 先收集所有地毯的水平覆盖范围与顶面高度，防止踩在地毯上的沙发/茶几阴影被地毯遮住
  const rugs: RugRegion[] = [];
  for (const m of modules) {
    const worldBox = new THREE.Box3().setFromObject(m.root);
    if (worldBox.isEmpty()) continue;
    const size = worldBox.getSize(new THREE.Vector3());
    const name = m.info.name ?? '';
    const isRug = name.includes('地毯') || m.id.includes('rug') || (size.y < 0.05 && size.x * size.z > 1.2);
    if (!isRug) continue;
    const floor = worldBox.min.y > FLOORS[1].y - 0.3 ? 1 : 0;
    rugs.push({
      floor,
      x0: worldBox.min.x,
      x1: worldBox.max.x,
      z0: worldBox.min.z,
      z1: worldBox.max.z,
      topY: worldBox.max.y,
    });
  }

  // 2. 为每件符合条件的落地家具计算接触影变换矩阵
  const matrices: THREE.Matrix4[] = [];
  const centerLocal = new THREE.Vector3();
  const centerWorld = new THREE.Vector3();
  const sizeLocal = new THREE.Vector3();
  const worldPos = new THREE.Vector3();
  const worldQuat = new THREE.Quaternion();
  const worldScale = new THREE.Vector3();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const flatQuat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();

  for (const m of modules) {
    const name = m.info.name ?? '';
    if (EXCLUDE_NAME_RE.test(name)) continue;

    const localBox = computeLocalBounds(m.root);
    if (!localBox) continue;

    m.root.matrixWorld.decompose(worldPos, worldQuat, worldScale);
    localBox.getSize(sizeLocal);
    const sx = sizeLocal.x * Math.abs(worldScale.x);
    const sy = sizeLocal.y * Math.abs(worldScale.y);
    const sz = sizeLocal.z * Math.abs(worldScale.z);

    // 仅针对落地大中型家具（过滤地毯、小摆件、壁挂/台面件）
    if (sy < 0.25 || sx < 0.30 || sz < 0.30 || sx > 3.2 || sz > 3.2) continue;

    const worldMinY = worldPos.y + localBox.min.y * Math.abs(worldScale.y);
    const floor = worldMinY > FLOORS[1].y - 0.35 ? 1 : 0;
    const floorY = FLOORS[floor].y;
    if (worldMinY < floorY - 0.05 || worldMinY > floorY + 0.08) continue;

    localBox.getCenter(centerLocal);
    centerWorld.copy(centerLocal).applyMatrix4(m.root.matrixWorld);

    // 判断是否位于地毯上方
    let shadowY = floorY + 0.0155;
    for (const r of rugs) {
      if (r.floor === floor && centerWorld.x >= r.x0 && centerWorld.x <= r.x1 && centerWorld.z >= r.z0 && centerWorld.z <= r.z1) {
        shadowY = Math.max(shadowY, r.topY + 0.003);
      }
    }

    // 紧贴墙柜体收缩外扩避免穿墙，独立桌椅/沙发/床适度羽化外扩增强接地感
    const pad = TIGHT_PAD_RE.test(name) ? 1.06 : 1.18;
    euler.setFromQuaternion(worldQuat, 'YXZ');
    flatQuat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), euler.y);
    scaleVec.set(sx * pad, 1, sz * pad);

    const mat4 = new THREE.Matrix4().compose(
      new THREE.Vector3(centerWorld.x, shadowY, centerWorld.z),
      flatQuat,
      scaleVec,
    );
    matrices.push(mat4);
  }

  if (!matrices.length) return null;

  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const tex = createContactShadowTexture();
  const material = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    clippingPlanes: [sectionPlane],
  });

  const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
  mesh.name = 'furniture-contact-shadows';
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  mesh.userData.noPick = true;
  mesh.userData.treatAsOpaque = true;
  mesh.userData.dynamic = true;
  // 禁用射线命中，避免任何拾取、悬空检测或日照遮挡射线被阴影贴片截断
  mesh.raycast = () => {};

  parent.add(mesh);
  return mesh;
}
