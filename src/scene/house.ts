// 房屋主体（两层）：地面与楼板、墙体（自动开门窗洞、踢脚线、勒脚、窗套）、门窗、楼梯、电梯井、阳台、坡屋顶、檐沟与落水管。
import * as THREE from 'three';
import { ROOMS, WALLS, WALL_T, EXT, FLOORS, FLOOR_H, SLAB_T, EAVE_Y, ROOF_PITCH, STAIR, ELEVATOR, roomAt, requireRoom, openingById, type WallDef, type WallOpening, type WallSide } from './layout.js';
import { mat, matAo, box, cylinder, setInfo, tileOf } from './common.js';
import { bakeMeshIndoorAo, subdivideToMaxEdge } from './indoorAo.js';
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

export function buildHouse(nav?: NavWorld) {
  const root = new THREE.Group();
  root.name = 'house';
  const walls = new THREE.Group(); walls.name = 'walls';
  const floors = new THREE.Group(); floors.name = 'floors';
  const openingsGroup = new THREE.Group(); openingsGroup.name = 'openings';
  const details = new THREE.Group(); details.name = 'details';
  root.add(walls, floors, openingsGroup, details);
  const windows: Record<string, HouseOpening> = {}, doors: Record<string, HouseOpening> = {};
  const windowGlowTex = createWindowGlowTexture();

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
    if (isIndoor) bakeMeshIndoorAo(mesh, r.floor, r);
    mesh.receiveShadow = true;
    mesh.userData.room = r.id;
    setInfo(mesh, { name: r.name + '地面', category: '地面', room: r.id, func: r.fl === 'bathTile' ? '防滑地砖，与相邻房间无高差，便于轮椅通行' : '同层地面无门槛、无高差，便于轮椅和助行器通行', maintain: '地面平整，无破损' });
    floors.add(mesh);

    // 室内吊顶底面（法线严格朝下 -y，带房间四周阴角静态 AO，剖切高度以上自动隐藏）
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
      const ceilMesh = new THREE.Mesh(ceilGeo, matAo('ceiling'));
      ceilMesh.position.y = y0 + FLOOR_H - SLAB_T - 0.006;
      const cpos = ceilGeo.attributes.position, cuv = ceilGeo.attributes.uv;
      for (let i = 0; i < cpos.count; i++) cuv.setXY(i, cpos.getX(i), cpos.getZ(i));
      cuv.needsUpdate = true;
      bakeMeshIndoorAo(ceilMesh, r.floor, r);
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
    const geo = new THREE.ExtrudeGeometry(slabShape(withHoles), { depth: SLAB_T, bevelEnabled: false });
    geo.rotateX(Math.PI / 2); // 挤出方向 +z → 世界 -y；形状 y → 世界 z
    const m = new THREE.Mesh(geo, [mat('ceiling'), mat('concrete')]);
    m.position.y = y + SLAB_T; // 顶面在 y + SLAB_T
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
  WALLS.forEach((wd, index) => {
    const alongX = wd.z1 === wd.z2;
    const isExt = !!wd.exterior;
    const fy = FLOORS[wd.floor].y;
    let a0 = alongX ? Math.min(wd.x1, wd.x2) : Math.min(wd.z1, wd.z2);
    let a1 = alongX ? Math.max(wd.x1, wd.x2) : Math.max(wd.z1, wd.z2);
    if (isExt && alongX) { a0 -= WALL_T / 2; a1 += WALL_T / 2; }
    if (isExt && !alongX) { a0 += WALL_T / 2; a1 -= WALL_T / 2; }
    if (wd.extendStart) a0 -= WALL_T / 2;
    const H = FLOOR_H - (index % 16) * 0.0007; // 高度差一点点，避免墙顶重叠处闪烁
    const c = alongX ? wd.z1 : wd.x1;

    // 按本层房间分界线自动切分连续墙段，保证每个房间的壁纸/墙砖严格停在房间转角内侧、绝不串色到隔壁房间
    const splitCoords = [...new Set(
      ROOMS.filter((r) => r.floor === wd.floor).flatMap((r) => (alongX ? [r.x0, r.x1] : [r.z0, r.z1])),
    )].sort((p, q) => p - q);

    const addOne = (s0: number, s1: number, y0: number, y1: number) => {
      if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return;
      const [x0, x1, z0, z1] = alongX ? [s0, s1, c - WALL_T / 2, c + WALL_T / 2] : [c - WALL_T / 2, c + WALL_T / 2, s0, s1];
      const piece = wallPiece(x0, x1, fy + y0, fy + y1, z0, z1, wd.floor);
      piece.userData.wall = wd.id;
      wallGroup(wd.floor, isExt).add(piece);
      if (y0 < 0.5) {
        nav?.blockRect(wd.floor, x0, x1, z0, z1);
        addSkirting(details, x0, x1, z0, z1, fy, wd.floor, alongX);
        if (isExt && wd.floor === 0) addPlinth(details, x0, x1, z0, z1, wd.exterior);
      }
      if (y1 >= FLOOR_H - SLAB_T - 0.1) {
        addCrownMolding(details, x0, x1, z0, z1, fy, wd.floor, alongX);
      }
    };

    const add = (s0: number, s1: number, y0: number, y1: number) => {
      if (s1 - s0 < 0.005 || y1 - y0 < 0.005) return;
      const cuts = splitCoords.filter((v) => v > s0 + 0.02 && v < s1 - 0.02);
      let prev = s0;
      for (const v of cuts) {
        addOne(prev, v, y0, y1);
        prev = v;
      }
      addOne(prev, s1, y0, y1);
    };

    const ops = [...wd.openings].sort((p, q) => p.a - q.a);
    let cur = a0;
    for (const op of ops) {
      add(cur, op.a, 0, H);
      add(op.a, op.b, 0, op.bottom);
      add(op.a, op.b, op.top, H);
      cur = op.b;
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
    add(cur, a1, 0, H);
  });

  // 一、二层之间的外墙腰线
  const band = (w: number, d: number, x: number, z: number) => details.add(box(w, 0.2, d, 'trim', x, FLOOR_H - 0.12, z, { cast: false }));
  band(EXT.x1 - EXT.x0 + 0.36, 0.08, 0, EXT.z0 - 0.14);
  band(EXT.x1 - EXT.x0 + 0.36, 0.08, 0, EXT.z1 + 0.14);
  band(0.08, EXT.z1 - EXT.z0 + 0.2, EXT.x0 - 0.14, 0);
  band(0.08, EXT.z1 - EXT.z0 + 0.2, EXT.x1 + 0.14, 0);

  // ---------------- 楼梯、电梯井、阳台 ----------------
  const stairs = buildStairs(details, nav);
  const elevator = buildElevatorShaft(details, nav);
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

  // 二层外墙开口处（非洞口）都已生成；最后统计各层阻挡
  blockOutsideSecondFloor(nav);

  return { root, walls, floors, roof: roof.group, roofParts: roof, openingsGroup, details, openings: new HouseOpenings(doors, windows), stairs, elevator, topSlab };
}

/** 创建一块实心墙体（轴对齐）：室内侧面自动细分并烘入静态顶点色 AO，外墙外侧保持纯净共享材质 */
function wallPiece(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, floor: number) {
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
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, segX, segY, segZ), mats);
  mesh.position.set(cx, cy, cz);
  projectUV(mesh, (g) => tileOf(mats[g]));
  bakeMeshIndoorAo(mesh, floor);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

// 踢脚线：沿墙体底部、朝向室内的两个侧面各贴一条 8cm 高带二阶倒角顶沿的实木踢脚线
function addSkirting(group: THREE.Group, x0: number, x1: number, z0: number, z1: number, fy: number, floor: number, alongX: boolean) {
  const hgt = 0.08, t = 0.013, capH = 0.012, capT = 0.007;
  if (alongX) {
    for (const [z, s] of [[z0 - t / 2, -1], [z1 + t / 2, 1]]) {
      const r = roomAt((x0 + x1) / 2, z + s * 0.2, floor);
      if (r && !r.outdoor) {
        const cx = (x0 + x1) / 2, len = x1 - x0;
        group.add(box(len, hgt, t, 'skirting', cx, fy + 0.012, z, { cast: false }));
        group.add(box(len, capH, capT, 'skirting', cx, fy + 0.012 + hgt, (s > 0 ? z1 + capT / 2 : z0 - capT / 2), { cast: false }));
      }
    }
  } else {
    for (const [x, s] of [[x0 - t / 2, -1], [x1 + t / 2, 1]]) {
      const r = roomAt(x + s * 0.2, (z0 + z1) / 2, floor);
      if (r && !r.outdoor) {
        const cz = (z0 + z1) / 2, len = z1 - z0;
        group.add(box(t, hgt, len, 'skirting', x, fy + 0.012, cz, { cast: false }));
        group.add(box(capT, capH, len, 'skirting', (s > 0 ? x1 + capT / 2 : x0 - capT / 2), fy + 0.012 + hgt, cz, { cast: false }));
      }
    }
  }
}

// 室内石膏顶角线（双阶梯阴角线）：紧贴天花板下方（位于一层 2.952m / 二层 6.152m 以上，分层剖切时自动隐藏零毛刺）
function addCrownMolding(group: THREE.Group, x0: number, x1: number, z0: number, z1: number, fy: number, floor: number, alongX: boolean) {
  const ceilY = fy + FLOOR_H - SLAB_T;
  const h1 = 0.022, t1 = 0.038;
  const h2 = 0.022, t2 = 0.018;
  if (alongX) {
    const cx = (x0 + x1) / 2, len = x1 - x0;
    for (const [edgeZ, s] of [[z0, -1], [z1, 1]]) {
      const r = roomAt(cx, edgeZ + s * 0.2, floor);
      if (r && !r.outdoor) {
        group.add(box(len, h1, t1, 'trim', cx, ceilY - 0.026, edgeZ + s * (t1 / 2), { cast: false }));
        group.add(box(len, h2, t2, 'trim', cx, ceilY - 0.048, edgeZ + s * (t2 / 2), { cast: false }));
      }
    }
  } else {
    const cz = (z0 + z1) / 2, len = z1 - z0;
    for (const [edgeX, s] of [[x0, -1], [x1, 1]]) {
      const r = roomAt(edgeX + s * 0.2, cz, floor);
      if (r && !r.outdoor) {
        group.add(box(t1, h1, len, 'trim', edgeX + s * (t1 / 2), ceilY - 0.026, cz, { cast: false }));
        group.add(box(t2, h2, len, 'trim', edgeX + s * (t2 / 2), ceilY - 0.048, cz, { cast: false }));
      }
    }
  }
}

// 勒脚：一层外墙底部 0.45m 高的深色花岗岩，略凸出墙面
function addPlinth(group: THREE.Group, x0: number, x1: number, z0: number, z1: number, side: WallSide | undefined) {
  const h = 0.45, t = 0.04;
  if (side === '-z') group.add(box(x1 - x0, h, t, 'plinth', (x0 + x1) / 2, 0, z0 - t / 2, { cast: false }));
  if (side === '+z') group.add(box(x1 - x0, h, t, 'plinth', (x0 + x1) / 2, 0, z1 + t / 2, { cast: false }));
  if (side === '-x') group.add(box(t, h, z1 - z0, 'plinth', x0 - t / 2, 0, (z0 + z1) / 2, { cast: false }));
  if (side === '+x') group.add(box(t, h, z1 - z0, 'plinth', x1 + t / 2, 0, (z0 + z1) / 2, { cast: false }));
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
    // 第一跑：实心台阶 + 前缘拉丝金属防滑嵌条
    const z1 = zLow - i * run, z0 = z1 - run;
    const hTop = (i + 1) * rise;
    const f1Cx = (f1.x0 + f1.x1) / 2, f1W = f1.x1 - f1.x0;
    g.add(box(f1W, hTop, run, [riser, riser, tread, riser, riser, riser], f1Cx, 0, (z0 + z1) / 2));
    g.add(box(f1W - 0.06, 0.004, 0.022, 'darkMetal', f1Cx, hTop, z1 - 0.028, { cast: false }));
    // 第二跑：悬挑踏步板（从平台向南逐级升高）+ 前缘拉丝金属防滑嵌条
    const zz1 = zHigh + (i + 1) * run, zz0 = zz1 - run;
    const top2 = 1.6 + (i + 1) * rise;
    const f2Cx = (f2.x0 + f2.x1) / 2, f2W = f2.x1 - f2.x0;
    g.add(box(f2W, 0.06, run + 0.02, tread, f2Cx, top2 - 0.06, (zz0 + zz1) / 2));
    g.add(box(f2W - 0.06, 0.004, 0.022, 'darkMetal', f2Cx, top2, zz0 + 0.028, { cast: false }));
    g.add(box(f2W, rise - 0.06, 0.02, riser, f2Cx, top2 - rise, zz0 + 0.01));
  }
  // 第二跑下方的斜梁（钢板）
  const len = Math.hypot(zLow - zHigh, 1.6);
  const beam = box(f2.x1 - f2.x0, 0.12, len, 'frame', 0, 0, 0);
  beam.geometry.translate(0, -0.06, 0);
  beam.position.set((f2.x0 + f2.x1) / 2, 1.6 + 0.8 - 0.25, (zLow + zHigh) / 2);
  beam.rotation.x = -Math.atan2(1.6, zLow - zHigh); // 第二跑向南升高
  g.add(beam);
  // 休息平台
  g.add(box(f2.x1 - f1.x0, 0.2, landing.z1 - landing.z0, [riser, riser, tread, mat('ceiling'), riser, riser], (f1.x0 + f2.x1) / 2, 1.4, (landing.z0 + landing.z1) / 2));
  g.add(box(f2.x1 - f2.x0, 1.4, 0.15, 'concrete', (f2.x0 + f2.x1) / 2, 0, landing.z1 - 0.08)); // 平台下的支撑墙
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

// ---------------- 电梯井（玻璃井道） ----------------
function buildElevatorShaft(group: THREE.Group, nav?: NavWorld) {
  const e = ELEVATOR;
  const g = new THREE.Group();
  const h = EAVE_Y - 0.2;
  const w = e.x1 - e.x0, d = e.z1 - e.z0;
  // 四角立柱 + 玻璃围护（南面是门）
  for (const [x, z] of [[e.x0, e.z0], [e.x1, e.z0], [e.x0, e.z1], [e.x1, e.z1]]) g.add(box(0.08, h, 0.08, 'frame', x, 0, z));
  g.add(box(w, h, 0.02, 'glass', (e.x0 + e.x1) / 2, 0, e.z0, { cast: false }));
  g.add(box(0.02, h, d, 'glass', e.x0, 0, (e.z0 + e.z1) / 2, { cast: false }));
  for (const fy of [0, FLOOR_H]) {
    g.add(box(0.25, 2.3, 0.02, 'glass', e.x0 + 0.125, fy, e.z1, { cast: false }));
    g.add(box(0.25, 2.3, 0.02, 'glass', e.x1 - 0.125, fy, e.z1, { cast: false }));
    g.add(box(w, 0.2, 0.08, 'frame', (e.x0 + e.x1) / 2, fy + 2.3, e.z1));
  }
  group.add(g);
  nav?.blockRect(0, e.x0 - 0.05, e.x1 + 0.05, e.z0, e.z1);
  nav?.blockRect(1, e.x0 - 0.05, e.x1 + 0.05, e.z0, e.z1);
  return g;
}

// ---------------- 阳台 ----------------
function buildBalcony(group: THREE.Group, nav?: NavWorld) {
  const { x0, x1, z0, z1 } = requireRoom('balcony');
  group.add(box(x1 - x0, SLAB_T, z1 - z0, [mat('concrete'), mat('concrete'), mat('deck'), mat('ceiling'), mat('concrete'), mat('concrete')], (x0 + x1) / 2, FLOOR_H - SLAB_T, (z0 + z1) / 2));
  // 玻璃栏杆（高 1.1m）：底部金属导轨、不锈钢立柱/法兰底座/玻璃夹件、玻璃栏板、顶部扶手
  const rail = new THREE.Group();
  const addPost = (px: number, pz: number) => {
    rail.add(box(0.045, 1.05, 0.045, 'metal', px, FLOOR_H + 0.01, pz));
    rail.add(box(0.11, 0.024, 0.11, 'darkMetal', px, FLOOR_H, pz, { cast: false }));
    for (const cy of [FLOOR_H + 0.24, FLOOR_H + 0.88]) {
      rail.add(box(0.06, 0.055, 0.06, 'darkMetal', px, cy, pz, { cast: false }));
    }
  };
  const seg = (ax: number, az: number, bx: number, bz: number) => {
    const alongX = az === bz, L = alongX ? Math.abs(bx - ax) : Math.abs(bz - az);
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    rail.add(box(alongX ? L : 0.06, 1.0, alongX ? 0.02 : L, 'glass', cx, FLOOR_H + 0.05, cz, { cast: false }));
    rail.add(box(alongX ? L + 0.06 : 0.07, 0.06, alongX ? 0.07 : L + 0.06, 'metal', cx, FLOOR_H + 1.05, cz));
    rail.add(box(alongX ? L : 0.06, 0.05, alongX ? 0.06 : L, 'frame', cx, FLOOR_H, cz));
    const count = Math.max(2, Math.round(L / 1.4) + 1);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      addPost(THREE.MathUtils.lerp(ax, bx, t), THREE.MathUtils.lerp(az, bz, t));
    }
  };
  seg(x0 + 0.05, z1 - 0.05, x1 - 0.05, z1 - 0.05);
  seg(x0 + 0.05, z0, x0 + 0.05, z1 - 0.05);
  seg(x1 - 0.05, z0, x1 - 0.05, z1 - 0.05);
  setInfo(rail, { name: '阳台玻璃栏杆', category: '安全', func: '钢化夹胶玻璃栏板，配不锈钢立柱底座与双点夹件，栏杆高 1.1m（≥ 规范 1.05m），防止坠落', maintain: '玻璃与扶手固定件检查：2026-07 正常', data: { 高度: '1.10 m', 安全状态: '正常' } });
  group.add(rail);
  // 阳台下方立柱（兼作一层南侧门廊，配石材柱础与装饰柱帽）
  for (const x of [x0 + 0.15, x1 - 0.15]) {
    const colZ = z1 - 0.2;
    group.add(cylinder(0.1, 0.1, FLOOR_H - SLAB_T, 'trim', x, 0, colZ, 16));
    group.add(box(0.30, 0.14, 0.30, 'plinth', x, 0, colZ, { cast: false }));
    group.add(box(0.28, 0.08, 0.28, 'trim', x, FLOOR_H - SLAB_T - 0.08, colZ, { cast: false }));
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
    // 南北竖向封檐板
    group.add(box(W + 0.04, 0.22, 0.045, 'fascia', 0, eaveBotY - 0.01, s * (halfD + 0.01), { cast: false }));
    // 挑檐水平底板（遮盖檐下空隙）
    if (soffitD > 0.05) {
      group.add(box(W - 0.04, 0.04, soffitD + 0.04, 'fascia', 0, eaveBotY - 0.01, s * (EXT.z1 + WALL_T / 2 + soffitD / 2), { cast: false }));
    }
    // 东西山墙出檐斜封檐板
    for (const gx of [-1, 1]) {
      const barge = box(0.055, 0.23, L + 0.05, 'fascia', 0, 0, 0, { cast: false });
      barge.position.set(gx * (W / 2 + 0.015), ridgeY - (halfD / 2) * tan, (s * halfD) / 2);
      barge.rotation.x = s * THREE.MathUtils.degToRad(ROOF_PITCH);
      group.add(barge);
    }
  }
  // 山墙（东西两侧三角形墙）
  for (const x of [EXT.x0, EXT.x1]) {
    const shape = new THREE.Shape([new THREE.Vector2(EXT.z0 - 0.1, 0), new THREE.Vector2(EXT.z1 + 0.1, 0), new THREE.Vector2(0, ridgeY - EAVE_Y - 0.05)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: WALL_T, bevelEnabled: false });
    geo.rotateY(Math.PI / 2); // 形状转到 yz 平面（三角形左右对称，方向不影响）
    const m = new THREE.Mesh(geo, mat('wallRender'));
    m.position.set(x - WALL_T / 2, EAVE_Y, 0);
    projectUV(m, () => tileOf(mat('wallRender')));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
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
    const gutX = sx * (EXT.x1 + 0.22);
    const gutZ = sz * (halfD + 0.05);
    const wallX = sx * (EXT.x1 + 0.16);
    const wallZ = sz * (EXT.z1 + 0.16);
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
  const fr = (fw: number, fh: number, x: number, y: number) => { const m = box(fw, fh, WALL_T + 0.02, frame, x, y, 0); m.castShadow = false; group.add(m); };
  fr(w, frameT, 0, h - frameT);
  if (op.bottom > 0) fr(w, frameT, 0, 0);
  fr(frameT, h, -w / 2 + frameT / 2, 0);
  fr(frameT, h, w / 2 - frameT / 2, 0);

  // 外墙门窗的窗套（白色线脚 + 顶部防雨眉线 + 外窗台滴水沿 + 双层断桥铝凹槽压条）
  if (ext) {
    const tz = outSign * (WALL_T / 2 + 0.025), tw = 0.12;
    group.add(box(w + tw * 2, tw, 0.05, 'trim', 0, h, tz, { cast: false }));
    // 窗头挑出防雨眉线
    group.add(box(w + tw * 2 + 0.08, 0.036, 0.085, 'trim', 0, h + tw, outSign * (WALL_T / 2 + 0.042), { cast: false }));
    group.add(box(tw, h + (op.bottom > 0 ? tw : 0), 0.05, 'trim', -w / 2 - tw / 2, op.bottom > 0 ? -tw : 0, tz, { cast: false }));
    group.add(box(tw, h + (op.bottom > 0 ? tw : 0), 0.05, 'trim', w / 2 + tw / 2, op.bottom > 0 ? -tw : 0, tz, { cast: false }));
    if (op.bottom > 0) {
      group.add(box(w + tw * 2 + 0.06, 0.055, 0.145, 'trim', 0, -0.055, outSign * (WALL_T / 2 + 0.062)));
      // 外窗台前缘下挂滴水沿
      group.add(box(w + tw * 2 + 0.06, 0.024, 0.026, 'trim', 0, -0.079, outSign * (WALL_T / 2 + 0.122), { cast: false }));
    }
    if (op.kind === 'window' || op.kind === 'slide') {
      // 双层断桥铝外侧退台凹槽副框压线，增强外窗近景纵深层次
      const rz = outSign * (WALL_T / 2 - 0.018);
      const innerW = w - frameT * 2;
      const innerH = h - frameT * (op.bottom > 0 ? 2 : 1);
      const innerY = op.bottom > 0 ? frameT : 0;
      group.add(box(innerW, 0.024, 0.032, 'darkMetal', 0, h - frameT - 0.024, rz, { cast: false }));
      if (op.bottom > 0) group.add(box(innerW, 0.024, 0.032, 'darkMetal', 0, frameT, rz, { cast: false }));
      group.add(box(0.024, innerH, 0.032, 'darkMetal', -w / 2 + frameT + 0.012, innerY, rz, { cast: false }));
      group.add(box(0.024, innerH, 0.032, 'darkMetal', w / 2 - frameT - 0.012, innerY, rz, { cast: false }));
    }
  }
  // 室内门洞两侧门套
  if (!ext || op.kind === 'door') {
    for (const sgn of ext ? [-outSign] : [1, -1]) {
      const tz = sgn * (WALL_T / 2 + 0.01);
      group.add(box(0.07, h, 0.02, 'trim', -w / 2 - 0.035, 0, tz, { cast: false }));
      group.add(box(0.07, h, 0.02, 'trim', w / 2 + 0.035, 0, tz, { cast: false }));
      group.add(box(w + 0.14, 0.07, 0.02, 'trim', 0, h, tz, { cast: false }));
    }
  }

  const result: MutableHouseOpening = {
    group, op, isOpen: false, alongX, wallC: c, width: w, floor: wd.floor, exterior: ext,
    t: 0, setOpen: () => {}, update: () => {},
  };

  if (op.kind === 'window' || op.kind === 'slide') {
    const pw = (w - 2 * frameT) / 2 + 0.03, ph = h - 2 * frameT + (op.bottom > 0 ? 0 : frameT);
    const y0 = op.bottom > 0 ? frameT : 0;
    const makeSash = () => {
      const s = new THREE.Group();
      const g = new THREE.Mesh(new THREE.PlaneGeometry(pw - 0.06, ph - 0.06), mat('glass'));
      g.position.y = ph / 2; g.renderOrder = 2;
      s.add(g);
      const bar = (bw: number, bh: number, x: number, y: number) => { const m = box(bw, bh, 0.05, frame, x, y, 0); m.castShadow = false; s.add(m); };
      bar(pw, 0.04, 0, 0); bar(pw, 0.04, 0, ph - 0.04);
      bar(0.04, ph, -pw / 2 + 0.02, 0); bar(0.04, ph, pw / 2 - 0.02, 0);
      if (op.kind === 'slide') bar(0.03, 0.25, pw / 2 - 0.08, ph / 2 - 0.12);
      return s;
    };
    const fixed = makeSash(); fixed.position.set(-pw / 2 + 0.03 + frameT / 2, y0, -0.035);
    const moving = makeSash(); moving.position.set(pw / 2 - 0.03 - frameT / 2, y0, 0.035);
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
    if (op.bottom > 0) group.add(box(w + 0.1, 0.04, WALL_T + 0.1, 'marble', 0, -0.04, 0));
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
