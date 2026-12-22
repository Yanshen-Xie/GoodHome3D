// 静态几何合并：减少绘制调用（draw call）。
// 一件家具通常由十几个盒子、圆柱组成，每个都是一次绘制调用；把"同一件物体里、使用同一种材质"的网格
// 合并成一个网格后，绘制调用数量大幅减少，而每件物体仍然是独立的对象，点击选择、信息卡片都不受影响。
// 会运动的物体（门扇、窗扇、窗帘、电梯、人物）不合并。
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// 将量化（Int16/Uint16 normalized）或交错缓冲属性转为标准非归一化 Float32 BufferAttribute，
// 防止 mergeGeometries / applyMatrix4 写入整数缓冲时发生截断与钳制偏移。
function toFloat32Attr(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  if (!('isInterleavedBufferAttribute' in a && a.isInterleavedBufferAttribute)
      && a.array instanceof Float32Array && !a.normalized) {
    return a as THREE.BufferAttribute;
  }
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) {
    const base = i * a.itemSize;
    out[base] = a.getX(i);
    if (a.itemSize > 1) out[base + 1] = a.getY(i);
    if (a.itemSize > 2) out[base + 2] = a.getZ(i);
    if (a.itemSize > 3) out[base + 3] = a.getW(i);
  }
  return new THREE.BufferAttribute(out, a.itemSize);
}

// 取出多材质网格中某一个材质组对应的那部分几何体（转成非索引几何体后按顶点范围截取，保留 uv1 与顶点色）
function subGeometry(geo: THREE.BufferGeometry, start: number, count: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'uv1', 'color']) {
    const raw = geo.attributes[name];
    if (!raw) continue;
    const a = toFloat32Attr(raw as THREE.BufferAttribute | THREE.InterleavedBufferAttribute);
    g.setAttribute(name, new THREE.BufferAttribute(a.array.slice(start * a.itemSize, (start + count) * a.itemSize), a.itemSize));
  }
  return g;
}

function normalizeAttrs(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of ['position', 'normal', 'uv', 'uv1', 'color']) {
    const raw = g.attributes[name];
    if (raw) g.setAttribute(name, toFloat32Attr(raw as THREE.BufferAttribute | THREE.InterleavedBufferAttribute));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'uv1', 'color'].includes(k)) g.deleteAttribute(k);
  return g;
}

/** 保证同一材质合批桶内的几何体顶点色与 uv1 属性一致 */
function alignBucketColors(geos: THREE.BufferGeometry[]) {
  const anyColor = geos.some((g) => !!g.attributes.color);
  if (anyColor) {
    for (const g of geos) {
      if (!g.attributes.color) {
        const n = g.attributes.position.count;
        const arr = new Float32Array(n * 3);
        arr.fill(1);
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      }
    }
  }
  const anyUv1 = geos.some((g) => !!g.attributes.uv1);
  if (anyUv1) {
    for (const g of geos) {
      if (!g.attributes.uv1) {
        g.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
    }
  }
}

/** 把 unit 下面的所有网格按材质合并，合并后的网格挂在 unit 下 */
export function mergeUnit(unit: THREE.Object3D) {
  unit.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(unit.matrixWorld).invert();
  const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean; receive: boolean; order: number }>(); // 材质 → { geos, cast, receive }
  const remove: THREE.Mesh[] = [];
  const found: THREE.Mesh[] = [];
  // 递归收集：会运动的部分（dynamic）、带独立信息的子物体、实例化网格、隐藏的网格整棵跳过，保持原样
  const collect = (o: THREE.Object3D) => {
    for (const child of o.children) {
      const c = child as THREE.Object3D & { isMesh?: boolean; isSkinnedMesh?: boolean; isPoints?: boolean; isLine?: boolean; isInstancedMesh?: boolean };
      if (c.userData.dynamic || c.userData.info || c.isSkinnedMesh || c.isPoints || c.isLine || c.isInstancedMesh || !c.visible) continue;
      if (c.isMesh) found.push(c as THREE.Mesh);
      collect(c);
    }
  };
  collect(unit);
  for (const o of found) {
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    const base = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    const materials = Array.isArray(o.material) ? o.material : null;
    const parts: [THREE.Material, THREE.BufferGeometry][] = materials
      ? (o.geometry.groups.length ? o.geometry.groups : [{ start: 0, count: base.attributes.position.count, materialIndex: 0 }]).map((gr) => [materials[gr.materialIndex ?? 0], subGeometry(base, gr.start, gr.count)])
      : [[o.material as THREE.Material, base]];
    for (const [mat, g] of parts) {
      normalizeAttrs(g).applyMatrix4(m);
      let b = buckets.get(mat);
      if (!b) { b = { geos: [], cast: false, receive: false, order: o.renderOrder }; buckets.set(mat, b); }
      b.geos.push(g); b.cast ||= o.castShadow; b.receive ||= o.receiveShadow;
    }
    remove.push(o);
  }
  if (remove.length < 2) return 0;
  // 被合并的网格如果还有子物体（如会动的部件），把子物体保留下来挂到原父节点上
  for (const o of remove) {
    const parent = o.parent!; // 被收集的网格都来自 unit 的子树，一定有父节点
    for (const c of [...o.children]) parent.attach(c);
    parent.remove(o);
  }
  for (const [mat, b] of buckets) {
    alignBucketColors(b.geos);
    const merged = mergeGeometries(b.geos, false);
    for (const g of b.geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = b.cast; mesh.receiveShadow = b.receive; mesh.renderOrder = b.order;
    unit.add(mesh);
  }
  return remove.length - buckets.size;
}

/**
 * 在 root 下找"可合并的单元"：带信息（可点击）的物体，或者没有信息的普通分组。
 * 单元内部不能再嵌套带信息的物体，也不能有会运动的部分。
 */
export function mergeStatic(root: THREE.Object3D): number {
  let saved = 0;
  const hasInfoInside = (o: THREE.Object3D) => { let f = false; o.traverse((c) => { if (c !== o && c.userData.info) f = true; }); return f; };
  const mergeRigidDescendants = (o: THREE.Object3D) => {
    for (const c of [...o.children]) {
      if (c.userData.rigidDynamic) saved += mergeUnit(c);
      else if (!c.userData.dynamic) mergeRigidDescendants(c);
    }
  };
  const visit = (o: THREE.Object3D) => {
    if (o.userData.dynamic) {
      if (o.userData.rigidDynamic) saved += mergeUnit(o);
      return;
    }
    if ((o.userData.info || (o as THREE.Group).isGroup) && o !== root && !hasInfoInside(o) && o.children.length > 0) {
      saved += mergeUnit(o);
      mergeRigidDescendants(o);
      return;
    }
    for (const c of [...o.children]) visit(c);
    // 这一层直接挂着的零散小网格（没有信息，如踢脚线、窗套）按材质合并成一组
    const loose = o.children.filter((c) => (c as THREE.Mesh).isMesh && !c.userData.info && !c.userData.dynamic && c.children.length === 0 && c.visible);
    if (loose.length > 1) {
      const g = new THREE.Group();
      o.add(g);
      for (const c of loose) g.attach(c);
      saved += mergeUnit(g);
    }
  };
  visit(root);
  return saved;
}
