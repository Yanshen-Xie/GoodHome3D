// 房屋主体（两层）：地面与楼板、墙体（自动开门窗洞、踢脚线、勒脚、窗套）、门窗、楼梯、电梯井、阳台、坡屋顶、檐沟与落水管。
import * as THREE from 'three';
import { ROOMS, WALLS, WALL_T, EXT, FLOORS, FLOOR_H, SLAB_T, EAVE_Y, ROOF_PITCH, STAIR, ELEVATOR, LANDMARKS, roomAt, requireRoom, openingById, type WallDef, type WallOpening, type WallSide } from './layout.js';
import { mat, matAo, box, cylinder, setInfo, tileOf } from './common.js';
import { bakeMeshIndoorAo, subdivideToMaxEdge } from './indoorAo.js';
import { LightmapAtlasBuilder } from './lightmapUv.js';
import { HouseOpenings, type HouseOpening } from './openings.js';
import type { NavWorld } from '../systems/nav.js';

/**
 * 按世界坐标设置 UV（平面投影）：法线朝 ±y 的面用 (x,z)，朝 ±x 的用 (z,y)，其余用 (x,y)。
 * 同一面墙被门窗切成几块后，纹理在各块之间仍然连续；任意几何体都适用。
 * tileOf(i) 返回第 i 个材质组的贴图尺寸。
 */
function projectUV(mesh: THREE.Mesh, tileOfGroup: (groupIndex: number) => number) {
  mesh.updateMatrixWorld(true);
  const geo = mesh.geometry;
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const groupOf = new Int32Array(pos.count);
  if (geo.groups.length) for (const g of geo.groups) {
    const idx = geo.index;
    for (let k = g.start; k < g.start + g.count; k++) groupOf[idx ? idx.getX(k) : k] = g.materialIndex ?? 0;
  }
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    const t = tileOfGroup(groupOf[i]);
    if (Math.abs(n.y) > 0.6) uv.setXY(i, v.x / t, v.z / t);
    else if (Math.abs(n.x) > Math.abs(n.z)) uv.setXY(i, v.z / t, v.y / t);
    else uv.setXY(i, v.x / t, v.y / t);
  }
  uv.needsUpdate = true;
}

// 墙面某一侧朝向哪里，决定这一侧用什么材质（厨卫贴砖、各卧室与书房用专属壁纸/壁布、公共厅堂用暖奶咖艺术漆）
function sideMaterial(px: number, pz: number, floor: number): string {
  const r = roomAt(px, pz, floor);
  if (!r || r.outdoor) return floor === 0 ? 'wallExterior' : 'wallRender';
  if (r.id === 'kitchen' || r.id.startsWith('bath')) return 'wallKitchen';
  if (r.id === 'elder') return 'wallLinenWarm';
  if (r.id === 'master') return 'wallMaster';
  if (r.id === 'study') return 'wallStudy';
  if (r.id === 'kid') return 'wallKid';
  if (r.id === 'guest1' || r.id === 'guest') return 'wallGuest';
  if (r.id === 'living' || r.id === 'dining' || r.id === 'family') return 'wallPlaster';
  if (r.id === 'utility') return 'wallPaint';
  return 'wallHall';
}

/** 生成柔和的夜间室内透窗渐变纹理（顶部暖亮吊灯衰减 + 窗边窗帘柔暗层次，替代纯色方块） */
function createWindowGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const rad = g.createRadialGradient(64, 42, 6, 64, 58, 86);
  rad.addColorStop(0, 'rgba(255,252,242,1.0)');
  rad.addColorStop(0.45, 'rgba(255,236,204,0.92)');
  rad.addColorStop(0.82, 'rgba(232,190,138,0.78)');
  rad.addColorStop(1, 'rgba(196,148,96,0.62)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 128, 128);
  // 左右窗帘边缘柔暗遮挡，让外看暖窗更有真实房间纵深
  const sideL = g.createLinearGradient(0, 0, 22, 0);
  sideL.addColorStop(0, 'rgba(85,54,30,0.42)');
  sideL.addColorStop(1, 'rgba(85,54,30,0.0)');
  g.fillStyle = sideL;
  g.fillRect(0, 0, 22, 128);
  const sideR = g.createLinearGradient(128, 0, 106, 0);
  sideR.addColorStop(0, 'rgba(85,54,30,0.42)');
  sideR.addColorStop(1, 'rgba(85,54,30,0.0)');
  g.fillStyle = sideR;
  g.fillRect(106, 0, 22, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const COVE_CEILING_ROOMS = new Set(['living', 'master', 'family']);
const ALU_CEILING_ROOMS = new Set(['kitchen', 'bath1', 'bath2']);

export function buildHouse(nav?: NavWorld) {
  const root = new THREE.Group();
  root.name = 'house';
  const walls = new THREE.Group(); walls.name = 'walls';
  const floors = new THREE.Group(); floors.name = 'floors';
  const openingsGroup = new THREE.Group(); openingsGroup.name = 'openings';
  const details = new THREE.Group(); details.name = 'details';
  const indoorDetails = new THREE.Group(); indoorDetails.name = 'indoorDetails';
  root.add(walls, floors, openingsGroup, details, indoorDetails);
  const windows: Record<string, HouseOpening> = {}, doors: Record<string, HouseOpening> = {};
  const windowGlowTex = createWindowGlowTexture();
  const lmAtlas = new LightmapAtlasBuilder();

  // ---------------- 地面（每个房间一块，二层楼梯厅开洞；室内房间附加细分与顶点色静态 AO） ----------------
  for (const r of ROOMS) {
    const y0 = FLOORS[r.floor].y;
    const isIndoor = !r.outdoor;
    const m = isIndoor ? matAo(r.fl) : mat(r.fl);
    // 形状用 -z 映射，再绕 X 轴旋转 -90°，使法线严格朝上 (+y)，避免逐房间克隆材质和双面渲染
    const shape = new THREE.Shape([new THREE.Vector2(r.x0, -r.z0), new THREE.Vector2(r.x1, -r.z0), new THREE.Vector2(r.x1, -r.z1), new THREE.Vector2(r.x0, -r.z1)]);
    if (r.id === 'stair2') {
      // 楼梯洞口和电梯井不铺地面
      const h = STAIR.hole, e = ELEVATOR;
      shape.holes.push(new THREE.Path([new THREE.Vector2(h.x0, -h.z0), new THREE.Vector2(h.x0, -h.z1), new THREE.Vector2(h.x1, -h.z1), new THREE.Vector2(h.x1, -h.z0)]));
      shape.holes.push(new THREE.Path([new THREE.Vector2(e.x0, -e.z0), new THREE.Vector2(e.x0, -e.z1), new THREE.Vector2(e.x1, -e.z1), new THREE.Vector2(e.x1, -e.z0)]));
    }
    if (r.id === 'stair1') {
      const e = ELEVATOR;
      shape.holes.push(new THREE.Path([new THREE.Vector2(e.x0, -e.z0), new THREE.Vector2(e.x0, -e.z1), new THREE.Vector2(e.x1, -e.z1), new THREE.Vector2(e.x1, -e.z0)]));
    }
    const rawGeo = new THREE.ShapeGeometry(shape);
    rawGeo.rotateX(-Math.PI / 2); // 形状 (x, -z, 0) → 世界 (x, 0, z)，法线 (0, 0, 1) → (0, 1, 0)
    const geo = isIndoor ? subdivideToMaxEdge(rawGeo, 0.72, 4) : rawGeo;
    if (geo !== rawGeo) rawGeo.dispose();
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.y = y0 + 0.012;
    const uv = geo.attributes.uv, pos = geo.attributes.position, t = tileOf(m);
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / t, -pos.getZ(i) / t);
    uv.needsUpdate = true;
    if (isIndoor) {
      bakeMeshIndoorAo(mesh, r.floor, r);
      lmAtlas.add({ floor: r.floor, mesh, axis: 'xz', minA: r.x0, maxA: r.x1, minB: r.z0, maxB: r.z1 });
    }
    mesh.receiveShadow = true;
    mesh.userData.room = r.id;
    setInfo(mesh, { name: r.name + '地面', category: '地面', room: r.id, func: r.fl === 'bathTile' ? '防滑地砖，与相邻房间无高差，便于轮椅通行' : '同层地面无门槛、无高差，便于轮椅和助行器通行', maintain: '地面平整，无破损' });
    floors.add(mesh);

    // 室内吊顶底面（厨卫采用极细暗缝哑光大板铝扣板集成吊顶，其余房间采用哑光乳胶漆微肌理，带阴角静态 AO 与 Lightmap UV2）
    if (isIndoor) {
      const ceilShape = new THREE.Shape([new THREE.Vector2(r.x0, r.z0), new THREE.Vector2(r.x1, r.z0), new THREE.Vector2(r.x1, r.z1), new THREE.Vector2(r.x0, r.z1)]);
      if (r.id === 'stair1') {
        // 一层楼梯厅吊顶开楼梯井与电梯井洞口
        const h = STAIR.hole, e = ELEVATOR;
        ceilShape.holes.push(new THREE.Path([new THREE.Vector2(h.x0, h.z0), new THREE.Vector2(h.x0, h.z1), new THREE.Vector2(h.x1, h.z1), new THREE.Vector2(h.x1, h.z0)]));
        ceilShape.holes.push(new THREE.Path([new THREE.Vector2(e.x0, e.z0), new THREE.Vector2(e.x0, e.z1), new THREE.Vector2(e.x1, e.z1), new THREE.Vector2(e.x1, e.z0)]));
      }
      const rawCeil = new THREE.ShapeGeometry(ceilShape);
      rawCeil.rotateX(Math.PI / 2); // 形状 (x, z, 0) → 世界 (x, 0, z)，法线 (0, 0, 1) → (0, -1, 0)
      const ceilGeo = subdivideToMaxEdge(rawCeil, 0.78, 4);
      rawCeil.dispose();
      const ceilMat = matAo(ALU_CEILING_ROOMS.has(r.id) ? 'ceilingAlu' : 'ceiling');
      const ceilMesh = new THREE.Mesh(ceilGeo, ceilMat);
      ceilMesh.position.y = y0 + FLOOR_H - SLAB_T - 0.006;
      const cpos = ceilGeo.attributes.position, cuv = ceilGeo.attributes.uv, ct = tileOf(ceilMat);
      for (let i = 0; i < cpos.count; i++) cuv.setXY(i, cpos.getX(i) / ct, cpos.getZ(i) / ct);
      cuv.needsUpdate = true;
      bakeMeshIndoorAo(ceilMesh, r.floor, r);
      lmAtlas.add({ floor: r.floor, mesh: ceilMesh, axis: 'xz', minA: r.x0, maxA: r.x1, minB: r.z0, maxB: r.z1 });
      ceilMesh.receiveShadow = true;
      floors.add(ceilMesh);
    }
  }
  // 一层地基（勒脚以下）
  floors.add(box(EXT.x1 - EXT.x0 + 0.4, 0.3, EXT.z1 - EXT.z0 + 0.4, 'plinth', 0, -0.29, 0, { cast: false }));

  // ---------------- 楼板：二层楼板（开楼梯洞、电梯井洞）、二层顶板 ----------------
  const slabShape = (withHoles: boolean) => {
    // 外沿缩进外墙中心线外侧 4cm（埋入 20cm 外墙内，避免混凝土侧面与外墙外立面在 ±0.10m 处共面闪烁）
    const s = new THREE.Shape([new THREE.Vector2(EXT.x0 - 0.04, EXT.z0 - 0.04), new THREE.Vector2(EXT.x1 + 0.04, EXT.z0 - 0.04), new THREE.Vector2(EXT.x1 + 0.04, EXT.z1 + 0.04), new THREE.Vector2(EXT.x0 - 0.04, EXT.z1 + 0.04)]);
    if (withHoles) {
      const h = STAIR.hole, e = ELEVATOR;
      // 贴墙一侧的洞口边同样微埋入墙体 4cm，避免井道内壁与相邻墙面共面闪烁
      s.holes.push(new THREE.Path([new THREE.Vector2(h.x0 - 0.04, h.z0 - 0.04), new THREE.Vector2(h.x0 - 0.04, h.z1), new THREE.Vector2(h.x1, h.z1), new THREE.Vector2(h.x1, h.z0 - 0.04)]));
      s.holes.push(new THREE.Path([new THREE.Vector2(e.x0, e.z0 - 0.04), new THREE.Vector2(e.x0, e.z1), new THREE.Vector2(e.x1 + 0.04, e.z1), new THREE.Vector2(e.x1 + 0.04, e.z0 - 0.04)]));
    }
    return s;
  };
  const makeSlab = (y: number, withHoles: boolean, name: string) => {
    // 楼板厚减 14mm（顶面退至 y+SLAB_T-0.010、底面退至 y+0.004），与上下层墙顶/吊顶/室内地面/楼梯踏步彻底脱离零共面
    const slabH = SLAB_T - 0.014;
    const geo = new THREE.ExtrudeGeometry(slabShape(withHoles), { depth: slabH, bevelEnabled: false });
    geo.rotateX(Math.PI / 2); // 挤出方向 +z → 世界 -y；形状 y → 世界 z
    const m = new THREE.Mesh(geo, [mat('ceiling'), mat('concrete')]);
    m.position.y = y + SLAB_T - 0.010; // 顶面在 y + SLAB_T - 0.010，底面在 y + 0.004
    projectUV(m, () => 1);
    m.castShadow = m.receiveShadow = true;
    setInfo(m, { name, category: '主体结构', func: '现浇钢筋混凝土楼板，厚 200mm，楼板下方为吊顶', maintain: '结构检测：良好' });
    return m;
  };
  floors.add(makeSlab(FLOOR_H - SLAB_T, true, '二层楼板'));
  const topSlab = makeSlab(EAVE_Y - SLAB_T, false, '二层顶板（屋面层）');
  floors.add(topSlab);

  // ---------------- 墙体 ----------------
  // 墙体按"楼层 + 内/外墙"分成 4 组，每组一条信息（点击任何一块墙都显示所在组的信息）
  const wallGroups: Record<string, THREE.Group> = {};
  const wallGroup = (floor: number, ext: boolean) => {
    const k = floor + (ext ? 'e' : 'i');
    if (!wallGroups[k]) {
      const g = new THREE.Group();
      setInfo(g, {
        name: (floor ? '二层' : '一层') + (ext ? (floor ? '外墙（保温涂料）' : '外墙（石材幕墙 + 保温）') : '内墙（隔声墙体）'),
        category: '主体结构', func: ext ? '承重与围护结构，内含 80mm 岩棉保温层，提升隔热性能' : '轻质隔声墙，隔声量 ≥ 45dB',
        maintain: '结构检测：良好（2026-06）', data: { 墙厚: '200 mm', 耐火极限: '≥ 2.0 h' },
      });
      walls.add(g);
      wallGroups[k] = g;
    }
    return wallGroups[k];
  };
  // 判定某条墙的端点是否与同层垂直墙正交相接：所有 alongX 墙体统一包住自由 L 角，所有 alongZ 墙体及丁字相交墙端退让半墙厚并剔除埋入端面，彻底根除墙角共面闪烁与分层剖切双面内片
  const perpTouchAt = (wd: WallDef, endCoord: number): 'none' | 'ext' | 'pass' | 'corner' => {
    const alongX = wd.z1 === wd.z2;
    const c = alongX ? wd.z1 : wd.x1;
    let res: 'none' | 'ext' | 'pass' | 'corner' = 'none';
    for (const o of WALLS) {
      if (o === wd || o.floor !== wd.floor) continue;
      const oAlongX = o.z1 === o.z2;
      if (oAlongX === alongX) continue;
      const oc = oAlongX ? o.z1 : o.x1;
      if (Math.abs(oc - endCoord) > 0.02) continue;
      const oa0 = oAlongX ? Math.min(o.x1, o.x2) : Math.min(o.z1, o.z2);
      const oa1 = oAlongX ? Math.max(o.x1, o.x2) : Math.max(o.z1, o.z2);
      if (c < oa0 - 0.02 || c > oa1 + 0.02) continue;
      if (o.exterior) return 'ext';
      if (c > oa0 + 0.05 && c < oa1 - 0.05) res = 'pass';
      else if (res === 'none') res = 'corner';
    }
    return res;
  };
  WALLS.forEach((wd) => {
    const alongX = wd.z1 === wd.z2;
    const isExt = !!wd.exterior;
    const fy = FLOORS[wd.floor].y;
    let a0 = alongX ? Math.min(wd.x1, wd.x2) : Math.min(wd.z1, wd.z2);
    let a1 = alongX ? Math.max(wd.x1, wd.x2) : Math.max(wd.z1, wd.z2);
    let wallSkipStart = false;
    let wallSkipEnd = false;
    if (isExt && alongX) {
      a0 -= WALL_T / 2; a1 += WALL_T / 2;
    } else if (isExt && !alongX) {
      a0 += WALL_T / 2; a1 -= WALL_T / 2;
      wallSkipStart = true; wallSkipEnd = true;
    } else if (alongX) {
      const t0 = perpTouchAt(wd, a0);
      const t1 = perpTouchAt(wd, a1);
      if (t0 === 'ext' || t0 === 'pass') { a0 += WALL_T / 2; wallSkipStart = true; }
      else if (t0 === 'corner') { a0 -= WALL_T / 2; }
      if (t1 === 'ext' || t1 === 'pass') { a1 -= WALL_T / 2; wallSkipEnd = true; }
      else if (t1 === 'corner') { a1 += WALL_T / 2; }
    } else {
      if (perpTouchAt(wd, a0) !== 'none') { a0 += WALL_T / 2; wallSkipStart = true; }
      if (perpTouchAt(wd, a1) !== 'none') { a1 -= WALL_T / 2; wallSkipEnd = true; }
    }
    const H = FLOOR_H - 0.002; // 统一墙高 3.198m，高于楼板顶（3.190m）且低于上层地面（3.212m），无阶梯共面
    const c = alongX ? wd.z1 : wd.x1;

    // 按本层房间分界线自动切分连续墙段，保证每个房间的壁纸/墙砖严格停在房间转角内侧、绝不串色到隔壁房间
    const splitCoords = [...new Set(
      ROOMS.filter((r) => r.floor === wd.floor).flatMap((r) => (alongX ? [r.x0, r.x1] : [r.z0, r.z1])),
    )].sort((p, q) => p - q);

    const addOne = (s0: number, s1: number, y0: number, y1: number, skipStart: boolean, skipEnd: boolean, baked: boolean) => {
      if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return;
      const [x0, x1, z0, z1] = alongX ? [s0, s1, c - WALL_T / 2, c + WALL_T / 2] : [c - WALL_T / 2, c + WALL_T / 2, s0, s1];
      const skipFaces: number[] = [];
      if (alongX) {
        if (skipStart) skipFaces.push(1); // -X 埋入端面
        if (skipEnd) skipFaces.push(0);   // +X 埋入端面
      } else {
        if (skipStart) skipFaces.push(5); // -Z 埋入端面
        if (skipEnd) skipFaces.push(4);   // +Z 埋入端面
      }
      const piece = wallPiece(x0, x1, fy + y0, fy + y1, z0, z1, wd.floor, baked ? lmAtlas : undefined, skipFaces);
      piece.userData.wall = wd.id;
      wallGroup(wd.floor, isExt).add(piece);
      if (y0 < 0.5) {
        nav?.blockRect(wd.floor, x0, x1, z0, z1);
        addSkirting(indoorDetails, x0, x1, z0, z1, fy, wd.floor, alongX);
        if (isExt && wd.floor === 0) addPlinth(details, x0, x1, z0, z1, wd.exterior);
      }
      if (y1 >= FLOOR_H - SLAB_T - 0.1) {
        addCrownMolding(indoorDetails, x0, x1, z0, z1, fy, wd.floor, alongX);
      }
      return piece;
    };

    const add = (rawS0: number, rawS1: number, y0: number, y1: number, omitStart: boolean, omitEnd: boolean, baked = true) => {
      const s0 = Math.max(a0, rawS0);
      const s1 = Math.min(a1, rawS1);
      const pieces: THREE.Mesh[] = [];
      if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return pieces;
      const cuts = splitCoords.filter((v) => v > s0 + 0.02 && v < s1 - 0.02);
      let prev = s0;
      for (let ci = 0; ci < cuts.length; ci++) {
        const v = cuts[ci];
        const piece = addOne(prev, v, y0, y1, ci === 0 ? omitStart : true, true, baked);
        if (piece) pieces.push(piece);
        prev = v;
      }
      const piece = addOne(prev, s1, y0, y1, cuts.length > 0 ? true : omitStart, omitEnd, baked);
      if (piece) pieces.push(piece);
      return pieces;
    };

    const ops = [...wd.openings, ...(wd.sealedSpans ?? [])].sort((p, q) => p.a - q.a);
    let cur = a0;
    for (let oi = 0; oi < ops.length; oi++) {
      const op = ops[oi];
      add(cur, op.a, 0, H, oi === 0 ? wallSkipStart : false, false);
      // 窗台下裙墙与洞口过梁两端均埋入左右墙垛，剔除两端面彻底杜绝分层剖切双面闪烁
      add(op.a, op.b, 0, op.bottom, true, true);
      const lintels = add(op.a, op.b, op.top, H, true, true);
      cur = op.b;
      if (!('kind' in op)) {
        // 封墙采用原过梁 UV 岛下缘延伸，避免现有整层 Cycles 图集重新装箱导致错位。
        const fills = add(op.a, op.b, op.bottom, op.top, true, true, false);
        fills.forEach((fill, index) => lmAtlas.extendPatch(lintels[index], fill));
        continue;
      }
      const o = buildOpening(wd, op, alongX, c, fy, windowGlowTex);
      openingsGroup.add(o.group);
      if (op.kind === 'slide') {
        // 推拉门左半固定玻璃扇始终阻挡导航与穿行，仅留出右侧滑动扇开启口
        const mid = (op.a + op.b) / 2;
        const [fx0, fx1, fz0, fz1] = alongX
          ? [op.a, mid + 0.06, c - WALL_T / 2, c + WALL_T / 2]
          : [c - WALL_T / 2, c + WALL_T / 2, op.a, mid + 0.06];
        nav?.blockRect(wd.floor, fx0, fx1, fz0, fz1);
      }
      if (op.kind === 'window' || op.kind === 'slide') windows[op.id] = o as HouseOpening;
      if (op.kind === 'door' || op.kind === 'slide') doors[op.id] = o as HouseOpening;
    }
    add(cur, a1, 0, H, ops.length === 0 ? wallSkipStart : false, wallSkipEnd);
  });

  // 一、二层之间的双阶梯建筑腰线（暖莱姆石肌理 + 上下深炭金属披水/滴水收边，东西段严格止于南北段内侧，杜绝四角共面闪烁）
  const band = (w: number, d: number, x: number, z: number, h = 0.22, y = FLOOR_H - 0.13, m = 'extTrim') =>
    details.add(box(w, h, d, m, x, y, z, { cast: true }));
  band(EXT.x1 - EXT.x0 + 0.44, 0.125, 0, EXT.z0 - 0.1625);
  band(EXT.x1 - EXT.x0 + 0.44, 0.125, 0, EXT.z1 + 0.1625);
  band(0.125, EXT.z1 - EXT.z0 + 0.20, EXT.x0 - 0.1625, 0);
  band(0.125, EXT.z1 - EXT.z0 + 0.20, EXT.x1 + 0.1625, 0);
  // 腰线底部深灰金属滴水收边与顶部微挑披水帽（与主体在 Y 向错开 1mm，四角互不重叠）
  band(EXT.x1 - EXT.x0 + 0.48, 0.145, 0, EXT.z0 - 0.1725, 0.036, FLOOR_H - 0.167, 'darkMetal');
  band(EXT.x1 - EXT.x0 + 0.48, 0.145, 0, EXT.z1 + 0.1725, 0.036, FLOOR_H - 0.167, 'darkMetal');
  band(0.145, EXT.z1 - EXT.z0 + 0.20, EXT.x0 - 0.1725, 0, 0.036, FLOOR_H - 0.167, 'darkMetal');
  band(0.145, EXT.z1 - EXT.z0 + 0.20, EXT.x1 + 0.1725, 0, 0.036, FLOOR_H - 0.167, 'darkMetal');
  band(EXT.x1 - EXT.x0 + 0.47, 0.140, 0, EXT.z0 - 0.170, 0.022, FLOOR_H + 0.091, 'darkMetal');
  band(EXT.x1 - EXT.x0 + 0.47, 0.140, 0, EXT.z1 + 0.170, 0.022, FLOOR_H + 0.091, 'darkMetal');
  band(0.140, EXT.z1 - EXT.z0 + 0.20, EXT.x0 - 0.170, 0, 0.022, FLOOR_H + 0.091, 'darkMetal');
  band(0.140, EXT.z1 - EXT.z0 + 0.20, EXT.x1 + 0.170, 0, 0.022, FLOOR_H + 0.091, 'darkMetal');
  // 四角石材包角 / 微凸壁柱收口（告别裸直角，严格落在勒脚顶、腰线与檐口之间，零共面重叠）
  buildCornerPilasters(details);

  // ---------------- 楼梯、电梯井、餐厅与玄关局部胡桃木格栅吊顶、阳台 ----------------
  const stairs = buildStairs(indoorDetails, nav);
  const elevator = buildElevatorShaft(indoorDetails, nav);
  buildCeilingWoodBaffles(indoorDetails);
  buildBalcony(details, nav);

  // ---------------- 屋顶 ----------------
  const roof = buildRoof();
  root.add(roof.group);

  // 北餐厅后门雨棚与立柱（南主入户门由二层南阳台门廊遮雨）
  const backDoor = openingById('door-back');
  const canopy = new THREE.Group();
  canopy.add(box(2.4, 0.14, 1.5, 'frame', backDoor.mid, 2.62, EXT.z0 - 0.85));
  canopy.add(box(2.35, 0.02, 1.45, 'glass', backDoor.mid, 2.77, EXT.z0 - 0.85, { cast: false }));
  for (const x of [backDoor.mid - 1.05, backDoor.mid + 1.05]) canopy.add(cylinder(0.06, 0.06, 2.62, 'frame', x, 0, EXT.z0 - 1.45, 12));
  setInfo(canopy, { name: '北门雨棚', category: '主体结构', func: '钢结构玻璃雨棚，后门进出遮雨；南主入户门由二层南阳台门廊遮雨' });
  root.add(canopy);

  // 二层外墙开口处（非洞口）都已生成；最后统计各层阻挡并完成室内 Lightmap UV2 确定性装箱
  blockOutsideSecondFloor(nav);
  const lmStats = lmAtlas.finalize();
  console.debug('[lightmapUv] 室内 UV2 装箱完成', lmStats);

  return { root, walls, floors, roof: roof.group, roofParts: roof, openingsGroup, details, indoorDetails, openings: new HouseOpenings(doors, windows), stairs, elevator, topSlab };
}

/** 从 BoxGeometry 中剔除埋入相邻墙体内部的端面组（0=+X,1=-X,4=+Z,5=-Z），避免分层剖切 DoubleSide 下出现内部双面闪烁 */
function stripBoxFaceGroups(geo: THREE.BoxGeometry, skipFaces: readonly number[]): void {
  if (!skipFaces.length || !geo.index) return;
  const skip = new Set(skipFaces);
  const srcIdx = geo.index.array;
  const newIndices: number[] = [];
  const newGroups: { start: number; count: number; materialIndex?: number }[] = [];
  for (let gi = 0; gi < geo.groups.length; gi++) {
    const g = geo.groups[gi];
    if (skip.has(gi)) {
      newGroups.push({ start: newIndices.length, count: 0, materialIndex: g.materialIndex });
      continue;
    }
    const start = newIndices.length;
    for (let k = g.start; k < g.start + g.count; k++) newIndices.push(srcIdx[k]);
    newGroups.push({ start, count: g.count, materialIndex: g.materialIndex });
  }
  geo.setIndex(newIndices);
  geo.clearGroups();
  for (const g of newGroups) geo.addGroup(g.start, g.count, g.materialIndex);
}

/** 创建一块实心墙体（轴对齐）：室内侧面自动细分、烘入静态顶点色 AO 并登记 Lightmap UV2，外墙外侧保持纯净共享材质 */
function wallPiece(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  floor: number,
  lmAtlas?: LightmapAtlasBuilder,
  skipFaces: readonly number[] = [],
) {
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  const names = [
    sideMaterial(x1 + 0.15, cz, floor), sideMaterial(x0 - 0.15, cz, floor),
    'wallPaint', 'wallPaint',
    sideMaterial(cx, z1 + 0.15, floor), sideMaterial(cx, z0 - 0.15, floor),
  ];
  const ext = names.find((n) => n === 'wallExterior' || n === 'wallRender');
  names[2] = names[3] = ext ?? 'wallPaint';
  const mats = names.map((n, idx) => (idx === 2 || idx === 3 || n === 'wallExterior' || n === 'wallRender' ? mat(n) : matAo(n)));
  const segX = w > 0.45 ? Math.max(3, Math.min(10, Math.ceil(w / 0.65))) : 1;
  const segY = h > 0.45 ? Math.max(3, Math.min(6, Math.ceil(h / 0.60))) : 1;
  const segZ = d > 0.45 ? Math.max(3, Math.min(10, Math.ceil(d / 0.65))) : 1;
  const geo = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
  if (skipFaces.length) stripBoxFaceGroups(geo, skipFaces);
  const mesh = new THREE.Mesh(geo, mats);
  mesh.position.set(cx, cy, cz);
  projectUV(mesh, (g) => tileOf(mats[g]));
  bakeMeshIndoorAo(mesh, floor);
  if (lmAtlas) {
    const skip = new Set(skipFaces);
    // 仅登记可见室内侧面（matAo 材质：idx 0/1 为 ±X 墙面，idx 4/5 为 ±Z 墙面）
    if (!skip.has(0) && mats[0].name.endsWith('__ao')) lmAtlas.add({ floor, mesh, groupIndex: 0, axis: 'zy', minA: z0, maxA: z1, minB: y0, maxB: y1 });
    if (!skip.has(1) && mats[1].name.endsWith('__ao')) lmAtlas.add({ floor, mesh, groupIndex: 1, axis: 'zy', minA: z0, maxA: z1, minB: y0, maxB: y1 });
    if (!skip.has(4) && mats[4].name.endsWith('__ao')) lmAtlas.add({ floor, mesh, groupIndex: 4, axis: 'xy', minA: x0, maxA: x1, minB: y0, maxB: y1 });
    if (!skip.has(5) && mats[5].name.endsWith('__ao')) lmAtlas.add({ floor, mesh, groupIndex: 5, axis: 'xy', minA: x0, maxA: x1, minB: y0, maxB: y1 });
  }
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * 检测墙段端点（endCoord）在指定房间侧（roomProbe）是否真正与一面垂直墙相交：
 * - 无垂直墙相交（共线分房切分点、门窗过梁接缝、敞开洞口侧）返回 0，踢脚线与顶角线无缝连续不断裂；
 * - 端面位于垂直墙内皮（|oc - endCoord| ≈ WALL_T/2）时返回 proj，仅避让对方线脚厚度；
 * - 端面恰好落在垂直墙中心线（|oc - endCoord| < 0.03）时返回 WALL_T/2 + proj，避让墙体半厚与线脚。
 */
function perpCornerInset(floor: number, alongX: boolean, endCoord: number, roomProbe: number, proj: number): number {
  for (const o of WALLS) {
    if (o.floor !== floor) continue;
    const oAlongX = o.z1 === o.z2;
    if (oAlongX === alongX) continue;
    const oc = oAlongX ? o.z1 : o.x1;
    const dist = Math.abs(oc - endCoord);
    if (dist > WALL_T / 2 + 0.03) continue;
    const oa0 = oAlongX ? Math.min(o.x1, o.x2) : Math.min(o.z1, o.z2);
    const oa1 = oAlongX ? Math.max(o.x1, o.x2) : Math.max(o.z1, o.z2);
    if (roomProbe > oa0 - 0.02 && roomProbe < oa1 + 0.02) {
      return dist < 0.03 ? WALL_T / 2 + proj : proj;
    }
  }
  return 0;
}

// 踢脚线：沿墙体底部、朝向室内的两个侧面各贴一条 8cm 高带二阶倒角顶沿的实木踢脚线（按房间侧实际垂直墙精确退让，零断口零闪烁）
function addSkirting(
  group: THREE.Group,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  fy: number,
  floor: number,
  alongX: boolean,
) {
  const hgt = 0.08, t = 0.015, embed = 0.002, capH = 0.012, capT = 0.009;
  const cornerProj = t - embed + 0.002;
  if (alongX) {
    const midX = (x0 + x1) / 2;
    for (const [edgeZ, s] of [[z0, -1], [z1, 1]]) {
      const probeZ = edgeZ + s * 0.2;
      const r = roomAt(midX, probeZ, floor);
      if (!r || r.outdoor) continue;
      const in0 = perpCornerInset(floor, true, x0, probeZ, 0.001);
      const in1 = perpCornerInset(floor, true, x1, probeZ, 0.001);
      const s0 = x0 + in0, s1 = x1 - in1;
      const len = s1 - s0;
      if (len < 0.02) continue;
      const cx = (s0 + s1) / 2;
      group.add(box(len, hgt, t, 'skirting', cx, fy + 0.013, edgeZ + s * (t / 2 - embed), { cast: false }));
      group.add(box(len, capH, capT, 'skirting', cx, fy + 0.013 + hgt, edgeZ + s * (capT / 2 - embed), { cast: false }));
    }
  } else {
    const midZ = (z0 + z1) / 2;
    for (const [edgeX, s] of [[x0, -1], [x1, 1]]) {
      const probeX = edgeX + s * 0.2;
      const r = roomAt(probeX, midZ, floor);
      if (!r || r.outdoor) continue;
      const in0 = perpCornerInset(floor, false, z0, probeX, cornerProj);
      const in1 = perpCornerInset(floor, false, z1, probeX, cornerProj);
      const s0 = z0 + in0, s1 = z1 - in1;
      const len = s1 - s0;
      if (len < 0.02) continue;
      const cz = (s0 + s1) / 2;
      group.add(box(t, hgt, len, 'skirting', edgeX + s * (t / 2 - embed), fy + 0.013, cz, { cast: false }));
      group.add(box(capT, capH, len, 'skirting', edgeX + s * (capT / 2 - embed), fy + 0.013 + hgt, cz, { cast: false }));
    }
  }
}

// 室内顶角线：有边吊房间自动避让、厨卫换装纤细铝扣板暗缝收边条、沿 Z 轴共线切分点与门洞过梁零退让（彻底修复虚线断口 bug）
function addCrownMolding(
  group: THREE.Group,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  fy: number,
  floor: number,
  alongX: boolean,
) {
  const ceilY = fy + FLOOR_H - SLAB_T;
  const h1 = 0.022, t1 = 0.036, embed = 0.002;
  const h2 = 0.020, t2 = 0.018;
  const cornerProj = t1 - embed + 0.002;
  if (alongX) {
    const midX = (x0 + x1) / 2;
    for (const [edgeZ, s] of [[z0, -1], [z1, 1]]) {
      const probeZ = edgeZ + s * 0.2;
      const r = roomAt(midX, probeZ, floor);
      if (!r || r.outdoor || COVE_CEILING_ROOMS.has(r.id)) continue;
      const isAlu = ALU_CEILING_ROOMS.has(r.id);
      const in0 = perpCornerInset(floor, true, x0, probeZ, 0.001);
      const in1 = perpCornerInset(floor, true, x1, probeZ, 0.001);
      const s0 = x0 + in0, s1 = x1 - in1;
      const len = s1 - s0;
      if (len < 0.02) continue;
      const cx = (s0 + s1) / 2;
      if (isAlu) {
        group.add(box(len, 0.016, 0.018, 'darkMetal', cx, ceilY - 0.023, edgeZ + s * (0.009 - embed), { cast: false }));
      } else {
        group.add(box(len, h1, t1, 'trim', cx, ceilY - 0.028, edgeZ + s * (t1 / 2 - embed), { cast: false }));
        group.add(box(len, h2, t2, 'trim', cx, ceilY - 0.048, edgeZ + s * (t2 / 2 - embed), { cast: false }));
      }
    }
  } else {
    const midZ = (z0 + z1) / 2;
    for (const [edgeX, s] of [[x0, -1], [x1, 1]]) {
      const probeX = edgeX + s * 0.2;
      const r = roomAt(probeX, midZ, floor);
      if (!r || r.outdoor || COVE_CEILING_ROOMS.has(r.id)) continue;
      const isAlu = ALU_CEILING_ROOMS.has(r.id);
      const proj = isAlu ? 0.018 : cornerProj;
      const in0 = perpCornerInset(floor, false, z0, probeX, proj);
      const in1 = perpCornerInset(floor, false, z1, probeX, proj);
      const s0 = z0 + in0, s1 = z1 - in1;
      const len = s1 - s0;
      if (len < 0.02) continue;
      const cz = (s0 + s1) / 2;
      if (isAlu) {
        group.add(box(0.018, 0.016, len, 'darkMetal', edgeX + s * (0.009 - embed), ceilY - 0.023, cz, { cast: false }));
      } else {
        group.add(box(t1, h1, len, 'trim', edgeX + s * (t1 / 2 - embed), ceilY - 0.028, cz, { cast: false }));
        group.add(box(t2, h2, len, 'trim', edgeX + s * (t2 / 2 - embed), ceilY - 0.048, cz, { cast: false }));
      }
    }
  }
}

// 餐厅与入户玄关贴顶浅型胡桃木格栅吊顶（总厚 3.6cm，底面 2.956m > 剖切面 CUT[0]=2.95m，绝不压层高且呼应电视隔断与电梯胡桃木）
function buildCeilingWoodBaffles(group: THREE.Group) {
  const ceilY = FLOOR_H - SLAB_T; // 3.00m
  const addBafflePanel = (cx: number, cz: number, w: number, d: number, slatCount: number, name: string) => {
    const g = new THREE.Group();
    g.name = name;
    const topY = ceilY - 0.008;      // 2.992m，紧贴吊顶底面 2.994m 零共面
    const backH = 0.008;             // 暗色吸音毛毡背板
    const slatH = 0.028;             // 纤薄胡桃木格栅条，底面在 2.956m（严格高于 2.95m 剖切面）
    const botY = topY - backH - slatH;
    // 1. 暗色微退背板
    g.add(box(w - 0.04, backH, d - 0.04, 'blackPlastic', cx, topY - backH, cz, { cast: false }));
    // 2. 四周胡桃木精装收口框（南北条贯通、东西条退止于内侧，零四角共面）+ 纤细香槟金内沿装饰线
    const frameW = 0.036;
    const frameH = backH + slatH;
    g.add(box(w, frameH, frameW, 'woodDark', cx, botY, cz - d / 2 + frameW / 2, { cast: false }));
    g.add(box(w, frameH, frameW, 'woodDark', cx, botY, cz + d / 2 - frameW / 2, { cast: false }));
    const innerD = d - frameW * 2 - 0.002;
    g.add(box(frameW, frameH, innerD, 'woodDark', cx - w / 2 + frameW / 2, botY, cz, { cast: false }));
    g.add(box(frameW, frameH, innerD, 'woodDark', cx + w / 2 - frameW / 2, botY, cz, { cast: false }));
    // 外圈极细香槟金压边
    const rimT = 0.008, rimH = 0.012;
    g.add(box(w + rimT * 2, rimH, rimT, 'champagneMetal', cx, botY + 0.002, cz - d / 2 - rimT / 2, { cast: false }));
    g.add(box(w + rimT * 2, rimH, rimT, 'champagneMetal', cx, botY + 0.002, cz + d / 2 + rimT / 2, { cast: false }));
    g.add(box(rimT, rimH, d, 'champagneMetal', cx - w / 2 - rimT / 2, botY + 0.002, cz, { cast: false }));
    g.add(box(rimT, rimH, d, 'champagneMetal', cx + w / 2 + rimT / 2, botY + 0.002, cz, { cast: false }));
    // 3. 均匀排列的胡桃木格栅条（沿 Z 向拉通、沿 X 向等距排布）
    const usableW = w - frameW * 2 - 0.08;
    for (let i = 0; i < slatCount; i++) {
      const t = slatCount === 1 ? 0.5 : i / (slatCount - 1);
      const sx = cx - usableW / 2 + t * usableW;
      g.add(box(0.026, slatH, innerD - 0.004, 'woodDark', sx, botY, cz, { cast: false }));
    }
    group.add(g);
  };

  // 餐厅餐桌正上方局部胡桃木格栅吊顶（锚定线性三头吊灯，完全避开烟感 z=-2.20 与新风口 z=-2.00）
  addBafflePanel(LANDMARKS.diningTable.x, LANDMARKS.diningTable.z, 2.08, 1.46, 17, 'baffle-dining');
  // 入户门厅南侧局部胡桃木格栅吊顶（呼应入户仪式感，完全避开南应急灯 z=3.60 与入户门套）
  const hall1 = requireRoom('hall1');
  addBafflePanel((hall1.x0 + hall1.x1) / 2, 4.55, 1.68, 1.14, 13, 'baffle-hall1-entry');
}

// 四角微凸莱姆石包角壁柱（一层 4 阶水平阴影分缝呼应 60cm 干挂石板，二层纤细石材壁柱上下配深炭金属柱颈）
function buildCornerPilasters(group: THREE.Group) {
  const outX = EXT.x1 + WALL_T / 2; // 7.60
  const outZ = EXT.z1 + WALL_T / 2; // 5.60
  const addLBlock = (
    sx: 1 | -1,
    sz: 1 | -1,
    y0: number,
    h: number,
    faceW: number,
    proj: number,
    matName: string,
    cast = true,
  ) => {
    const embed = 0.004;
    const thick = proj + embed;
    const leg1Cx = sx * (outX + proj - faceW / 2);
    const leg1Cz = sz * (outZ - embed + thick / 2);
    group.add(box(faceW, h, thick, matName, leg1Cx, y0, leg1Cz, { cast }));
    // 东西腿退止于南北腿内侧 1mm，零转角重叠闪烁
    const leg2Len = faceW - thick - 0.001;
    const leg2Cx = sx * (outX - embed + thick / 2);
    const leg2Cz = sz * (outZ - embed - 0.001 - leg2Len / 2);
    group.add(box(thick, h, leg2Len, matName, leg2Cx, y0, leg2Cz, { cast }));
  };

  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
    // 一层：y ∈ [0.452, 3.030]，4 段莱姆石大板包角 + 3 道微退深灰水平阴影槽
    const f1Y0 = 0.452;
    const f1TotalH = 2.578;
    const segs = 4;
    const gap = 0.012;
    const segH = (f1TotalH - gap * (segs - 1)) / segs;
    for (let i = 0; i < segs; i++) {
      const sy = f1Y0 + i * (segH + gap);
      addLBlock(sx, sz, sy, segH, 0.34, 0.032, 'extTrim', true);
      if (i < segs - 1) {
        addLBlock(sx, sz, sy + segH, gap, 0.334, 0.018, 'darkMetal', false);
      }
    }
    // 二层：y ∈ [3.314, 6.096]，底部/顶部深炭金属柱颈 + 3 段细缝莱姆石壁柱（与真石漆 4.0 / 4.8 / 5.6 分格线齐平）
    addLBlock(sx, sz, 3.314, 0.032, 0.292, 0.030, 'darkMetal', false);
    const f2Bands: [number, number][] = [
      [3.346, 3.994],
      [4.006, 4.794],
      [4.806, 5.594],
      [5.606, 6.066],
    ];
    for (let i = 0; i < f2Bands.length; i++) {
      const [by0, by1] = f2Bands[i];
      addLBlock(sx, sz, by0, by1 - by0, 0.28, 0.025, 'extTrim', true);
      if (i < f2Bands.length - 1) {
        addLBlock(sx, sz, by1, 0.012, 0.274, 0.014, 'darkMetal', false);
      }
    }
    addLBlock(sx, sz, 6.066, 0.030, 0.292, 0.030, 'darkMetal', false);
  }
}

// 勒脚：一层外墙底部 0.45m 高深色花岗岩，仅在房屋外转角处外延包角，中间墙段严格对齐零重叠
function addPlinth(group: THREE.Group, x0: number, x1: number, z0: number, z1: number, side: WallSide | undefined) {
  const h = 0.45, t = 0.044, embed = 0.004;
  if (side === '-z' || side === '+z') {
    const px0 = x0 <= EXT.x0 - WALL_T / 2 + 0.02 ? x0 - 0.04 : x0;
    const px1 = x1 >= EXT.x1 + WALL_T / 2 - 0.02 ? x1 + 0.04 : x1;
    const pz = side === '-z' ? z0 - t / 2 + embed : z1 + t / 2 - embed;
    group.add(box(px1 - px0, h, t, 'plinth', (px0 + px1) / 2, 0, pz, { cast: false }));
  }
  if (side === '-x') group.add(box(t, h, z1 - z0, 'plinth', x0 - t / 2 + embed, 0, (z0 + z1) / 2, { cast: false }));
  if (side === '+x') group.add(box(t, h, z1 - z0, 'plinth', x1 + t / 2 - embed, 0, (z0 + z1) / 2, { cast: false }));
}

// 二层导航网格：只有楼板覆盖的区域能走（楼梯洞、电梯井、外墙以外都不能走；阳台除外）
function blockOutsideSecondFloor(nav?: NavWorld) {
  if (!nav) return;
  const g = nav.grid(1);
  const bal = requireRoom('balcony');
  for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
    const x = g.cx(i), z = g.cz(j);
    const inside = x > EXT.x0 && x < EXT.x1 && z > EXT.z0 && z < EXT.z1;
    const balcony = x > bal.x0 && x < bal.x1 && z >= bal.z0 && z < bal.z1 - 0.1;
    if (!inside && !balcony) {
      const k = g.idx(i, j);
      g.staticBlocked[k] = 1;
      g.blocked[k] = 1;
    }
  }
  const h = STAIR.hole;
  nav.blockRect(1, h.x0, h.x1, h.z0, h.z1);
  // 一层楼梯下方（第二跑下面）不能走，第一跑由楼梯路点负责
  nav.blockRect(0, h.x0, h.x1, h.z0, h.z1);
}

// ---------------- 楼梯 ----------------
function buildStairs(group: THREE.Group, nav?: NavWorld) {
  const g = new THREE.Group();
  const { flight1: f1, flight2: f2, zLow, zHigh, landing, steps } = STAIR;
  const run = (zLow - zHigh) / steps, rise = 1.6 / steps;
  const tread = mat('woodFloor'), riser = mat('trim');
  for (let i = 0; i < steps; i++) {
    // 第一跑：实心台阶（级间保留 2mm 阴影缝，防止分层剖切 DoubleSide 时相邻垂直踢面共面闪烁）+ 前缘拉丝金属防滑嵌条
    const z1 = zLow - i * run, z0 = z1 - run;
    const hTop = (i + 1) * rise;
    const f1Cx = (f1.x0 + f1.x1) / 2, f1W = f1.x1 - f1.x0;
    g.add(box(f1W, hTop, run - 0.002, [riser, riser, tread, riser, riser, riser], f1Cx, 0, (z0 + z1) / 2));
    g.add(box(f1W - 0.06, 0.004, 0.022, 'darkMetal', f1Cx, hTop + 0.001, z1 - 0.028, { cast: false }));
    // 第二跑：悬挑踏步板（从平台向南逐级升高）+ 前缘拉丝金属防滑嵌条
    const zz1 = zHigh + (i + 1) * run, zz0 = zz1 - run;
    const top2 = 1.6 + (i + 1) * rise;
    const f2Cx = (f2.x0 + f2.x1) / 2, f2W = f2.x1 - f2.x0;
    g.add(box(f2W, 0.056, run + 0.016, tread, f2Cx, top2 - 0.056, (zz0 + zz1) / 2));
    g.add(box(f2W - 0.06, 0.004, 0.022, 'darkMetal', f2Cx, top2 + 0.001, zz0 + 0.028, { cast: false }));
    g.add(box(f2W - 0.006, rise - 0.060, 0.018, riser, f2Cx, top2 - rise + 0.002, zz0 + 0.010));
  }
  // 第二跑下方的斜梁（钢板宽度内收 24mm，避免与两侧踏步立面共面闪烁）
  const len = Math.hypot(zLow - zHigh, 1.6);
  const beam = box(f2.x1 - f2.x0 - 0.024, 0.12, len - 0.06, 'frame', 0, 0, 0);
  beam.geometry.translate(0, -0.06, 0);
  beam.position.set((f2.x0 + f2.x1) / 2, 1.6 + 0.8 - 0.26, (zLow + zHigh) / 2);
  beam.rotation.x = -Math.atan2(1.6, zLow - zHigh); // 第二跑向南升高
  g.add(beam);
  // 休息平台（与两侧墙体及支撑墙留 2mm 缝杜绝共面闪烁）
  g.add(box(f2.x1 - f1.x0 - 0.004, 0.196, landing.z1 - landing.z0 - 0.004, [riser, riser, tread, mat('ceiling'), riser, riser], (f1.x0 + f2.x1) / 2, 1.402, (landing.z0 + landing.z1) / 2));
  g.add(box(f2.x1 - f2.x0 - 0.008, 1.396, 0.15, 'concrete', (f2.x0 + f2.x1) / 2, 0.002, landing.z1 - 0.08)); // 平台下的支撑墙
  // 扶手：两跑之间的中间扶手 + 外侧靠墙扶手（斜向）
  const rail = (x: number, zA: number, yA: number, zB: number, yB: number) => {
    const L = Math.hypot(zB - zA, yB - yA);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, L, 10), mat('woodLight'));
    bar.position.set(x, (yA + yB) / 2 + 0.9, (zA + zB) / 2);
    bar.rotation.x = Math.atan2(zB - zA, yB - yA);
    bar.castShadow = true;
    g.add(bar);
    const n = Math.max(2, Math.round(L / 0.5));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      g.add(cylinder(0.012, 0.012, 0.9, 'metal', x, yA + (yB - yA) * t, zA + (zB - zA) * t, 6));
    }
  };
  const mid = (f1.x1 + f2.x0) / 2;
  rail(mid, zLow, 0, zHigh, 1.6);
  rail(mid, zHigh, 1.6, zLow, 3.2);
  rail(f1.x0 + 0.05, zLow, 0, zHigh, 1.6);
  // 扶手转角端头球节与休息平台水平转折衔接扶手
  const knobGeo = new THREE.SphereGeometry(0.032, 10, 8);
  const addKnob = (kx: number, ky: number, kz: number) => {
    const k = new THREE.Mesh(knobGeo, mat('woodLight'));
    k.position.set(kx, ky, kz);
    g.add(k);
  };
  for (const [kx, ky, kz] of [
    [mid, 0.9, zLow], [mid, 2.5, zHigh], [mid, 4.1, zLow],
    [f1.x0 + 0.05, 0.9, zLow], [f1.x0 + 0.05, 2.5, zHigh],
  ]) addKnob(kx, ky, kz);
  // 休息平台靠西外侧水平转折扶手（衔接第一跑外扶手至平台转角）
  const landRailL = zHigh - landing.z0 - 0.06;
  if (landRailL > 0.1) {
    const hBar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, landRailL, 10), mat('woodLight'));
    hBar.rotation.x = Math.PI / 2;
    hBar.position.set(f1.x0 + 0.05, 2.5, (zHigh + landing.z0 + 0.06) / 2);
    g.add(hBar);
    g.add(cylinder(0.012, 0.012, 0.9, 'metal', f1.x0 + 0.05, 1.6, landing.z0 + 0.08, 6));
    addKnob(f1.x0 + 0.05, 2.5, landing.z0 + 0.06);
  }
  // 二层洞口护栏（高 1.1m，带不锈钢夹件与底座）
  const guard = (x0: number, z0: number, x1: number, z1: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0);
    const alongZ = x1 === x0;
    const top = box(alongZ ? 0.055 : L, 0.05, alongZ ? L : 0.055, 'woodLight', (x0 + x1) / 2, FLOOR_H + 1.05, (z0 + z1) / 2, { cast: false });
    g.add(top);
    const glass = box(alongZ ? 0.02 : L, 1.0, alongZ ? L : 0.02, 'glass', (x0 + x1) / 2, FLOOR_H + 0.05, (z0 + z1) / 2, { cast: false });
    g.add(glass);
    const posts = Math.max(2, Math.round(L / 1.1) + 1);
    for (let i = 0; i < posts; i++) {
      const t = i / (posts - 1);
      const px = THREE.MathUtils.lerp(x0, x1, t), pz = THREE.MathUtils.lerp(z0, z1, t);
      g.add(box(0.04, 1.04, 0.04, 'metal', px, FLOOR_H + 0.01, pz, { cast: false }));
      g.add(box(0.08, 0.018, 0.08, 'darkMetal', px, FLOOR_H, pz, { cast: false }));
    }
  };
  guard(STAIR.hole.x0, STAIR.hole.z1, f1.x1 + 0.05, STAIR.hole.z1);
  guard(STAIR.hole.x1, STAIR.hole.z1 - 0.2, STAIR.hole.x1, ELEVATOR.z1);
  setInfo(g, { name: 'U 形楼梯', category: '主体结构 / 安全', func: '踏步宽 0.27m、高 0.18m，两侧连续扶手，二层洞口设 1.1m 高玻璃护栏；火灾时作为二层疏散通道', maintain: '防滑条检查：2026-08 正常', data: { 梯段宽: '1.1 m', 每跑: '9 级' } });
  group.add(g);
  return g;
}

// 生成精简电梯厅门 LED 楼层指示贴图（黑晶玻璃底 + 暖琥珀点阵数字）
function createFloorBadgeTexture(label: string) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#3b3f47';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 124, 60);
  ctx.fillStyle = '#f8c878';
  ctx.font = 'bold 34px "SF Mono", "Menlo", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 64, 34);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------- 电梯井（精装建筑铝框 + 缎面磨砂玻璃围护 + 厅门门套/楼显/呼梯面板/导轨） ----------------
function buildElevatorShaft(group: THREE.Group, nav?: NavWorld) {
  const e = ELEVATOR;
  const g = new THREE.Group();
  const h = EAVE_Y - 0.22;
  const w = e.x1 - e.x0, d = e.z1 - e.z0;
  const cx = (e.x0 + e.x1) / 2, cz = (e.z0 + e.z1) / 2;
  const postW = 0.088;

  // 1. 四角深炭铝型材结构主柱（含微收香槟金装饰边线）与井道顶冠梁
  for (const [px, pz] of [[e.x0 + postW / 2, e.z0 + postW / 2], [e.x1 - postW / 2, e.z0 + postW / 2], [e.x0 + postW / 2, e.z1 - postW / 2], [e.x1 - postW / 2, e.z1 - postW / 2]]) {
    g.add(box(postW, h, postW, 'frame', px, 0, pz));
  }
  const innerW = w - postW * 2 - 0.004;
  const innerD = d - postW * 2 - 0.004;

  // 2. 多道水平架构横梁 + 缎面磨砂玻璃围护（北侧后壁 + 西侧楼梯间观景面；东侧紧邻餐厅隔墙，内衬背板）
  const transomYs = [0.02, 1.16, 2.38, FLOOR_H + 0.02, FLOOR_H + 1.16, FLOOR_H + 2.38, h - 0.06];
  for (const ty of transomYs) {
    g.add(box(innerW, 0.052, 0.044, 'frame', cx, ty, e.z0 + postW / 2, { cast: false }));
    g.add(box(0.044, 0.052, innerD, 'frame', e.x0 + postW / 2, ty, cz, { cast: false }));
  }
  // 分段嵌装磨砂玻璃（严格夹在横梁之间，零共面）
  for (let i = 0; i < transomYs.length - 1; i++) {
    const yBot = transomYs[i] + 0.054;
    const yTop = transomYs[i + 1] - 0.002;
    const ph = yTop - yBot;
    if (ph < 0.05) continue;
    g.add(box(innerW - 0.004, ph, 0.016, 'frostedGlass', cx, yBot, e.z0 + postW / 2, { cast: false }));
    g.add(box(0.016, ph, innerD - 0.004, 'frostedGlass', e.x0 + postW / 2, yBot, cz, { cast: false }));
  }

  // 3. 井道内双根拉丝不锈钢竖向导轨 + 底部底坑检修板
  g.add(box(innerW - 0.02, 0.024, innerD - 0.02, 'darkMetal', cx, 0.002, cz, { cast: false }));
  for (const gx of [e.x0 + postW + 0.04, e.x1 - postW - 0.04]) {
    g.add(box(0.028, h - 0.08, 0.028, 'metal', gx, 0.03, e.z0 + postW + 0.03, { cast: false }));
  }

  // 4. 一层与二层南向厅门精装门套（香槟金门框 + 不锈钢地坎滑槽 + LED 楼层显示器 + 右侧拉丝呼梯面板 + 窄磨砂侧光条）
  const callBtnMat = new THREE.MeshStandardMaterial({
    color: 0xfff0d4,
    emissive: 0xffc878,
    emissiveIntensity: 0.7,
    roughness: 0.35,
  });
  for (const [floorIdx, fy] of [[0, 0], [1, FLOOR_H]] as const) {
    const portalW = innerW - 0.008;
    const doorW = portalW - 0.16;
    const jambW = (portalW - doorW) / 2;
    const portalZ = e.z1 - postW / 2;
    // 不锈钢地坎踏板（略高于地面，零共面）
    g.add(box(portalW, 0.018, 0.086, 'metal', cx, fy + 0.014, portalZ + 0.006, { cast: false }));
    // 左右窄装饰门垛与香槟金门套竖框
    for (const sx of [-1, 1]) {
      const jx = cx + sx * (doorW / 2 + jambW / 2);
      g.add(box(jambW - 0.004, 2.274, 0.056, 'champagneMetal', jx, fy + 0.034, portalZ, { cast: false }));
      // 细窄磨砂玻璃装饰嵌条
      g.add(box(0.022, 2.08, 0.014, 'frostedGlass', jx, fy + 0.14, portalZ + 0.032, { cast: false }));
    }
    // 门眉上封板（2.34m ~ 2.64m）+ 深炭铝收边
    g.add(box(portalW, 0.296, 0.068, 'champagneMetal', cx, fy + 2.340, portalZ + 0.004, { cast: false }));
    g.add(box(portalW, 0.026, 0.078, 'frame', cx, fy + 2.310, portalZ + 0.006, { cast: false }));
    // 门眉上方其余井道封闭磨砂玻璃
    const topGapY = fy + 2.642;
    const topGapH = (floorIdx === 0 ? FLOOR_H - 0.02 : h - 0.06) - topGapY;
    if (topGapH > 0.06) {
      g.add(box(portalW, topGapH, 0.016, 'frostedGlass', cx, topGapY, portalZ, { cast: false }));
    }
    // 厅门上方数字楼层显示器（1F / 2F）
    const badgeTex = createFloorBadgeTexture(floorIdx === 0 ? '1F' : '2F');
    const badgeMat = new THREE.MeshStandardMaterial({
      map: badgeTex,
      emissiveMap: badgeTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.1,
    });
    const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.09), badgeMat);
    badge.position.set(cx, fy + 2.485, portalZ + 0.042);
    g.add(badge);
    // 右侧外呼面板（拉丝不锈钢底盒 + 上/下背光呼梯按钮）
    const callX = e.x1 - postW / 2;
    g.add(box(0.074, 0.22, 0.020, 'metal', callX, fy + 1.04, e.z1 + 0.010, { cast: false }));
    g.add(box(0.024, 0.024, 0.008, callBtnMat, callX, fy + 1.16, e.z1 + 0.023, { cast: false }));
    g.add(box(0.024, 0.024, 0.008, callBtnMat, callX, fy + 1.10, e.z1 + 0.023, { cast: false }));
  }
  setInfo(g, { name: '家用电梯井道', category: '适老无障碍 / 安全', func: '铝合金框架配缎面磨砂玻璃围护与香槟金精装厅门，配备楼层数显与无障碍外呼面板' });
  group.add(g);
  nav?.blockRect(0, e.x0 - 0.05, e.x1 + 0.05, e.z0, e.z1);
  nav?.blockRect(1, e.x0 - 0.05, e.x1 + 0.05, e.z0, e.z1);
  return g;
}

// ---------------- 阳台 ----------------
function buildBalcony(group: THREE.Group, nav?: NavWorld) {
  const { x0, x1, z0, z1 } = requireRoom('balcony');
  // 阳台挑板起点退至南外墙外皮外侧 4mm、高度收至 3.004~3.190m，与二层楼板及南外墙彻底零共面
  const slabZ0 = z0 + WALL_T / 2 + 0.004;
  const slabD = z1 - slabZ0;
  const slabCz = (slabZ0 + z1) / 2;
  group.add(box(x1 - x0, SLAB_T - 0.014, slabD, [mat('concrete'), mat('concrete'), mat('deck'), mat('ceiling'), mat('concrete'), mat('concrete')], (x0 + x1) / 2, FLOOR_H - SLAB_T + 0.004, slabCz));
  // 阳台外缘深炭灰氟碳铝板檐口包边与石材压沿（东西段严格止于南段内侧，杜绝两前角共面闪烁）
  const balW = x1 - x0, balCx = (x0 + x1) / 2;
  const fasciaT = 0.044;
  const sideZ0 = z0 + WALL_T / 2 + 0.004;
  const sideZ1 = z1 - 0.008;
  const sideD = sideZ1 - sideZ0;
  const sideCz = (sideZ0 + sideZ1) / 2;
  group.add(box(balW + 0.08, SLAB_T + 0.06, fasciaT, 'darkMetal', balCx, FLOOR_H - SLAB_T - 0.02, z1 + 0.015));
  group.add(box(fasciaT, SLAB_T + 0.06, sideD, 'darkMetal', x0 - 0.018, FLOOR_H - SLAB_T - 0.02, sideCz));
  group.add(box(fasciaT, SLAB_T + 0.06, sideD, 'darkMetal', x1 + 0.018, FLOOR_H - SLAB_T - 0.02, sideCz));
  group.add(box(balW + 0.12, 0.030, 0.088, 'extTrim', balCx, FLOOR_H - SLAB_T - 0.036, z1 + 0.02, { cast: false }));
  // 玻璃栏杆（高 1.1m）：南段包含两端角柱，东西段严格止于角柱外缘且不重复生成角柱，彻底根除角部重叠闪烁
  const rail = new THREE.Group();
  const addPost = (px: number, pz: number) => {
    rail.add(box(0.045, 1.03, 0.045, 'metal', px, FLOOR_H + 0.022, pz));
    rail.add(box(0.11, 0.020, 0.11, 'darkMetal', px, FLOOR_H + 0.014, pz, { cast: false }));
    for (const cy of [FLOOR_H + 0.24, FLOOR_H + 0.88]) {
      rail.add(box(0.06, 0.055, 0.06, 'darkMetal', px, cy, pz, { cast: false }));
    }
  };
  const seg = (ax: number, az: number, bx: number, bz: number, includeStartPost: boolean, includeEndPost: boolean) => {
    const alongX = az === bz, L = alongX ? Math.abs(bx - ax) : Math.abs(bz - az);
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    const glassL = Math.max(0.1, L - 0.048);
    rail.add(box(alongX ? glassL : 0.02, 0.99, alongX ? 0.02 : glassL, 'glass', cx, FLOOR_H + 0.055, cz, { cast: false }));
    const topL = alongX ? L + 0.06 : Math.max(0.1, L - 0.038);
    const topCz = alongX ? cz : (az + bz - 0.038) / 2;
    rail.add(box(alongX ? topL : 0.068, 0.058, alongX ? 0.068 : topL, 'metal', cx, FLOOR_H + 1.052, topCz));
    const botL = alongX ? L : Math.max(0.1, L - 0.036);
    const botCz = alongX ? cz : (az + bz - 0.036) / 2;
    rail.add(box(alongX ? botL : 0.058, 0.046, alongX ? 0.058 : botL, 'frame', cx, FLOOR_H + 0.014, botCz));
    const count = Math.max(2, Math.round(L / 1.4) + 1);
    for (let i = 0; i < count; i++) {
      if (i === 0 && !includeStartPost) continue;
      if (i === count - 1 && !includeEndPost) continue;
      const t = i / (count - 1);
      addPost(THREE.MathUtils.lerp(ax, bx, t), THREE.MathUtils.lerp(az, bz, t));
    }
  };
  seg(x0 + 0.05, z1 - 0.05, x1 - 0.05, z1 - 0.05, true, true);
  seg(x0 + 0.05, z0 + WALL_T / 2 + 0.02, x0 + 0.05, z1 - 0.05, true, false);
  seg(x1 - 0.05, z0 + WALL_T / 2 + 0.02, x1 - 0.05, z1 - 0.05, true, false);
  setInfo(rail, { name: '阳台玻璃栏杆', category: '安全', func: '钢化夹胶玻璃栏板，配不锈钢立柱底座与双点夹件，栏杆高 1.1m（≥ 规范 1.05m），防止坠落', maintain: '玻璃与扶手固定件检查：2026-07 正常', data: { 高度: '1.10 m', 安全状态: '正常' } });
  group.add(rail);
  // 阳台下方门廊方柱（暖石材肌理柱身 + 香槟金上下领饰线 + 柱墩柱帽严格分段衔接，零共面重叠）
  for (const x of [x0 + 0.16, x1 - 0.16]) {
    const colZ = z1 - 0.2;
    const colH = FLOOR_H - SLAB_T;
    group.add(box(0.36, 0.42, 0.36, 'plinth', x, 0.008, colZ));
    group.add(box(0.40, 0.05, 0.40, 'stone', x, 0.428, colZ, { cast: false }));
    group.add(box(0.28, 0.022, 0.28, 'champagneMetal', x, 0.478, colZ, { cast: false }));
    group.add(box(0.24, colH - 0.644, 0.24, 'extTrim', x, 0.500, colZ));
    group.add(box(0.28, 0.022, 0.28, 'champagneMetal', x, colH - 0.144, colZ, { cast: false }));
    group.add(box(0.32, 0.072, 0.32, 'extTrim', x, colH - 0.122, colZ, { cast: false }));
    group.add(box(0.38, 0.048, 0.38, 'darkMetal', x, colH - 0.050, colZ, { cast: false }));
  }
  nav?.blockRect(0, x0, x0 + 0.3, z1 - 0.35, z1 - 0.05);
  nav?.blockRect(0, x1 - 0.3, x1, z1 - 0.35, z1 - 0.05);
  // 二层阳台三面玻璃栏杆阻挡：贴合栏杆真实位置，防止穿栏杆悬空同时允许走近南栏杆观景
  nav?.blockRect(1, x0, x1, z1 - 0.09, z1);
  nav?.blockRect(1, x0, x0 + 0.12, z0, z1);
  nav?.blockRect(1, x1 - 0.12, x1, z0, z1);
}

// ---------------- 坡屋顶 ----------------
function buildRoof() {
  const group = new THREE.Group();
  group.name = 'roof';
  const tan = Math.tan(THREE.MathUtils.degToRad(ROOF_PITCH));
  const overhangZ = 0.6, overhangX = 0.5;
  const halfD = EXT.z1 + overhangZ;                 // 屋脊到檐口的水平距离
  const ridgeY = EAVE_Y + EXT.z1 * tan + 0.1;        // 屋面在外墙线处正好落在墙顶
  const L = halfD / Math.cos(THREE.MathUtils.degToRad(ROOF_PITCH));
  const W = EXT.x1 - EXT.x0 + overhangX * 2;
  const slopes: THREE.Mesh[] = [];
  for (const s of [1, -1]) {
    const mats = ['fascia', 'fascia', 'roofTiles', 'fascia', 'fascia', 'fascia'].map(mat);
    const geo = new THREE.BoxGeometry(W, 0.2, L);
    const m = new THREE.Mesh(geo, mats);
    // BoxGeometry 顶面 UV：u 沿 x，v 沿坡向，按真实尺寸缩放
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W / tileOf(mats[2]), uv.getY(i) * L / tileOf(mats[2]));
    m.position.set(0, ridgeY - (halfD / 2) * tan, (s * halfD) / 2);
    m.rotation.x = s * THREE.MathUtils.degToRad(ROOF_PITCH);
    m.castShadow = m.receiveShadow = true;
    setInfo(m, { name: s > 0 ? '南坡屋面（光伏）' : '北坡屋面', category: '主体结构', func: '坡度 25° 的保温坡屋面：挂瓦 + 防水卷材 + 100mm 挤塑板保温，排水快、隔热好', maintain: '瓦面与防水层检查：2026-05 正常', data: { 传热系数: '0.30 W/(m²·K)' } });
    group.add(m);
    slopes.push(m);
  }
  // 分段搭接屋脊盖瓦（34 节半圆拱形盖瓦，拱顶严格朝 +Y 扣住屋脊 + 两端封脊端头瓦）
  const ridgeSegs = 34;
  const ridgeStep = W / ridgeSegs;
  const ridgeMat = mat('roofTiles');
  for (let i = 0; i < ridgeSegs; i++) {
    // theta ∈ [-0.05π, 1.05π] 拱心朝 +X；绕 Z 轴旋转 +π/2 后轴沿 X 且拱背严格朝正上方 +Y
    const capGeo = new THREE.CylinderGeometry(0.115, 0.125, ridgeStep + 0.055, 10, 1, false, -Math.PI * 0.05, Math.PI * 1.1);
    const cap = new THREE.Mesh(capGeo, ridgeMat);
    cap.rotation.z = Math.PI / 2 + 0.035;
    cap.position.set(-W / 2 + (i + 0.5) * ridgeStep, ridgeY + 0.075, 0);
    cap.castShadow = true;
    cap.receiveShadow = true;
    group.add(cap);
  }
  for (const sx of [-1, 1]) {
    group.add(box(0.08, 0.17, 0.25, 'darkMetal', sx * (W / 2 + 0.02), ridgeY + 0.02, 0, { cast: false }));
  }
  // 挑檐底板（Soffit）、南北封檐板（Fascia）与东西山墙斜封檐板（Bargeboard）
  const cosPitch = Math.cos(THREE.MathUtils.degToRad(ROOF_PITCH));
  const eaveBotY = ridgeY - halfD * tan - 0.1 / cosPitch;
  const soffitD = halfD - (EXT.z1 + WALL_T / 2);
  for (const s of [1, -1]) {
    // 南北双阶梯竖向封檐板（顶压条微外移 12mm，杜绝背面与封檐板共面闪烁）
    group.add(box(W + 0.06, 0.25, 0.055, 'fascia', 0, eaveBotY - 0.02, s * (halfD + 0.015)));
    group.add(box(W + 0.10, 0.055, 0.062, 'darkMetal', 0, eaveBotY + 0.19, s * (halfD + 0.036), { cast: false }));
    // 挑檐暖木水平底板 + 檐下胡桃木装饰椽头节奏
    if (soffitD > 0.05) {
      group.add(box(W - 0.04, 0.045, soffitD + 0.04, 'woodLight', 0, eaveBotY - 0.01, s * (EXT.z1 + WALL_T / 2 + soffitD / 2), { cast: false }));
      const rafters = 19;
      for (let i = 0; i < rafters; i++) {
        const rx = -W / 2 + 0.35 + (i / (rafters - 1)) * (W - 0.70);
        group.add(box(0.075, 0.085, soffitD + 0.02, 'woodDark', rx, eaveBotY - 0.055, s * (EXT.z1 + WALL_T / 2 + soffitD / 2), { cast: false }));
      }
    }
    // 东西山墙出檐斜封檐板（外移至屋面外侧 6mm 且屋脊处退让 4cm）+ 山墙斜向暖木檐底板
    const gableSoffitW = overhangX - WALL_T / 2 - 0.02;
    const pitchRad = THREE.MathUtils.degToRad(ROOF_PITCH);
    for (const gx of [-1, 1]) {
      const barge = box(0.072, 0.26, L - 0.04, 'fascia', 0, 0, 0);
      barge.position.set(gx * (W / 2 + 0.044), ridgeY - (halfD / 2) * tan - 0.015, (s * (halfD + 0.02)) / 2);
      barge.rotation.x = s * pitchRad;
      group.add(barge);
      // 紧贴屋面出挑底侧的斜向暖木檐底板（法向微退 12cm 位于屋面板底侧，零共面）
      if (gableSoffitW > 0.05) {
        const gSoffit = box(gableSoffitW, 0.028, L - 0.08, 'woodLight', 0, 0, 0, { cast: false });
        gSoffit.position.set(
          gx * (EXT.x1 + WALL_T / 2 + gableSoffitW / 2 + 0.008),
          ridgeY - (halfD / 2) * tan - 0.118 / cosPitch,
          (s * (halfD - 0.02)) / 2,
        );
        gSoffit.rotation.x = s * pitchRad;
        group.add(gSoffit);
      }
    }
  }
  // 山墙（东西两侧三角形墙 + 连通檐口石材线脚 + 深灰金属百叶通风窗 + 斜向装饰木撑构架）
  for (const x of [EXT.x0, EXT.x1]) {
    const gx = x > 0 ? 1 : -1;
    const faceX = x + gx * (WALL_T / 2);
    const shape = new THREE.Shape([new THREE.Vector2(EXT.z0 - 0.1, 0), new THREE.Vector2(EXT.z1 + 0.1, 0), new THREE.Vector2(0, ridgeY - EAVE_Y - 0.05)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: WALL_T, bevelEnabled: false });
    geo.rotateY(Math.PI / 2); // 形状转到 yz 平面（三角形左右对称，方向不影响）
    const m = new THREE.Mesh(geo, mat('wallRender'));
    m.position.set(x - WALL_T / 2, EAVE_Y, 0);
    projectUV(m, () => tileOf(mat('wallRender')));
    m.castShadow = m.receiveShadow = true;
    group.add(m);

    // 1. 山墙底部连通檐口石材线脚 + 深灰金属滴水顶帽（与南北水平挑檐底板 y = eaveBotY 严格齐平衔接）
    const corniceY = eaveBotY - 0.01; // 6.10m
    const corniceLen = EXT.z1 - EXT.z0 + WALL_T + 0.12;
    group.add(box(0.098, 0.145, corniceLen, 'extTrim', faceX + gx * 0.045, corniceY, 0));
    group.add(box(0.118, 0.028, corniceLen + 0.04, 'darkMetal', faceX + gx * 0.055, corniceY + 0.147, 0, { cast: false }));
    group.add(box(0.032, 0.018, corniceLen + 0.02, 'darkMetal', faceX + gx * 0.088, corniceY - 0.018, 0, { cast: false }));

    // 2. 山墙中央深灰金属百叶通风窗（暖石细窗套 + 顶披水帽 + 暗腔底板 + 7 片斜向金属百叶 + 中竖挺）
    const ventW = 1.32, ventH = 0.82, ventY = EAVE_Y + 0.62;
    const vFrame = 0.064;
    // 外石材框四边严格分段无重叠
    group.add(box(0.048, vFrame, ventW + vFrame * 2, 'extTrim', faceX + gx * 0.020, ventY + ventH, 0, { cast: false }));
    group.add(box(0.068, 0.024, ventW + vFrame * 2 + 0.06, 'darkMetal', faceX + gx * 0.030, ventY + ventH + vFrame + 0.001, 0, { cast: false }));
    group.add(box(0.062, 0.052, ventW + vFrame * 2 + 0.05, 'stone', faceX + gx * 0.027, ventY - 0.052, 0, { cast: false }));
    for (const sz of [-1, 1]) {
      group.add(box(0.042, ventH, vFrame, 'extTrim', faceX + gx * 0.017, ventY, sz * (ventW / 2 + vFrame / 2), { cast: false }));
    }
    // 暗腔背板与深灰金属内框
    group.add(box(0.014, ventH - 0.01, ventW - 0.01, 'blackPlastic', faceX + gx * 0.008, ventY + 0.005, 0, { cast: false }));
    group.add(box(0.034, 0.036, ventW, 'frame', faceX + gx * 0.018, ventY + ventH - 0.036, 0, { cast: false }));
    group.add(box(0.034, 0.036, ventW, 'frame', faceX + gx * 0.018, ventY, 0, { cast: false }));
    for (const sz of [-1, 1]) {
      group.add(box(0.034, ventH - 0.072, 0.036, 'frame', faceX + gx * 0.018, ventY + 0.036, sz * (ventW / 2 - 0.018), { cast: false }));
    }
    // 中央竖向分隔挺 + 7 片斜向防雨百叶
    group.add(box(0.032, ventH - 0.072, 0.034, 'darkMetal', faceX + gx * 0.020, ventY + 0.036, 0, { cast: false }));
    const louverCount = 7;
    const louverSpan = ventH - 0.14;
    for (let li = 0; li < louverCount; li++) {
      const ly = ventY + 0.07 + (li / (louverCount - 1)) * louverSpan;
      const blade = box(0.036, 0.012, ventW - 0.08, 'darkMetal', 0, 0, 0, { cast: false });
      blade.position.set(faceX + gx * 0.022, ly, 0);
      blade.rotation.z = -gx * 0.48;
      group.add(blade);
    }

    // 3. 山墙挑檐下装饰木构桁架（胡桃木水平系梁 + 顶立柱 + 45° 对称斜向木撑 + 檐角挑檐斜撑）
    const trussX = faceX + gx * 0.155;
    const collarY = 8.06;
    // 水平装饰系梁（两端退至斜屋面底以内，零穿顶）
    group.add(box(0.085, 0.095, 2.52, 'woodDark', trussX, collarY, 0));
    // 顶部垂立王柱（King Post）
    group.add(box(0.082, 0.72, 0.095, 'woodDark', trussX, collarY + 0.095, 0));
    // 两侧对称 45° 斜向装饰木撑（从系梁中心斜向撑托屋檐）
    for (const sz of [-1, 1]) {
      const p0 = new THREE.Vector3(trussX, collarY + 0.10, sz * 0.08);
      const p1 = new THREE.Vector3(trussX, collarY + 0.52, sz * 0.78);
      const dv = p1.clone().sub(p0);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.072, dv.length(), 0.076), mat('woodDark'));
      strut.position.copy(p0).addScaledVector(dv, 0.5);
      strut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv.clone().normalize());
      strut.castShadow = true;
      group.add(strut);
    }
    // 山墙左右檐口外挑装饰牛腿木撑（稳坐于石材檐口顶帽之上，上沿紧贴斜向暖木檐底板，零穿插零悬缝）
    const soffitBotAt = (absZ: number) => ridgeY - (absZ + 0.01) * tan - 0.118 / cosPitch;
    const corbelBaseY = corniceY + 0.176; // 檐口深灰金属顶帽上沿 + 1mm 零共面
    for (const sz of [-1, 1]) {
      const cz = sz * 4.55;
      const corbelTopY = soffitBotAt(Math.abs(cz) - 0.041) + 0.008;
      const postH = corbelTopY - corbelBaseY;
      // 1. 贴墙竖向木柱（y ∈ [corbelBaseY, corbelTopY]）
      group.add(box(0.076, postH, 0.082, 'woodDark', faceX + gx * 0.038, corbelBaseY, cz));
      // 2. 顶部水平挑臂（紧抵竖柱外侧，上沿无缝嵌入斜向暖木檐底板、下沿干净水平）
      group.add(box(0.300, 0.076, 0.082, 'woodDark', faceX + gx * 0.226, corbelTopY - 0.076, cz));
      // 3. 45° 斜向牛腿木撑（Z 向微收 10mm 避让竖柱与挑臂侧面共面闪烁，两端可靠锚入竖柱与挑臂）
      const p0 = new THREE.Vector3(faceX + gx * 0.052, corbelBaseY + 0.095, cz);
      const p1 = new THREE.Vector3(faceX + gx * 0.320, corbelTopY - 0.042, cz);
      const dv = p1.clone().sub(p0);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.068, dv.length(), 0.072), mat('woodDark'));
      brace.position.copy(p0).addScaledVector(dv, 0.5);
      brace.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dv.clone().normalize());
      brace.castShadow = true;
      group.add(brace);
    }
  }
  // 檐沟（沿南北檐口）和四角落水管（含顶部引水弯头、沿墙立管、多道金属抱箍与底部排水弯头）
  const gutterY = EAVE_Y - overhangZ * tan + 0.02;
  const gutters: THREE.Mesh[] = [];
  for (const s of [1, -1]) {
    const gut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, W, 12, 1, false, 0, Math.PI), mat('darkMetal'));
    gut.rotation.z = Math.PI / 2;
    gut.rotation.y = s > 0 ? 0 : Math.PI;
    gut.position.set(0, gutterY, s * (halfD + 0.05));
    group.add(gut);
    gutters.push(gut);
  }
  const downpipes: { x: number; z: number; top: number }[] = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const gutX = sx * (EXT.x1 + 0.24);
    const gutZ = sz * (halfD + 0.05);
    // 贴合新莱姆石角柱外缘再留 2.5cm 净距，避免立管与角柱穿插
    const wallX = sx * (EXT.x1 + 0.19);
    const wallZ = sz * (EXT.z1 + 0.19);
    const elbowTopY = gutterY - 0.06;
    const elbowBotY = gutterY - 0.56;
    // 顶部漏斗集水口
    group.add(cylinder(0.085, 0.055, 0.14, 'darkMetal', gutX, elbowTopY - 0.1, gutZ, 10));
    // 顶部斜接引水弯头（从檐沟收进贴紧墙角）
    const dx = wallX - gutX, dy = elbowBotY - elbowTopY, dz = wallZ - gutZ;
    const elbowLen = Math.hypot(dx, dy, dz);
    const elbow = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, elbowLen, 10), mat('darkMetal'));
    elbow.position.set((gutX + wallX) / 2, (elbowTopY + elbowBotY) / 2, (gutZ + wallZ) / 2);
    elbow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz).normalize());
    group.add(elbow);
    // 垂直主立管
    group.add(cylinder(0.05, 0.05, elbowBotY - 0.12, 'darkMetal', wallX, 0.12, wallZ, 10));
    // 沿墙固定金属抱箍与支座
    for (const cy of [0.75, 2.0, 3.25, 4.5, 5.45]) {
      if (cy >= elbowBotY - 0.15) continue;
      group.add(cylinder(0.064, 0.064, 0.036, 'darkMetal', wallX, cy, wallZ, 10));
      group.add(box(0.05, 0.03, 0.09, 'darkMetal', wallX, cy + 0.003, wallZ - sz * 0.06, { cast: false }));
    }
    // 底部 45° 排水弯头（导水远离建筑勒脚）
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.052, 0.24, 10), mat('darkMetal'));
    spout.position.set(wallX, 0.08, wallZ + sz * 0.08);
    spout.rotation.x = sz * (Math.PI / 3);
    group.add(spout);
    downpipes.push({ x: wallX, z: wallZ, top: gutterY });
  }
  setInfo(gutters[0], { name: '檐沟与落水管', category: '绿色低碳', func: '收集屋面雨水，经落水管、初期弃流过滤器进入地下雨水蓄水池' });
  return { group, slopes, ridgeY, halfD, tan, gutterY, downpipes, W };
}

// ---------------- 门窗 ----------------
function toWorld(alongX: boolean, c: number, s: number, n: number, y: number) {
  return alongX ? new THREE.Vector3(s, y, c + n) : new THREE.Vector3(c + n, y, s);
}

interface MutableHouseOpening extends Omit<HouseOpening, 'op'> {
  readonly op: WallOpening;
  readonly alongX: boolean;
  readonly wallC: number;
  sash?: THREE.Group;
  closedX?: number;
  openX?: number;
  target?: number;
  pivot?: THREE.Group;
  openAngle?: number;
  glow?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

function buildOpening(wd: WallDef, op: WallOpening, alongX: boolean, c: number, fy: number, windowGlowTex: THREE.CanvasTexture): MutableHouseOpening {
  const group = new THREE.Group();
  const w = op.b - op.a, h = op.top - op.bottom, mid = (op.a + op.b) / 2;
  const frameT = 0.06;
  group.position.copy(toWorld(alongX, c, mid, 0, fy + op.bottom));
  if (!alongX) group.rotation.y = -Math.PI / 2;
  group.name = op.id;
  const ext = !!wd.exterior;
  // 外墙朝外的一侧在局部坐标中是 +z 还是 -z
  const outSign = ext ? ((wd.exterior === '+z' || wd.exterior === '-x') ? 1 : -1) : 0;

  const frame = mat('frame');
  // 外墙门窗窗框向室内侧内退 3.2cm，且相对洞口内收 3mm、竖挺夹在上下横框之间，彻底根除窗框四角与墙洞共面闪烁
  const frameDepth = ext && (op.kind === 'window' || op.kind === 'slide') ? WALL_T - 0.055 : WALL_T + 0.02;
  const frameZ = ext && (op.kind === 'window' || op.kind === 'slide') ? -outSign * 0.032 : 0;
  const fr = (fw: number, fh: number, x: number, y: number) => {
    const m = box(fw, fh, frameDepth, frame, x, y, frameZ);
    m.castShadow = ext;
    group.add(m);
  };
  const fInset = 0.003;
  const fW = w - fInset * 2;
  const fY0 = op.bottom > 0 ? fInset : 0.002;
  const fY1 = h - fInset;
  const jambY0 = op.bottom > 0 ? fY0 + frameT : fY0;
  const jambH = Math.max(0.05, fY1 - frameT - jambY0);
  fr(fW, frameT, 0, fY1 - frameT);
  if (op.bottom > 0) fr(fW, frameT, 0, fY0);
  fr(frameT, jambH, -fW / 2 + frameT / 2, jambY0);
  fr(frameT, jambH, fW / 2 - frameT / 2, jambY0);

  // 外墙门窗精装细框窗套（收窄去大白框：8.8cm 暖莱姆石细框 + 深灰/香槟金属披水顶帽 + 阴影滴水槽，零共面闪烁）
  if (ext) {
    const tw = 0.088;
    // 上窗套暖石细额 + 微挑防雨眉线 + 深灰金属披水顶帽 + 香槟金前缘饰条 + 底部阴影滴水槽
    group.add(box(w + tw * 2, 0.092, 0.058, 'extTrim', 0, h + 0.001, outSign * (WALL_T / 2 + 0.025)));
    group.add(box(w + tw * 2 + 0.088, 0.036, 0.096, 'extTrim', 0, h + 0.094, outSign * (WALL_T / 2 + 0.044)));
    group.add(box(w + tw * 2 + 0.108, 0.022, 0.108, 'darkMetal', 0, h + 0.131, outSign * (WALL_T / 2 + 0.050), { cast: false }));
    group.add(box(w + tw * 2 + 0.112, 0.008, 0.012, 'champagneMetal', 0, h + 0.138, outSign * (WALL_T / 2 + 0.102), { cast: false }));
    group.add(box(w + tw * 2 + 0.068, 0.012, 0.022, 'darkMetal', 0, h + 0.081, outSign * (WALL_T / 2 + 0.078), { cast: false }));
    // 左右竖向细石材窗套：窗底止于石材外窗台上沿(-0.005)，一层落地门底止于花岗岩勒脚顶沿(0.452)
    const sideY0 = op.bottom > 0 ? -0.005 : (wd.floor === 0 ? 0.452 : 0.002);
    const sideH = Math.max(0.1, h - sideY0);
    const sideTz = outSign * (WALL_T / 2 + 0.020);
    group.add(box(tw, sideH, 0.048, 'extTrim', -w / 2 - tw / 2, sideY0, sideTz));
    group.add(box(tw, sideH, 0.048, 'extTrim', w / 2 + tw / 2, sideY0, sideTz));
    if (op.bottom > 0) {
      // 外窗台暖石板严格位于外墙外侧（不与室内大理石窗台重叠），配底部阴影滴水沿
      group.add(box(w + tw * 2 + 0.084, 0.058, 0.145, 'stone', 0, -0.064, outSign * (WALL_T / 2 + 0.068)));
      group.add(box(w + tw * 2 + 0.096, 0.018, 0.026, 'darkMetal', 0, -0.082, outSign * (WALL_T / 2 + 0.128), { cast: false }));
    }
    if (op.kind === 'window' || op.kind === 'slide') {
      // 深窗洞内退断桥铝副框收口压线（四条边严格互不重叠，相对主框内收 2mm）
      const rz = outSign * (WALL_T / 2 - 0.052);
      const subT = 0.026;
      const innerW = fW - frameT * 2 - 0.004;
      const topBarY = fY1 - frameT - subT - 0.002;
      const botBarY = op.bottom > 0 ? fY0 + frameT + 0.002 : fY0 + 0.002;
      const subSideY0 = op.bottom > 0 ? botBarY + subT : botBarY;
      const subSideH = Math.max(0.05, topBarY - subSideY0);
      group.add(box(innerW, subT, 0.034, 'darkMetal', 0, topBarY, rz, { cast: false }));
      if (op.bottom > 0) group.add(box(innerW, subT, 0.034, 'darkMetal', 0, botBarY, rz, { cast: false }));
      group.add(box(subT, subSideH, 0.034, 'darkMetal', -innerW / 2 + subT / 2, subSideY0, rz, { cast: false }));
      group.add(box(subT, subSideH, 0.034, 'darkMetal', innerW / 2 - subT / 2, subSideY0, rz, { cast: false }));
    }
  }
  // 室内门洞两侧门套（背面微嵌墙面 4mm、正面高出踢脚线 5mm 避免与踢脚线共面，顶横套略厚 4mm 与竖套错层零共面）
  if (!ext || op.kind === 'door') {
    for (const sgn of ext ? [-outSign] : [1, -1]) {
      const sideTz = sgn * (WALL_T / 2 + 0.010);
      const topTz = sgn * (WALL_T / 2 + 0.012);
      group.add(box(0.07, h, 0.028, 'trim', -w / 2 - 0.035, 0.002, sideTz, { cast: false }));
      group.add(box(0.07, h, 0.028, 'trim', w / 2 + 0.035, 0.002, sideTz, { cast: false }));
      group.add(box(w + 0.14, 0.07, 0.032, 'trim', 0, h + 0.002, topTz, { cast: false }));
    }
  }

  const result: MutableHouseOpening = {
    group, op, isOpen: false, alongX, wallC: c, width: w, floor: wd.floor, exterior: ext,
    t: 0, setOpen: () => {}, update: () => {},
  };

  if (op.kind === 'window' || op.kind === 'slide') {
    const pw = (w - 2 * frameT) / 2 + 0.026;
    const y0 = op.bottom > 0 ? fY0 + frameT + 0.003 : fY0 + 0.003;
    const ph = Math.max(0.1, (fY1 - frameT - 0.003) - y0);
    const makeSash = () => {
      const s = new THREE.Group();
      const g = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.08, ph - 0.08), mat('glass'));
      g.position.y = ph / 2; g.renderOrder = 2;
      s.add(g);
      // 窗扇上下横挺与左右竖挺严格分段衔接（零四角共面闪烁）
      const railH = 0.04;
      const bar = (bw: number, bh: number, x: number, y: number, z = 0) => { const m = box(bw, bh, 0.046, frame, x, y, z); m.castShadow = false; s.add(m); };
      bar(pw, railH, 0, 0);
      bar(pw, railH, 0, ph - railH);
      bar(railH, ph - railH * 2, -pw / 2 + railH / 2, railH);
      bar(railH, ph - railH * 2, pw / 2 - railH / 2, railH);
      if (op.kind === 'slide') bar(0.028, 0.25, pw / 2 - 0.08, ph / 2 - 0.12, 0.006);
      return s;
    };
    const sashZ = ext ? -outSign * 0.042 : 0;
    const fixed = makeSash(); fixed.position.set(-pw / 2 + 0.026 + frameT / 2, y0, sashZ - 0.028);
    const moving = makeSash(); moving.position.set(pw / 2 - 0.026 - frameT / 2, y0, sashZ + 0.028);
    moving.userData.dynamic = true; // 会滑动的窗扇，不合并进父窗框，但内部同材质构件可刚体合批
    moving.userData.rigidDynamic = true;
    group.add(fixed, moving);
    const closedX = moving.position.x;
    const openX = moving.position.x - pw + 0.08;
    const defaultOpen = op.id === 'door-balcony';
    result.sash = moving;
    result.closedX = closedX;
    result.openX = openX;
    result.target = defaultOpen ? 1 : 0;
    result.t = result.target;
    result.isOpen = defaultOpen;
    moving.position.x = THREE.MathUtils.lerp(closedX, openX, result.t);
    result.setOpen = (open: boolean) => { result.isOpen = open; result.target = open ? 1 : 0; };
    // 室内大理石窗台板：严格收在室内侧且顶面微高出洞口底边 5mm，与外窗台石材及窗框底挺彻底分离零共面
    if (op.bottom > 0) {
      const innerSign = ext ? -outSign : 1;
      const sillD = ext ? WALL_T / 2 + 0.046 : WALL_T + 0.08;
      const sillZ = ext ? innerSign * (WALL_T / 4 + 0.028) : 0;
      group.add(box(w + 0.09, 0.032, sillD, 'marble', 0, -0.027, sillZ));
    }
    // 夜间窗户透光：外墙窗户内侧放一块只朝外的暖色渐变发光面，房间开灯且黄昏/天黑时从室外看窗户自然透暖
    if (ext) {
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(w - 0.16, h - 0.16),
        new THREE.MeshBasicMaterial({ map: windowGlowTex, color: 0xffd9a0, transparent: true, opacity: 0, depthWrite: false, toneMapped: true }),
      );
      glow.position.set(0, h / 2, outSign * 0.07); // 在玻璃外侧一点点，避免被深色玻璃压暗
      if (outSign < 0) glow.rotation.y = Math.PI;
      glow.userData.noPick = true; glow.userData.dynamic = true;
      glow.renderOrder = 3;
      group.add(glow);
      result.glow = glow;
    }
    const names: Record<string, string> = { 'door-living': '客厅落地推拉门', 'door-balcony': '阳台推拉门' };
    setInfo(group, {
      name: names[op.id] ?? '断桥铝合金推拉窗',
      category: op.kind === 'slide' ? '门窗' : '门窗 / 安全',
      func: op.kind === 'slide' ? '双层中空 Low-E 玻璃推拉门，隔热、隔声' : '双层中空 Low-E 玻璃，气密性 6 级；开启扇设限位器（开启 ≤ 10cm 时锁定），防止儿童坠落；窗磁传感器监测开关状态',
      room: op.room, maintain: '密封条检查：2026-04 正常',
      data: op.kind === 'slide'
        ? { 门宽: w.toFixed(1) + ' m', 状态: result.isOpen ? '开启' : '关闭' }
        : { 窗宽: w.toFixed(1) + ' m', 状态: result.isOpen ? '开启' : '关闭', 安全状态: '限位器正常' },
      controls: [{ type: 'toggle', label: op.kind === 'slide' ? '开/关门' : '开关窗', get: () => result.isOpen, set: (v: boolean) => result.setOpen(v) }],
    });
    result.update = (dt: number) => {
      const target = result.target ?? 0;
      result.t += Math.sign(target - result.t) * Math.min(Math.abs(target - result.t), dt * 1.5);
      moving.position.x = THREE.MathUtils.lerp(closedX, openX, result.t);
      if (group.userData.info) group.userData.info.data.状态 = result.isOpen ? '开启' : '关闭';
    };
  } else if (op.kind === 'door') {
    const dw = w - 2 * frameT, dh = h - frameT;
    const hingeX = op.hinge === 'a' ? -w / 2 + frameT : w / 2 - frameT;
    const pivot = new THREE.Group();
    pivot.position.set(hingeX, 0, 0);
    pivot.userData.dynamic = true; // 会转动的门扇，内部静态装饰线与把手可刚体合批
    pivot.userData.rigidDynamic = true;
    const dir = op.hinge === 'a' ? 1 : -1;
    const leafMat = op.fireDoor ? mat('darkMetal') : ext ? mat('woodDark') : mat('woodWhite');
    pivot.add(box(dw, dh, 0.05, leafMat, dir * dw / 2, 0.01, 0));
    // 门板装饰线（室内门）
    if (!op.fireDoor) for (const zz of [0.027, -0.027]) {
      pivot.add(box(dw - 0.2, 0.012, 0.004, 'trim', dir * dw / 2, 0.55, zz, { cast: false }));
      pivot.add(box(dw - 0.2, 0.012, 0.004, 'trim', dir * dw / 2, 1.7, zz, { cast: false }));
    }
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.14, 8), mat('metal'));
    handle.rotation.z = Math.PI / 2;
    handle.position.set(dir * (dw - 0.1), 1.0, 0.05);
    pivot.add(handle);
    const handle2 = handle.clone(); handle2.position.z = -0.05; pivot.add(handle2);
    if (op.fireDoor) pivot.add(box(0.5, 0.12, 0.052, 'red', dir * dw / 2, 1.6, 0));
    group.add(pivot);
    const openAngle = dir * (op.swing ?? 1) * THREE.MathUtils.degToRad(85);
    result.pivot = pivot;
    result.openAngle = openAngle;
    result.t = ext ? 0 : 1; result.target = result.t; result.isOpen = !ext;
    result.setOpen = (open: boolean) => { result.isOpen = open; result.target = open ? 1 : 0; };
    result.update = (dt: number) => {
      const target = result.target ?? 0;
      result.t += Math.sign(target - result.t) * Math.min(Math.abs(target - result.t), dt * 1.2);
      pivot.rotation.y = openAngle * result.t;
      if (group.userData.info) group.userData.info.data.状态 = result.isOpen ? '开启' : '关闭';
    };
    result.update(0);
    const doorNames: Record<string, string> = { 'door-entry': '入户门（智能门锁）', 'door-back': '后门（安全出口）', 'door-kitchen': '厨房防火门（常开式）' };
    setInfo(group, {
      name: doorNames[op.id] ?? '室内门（无障碍宽门洞）',
      category: op.fireDoor ? '消防设施' : op.exit ? '门窗 / 安全出口' : '门窗',
      func: op.fireDoor ? '乙级防火门，平时常开，火灾时由消防联动自动关闭，阻止烟火蔓延' : op.exit ? '安全出口，净宽 ≥ 0.9 m，向外开启' : '净宽 0.9 m 以上，满足轮椅通行；无门槛',
      room: op.room, maintain: op.fireDoor ? '闭门器、释放器检测：2026-08 正常' : '五金件检查：正常',
      data: { 门宽: w.toFixed(2) + ' m', 状态: result.isOpen ? '开启' : '关闭' },
      controls: [{ type: 'toggle', label: '开/关门', get: () => result.isOpen, set: (v: boolean) => result.setOpen(v) }],
    });
  } else {
    // 敞开门洞：只有门套
    result.update = () => {};
    result.setOpen = () => {};
  }
  return result;
}
