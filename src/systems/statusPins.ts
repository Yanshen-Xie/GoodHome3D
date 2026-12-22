// 状态标记：在设备上方显示一根带圆球的"大头针"，颜色表示设备状态（绿=正常，黄=预警，红=故障）。
// 用于"安全状态视图"和"数字孪生运维视图"。
// 使用单 InstancedMesh（圆球）+ 单 LineSegments（立杆），将 120+ 台设备的 250+ 次 Draw Call 合并为 2 次。
import * as THREE from 'three';
import { STATUS_COLOR } from '../scene/devices.js';
import type { DeviceRegistry, DeviceRegistryEntry } from '../scene/deviceRegistry.js';
import type { DeviceStatus } from '../modules/contracts.js';

interface PinEntry {
  id: string;
  x: number;
  y0: number;
  baseY: number;
  z: number;
  lastStatus: string;
  bouncing: boolean;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

export class StatusPins {
  declare group: THREE.Group;
  declare pins: PinEntry[];
  declare registry: DeviceRegistry;
  private ballMesh: THREE.InstancedMesh | null = null;
  private lineMesh: THREE.LineSegments | null = null;
  private linePosAttr: THREE.BufferAttribute | null = null;
  private lineColAttr: THREE.BufferAttribute | null = null;

  constructor(
    scene: THREE.Object3D,
    devices: DeviceRegistry | { registry: DeviceRegistry },
    filter: (d: DeviceRegistryEntry) => boolean,
  ) {
    this.registry = 'registry' in devices ? devices.registry : devices;
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.userData.noPick = true;
    scene.add(this.group);
    this.pins = [];

    for (const d of this.registry.all()) {
      const root = this.registry.getModule(d.id)?.root;
      if (!root || !filter(d)) continue;
      const box = new THREE.Box3().setFromObject(root);
      const x = (box.min.x + box.max.x) / 2;
      const y0 = box.max.y;
      const z = (box.min.z + box.max.z) / 2;
      this.pins.push({
        id: d.id,
        x,
        y0,
        baseY: y0 + 0.5,
        z,
        lastStatus: '',
        bouncing: false,
      });
    }

    const count = this.pins.length;
    if (!count) return;

    const ballGeo = new THREE.SphereGeometry(0.07, 14, 10);
    const ballMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true });
    const ballMesh = new THREE.InstancedMesh(ballGeo, ballMat, count);
    ballMesh.renderOrder = 20;
    ballMesh.frustumCulled = false;
    ballMesh.userData.noPick = true;

    const linePositions = new Float32Array(count * 6);
    const lineColors = new Float32Array(count * 6);
    _color.setHex(STATUS_COLOR.normal);

    for (let i = 0; i < count; i++) {
      const p = this.pins[i];
      _pos.set(p.x, p.baseY, p.z);
      _scale.setScalar(1);
      _mat4.compose(_pos, _quat, _scale);
      ballMesh.setMatrixAt(i, _mat4);
      ballMesh.setColorAt(i, _color);

      const o = i * 6;
      linePositions[o] = p.x;
      linePositions[o + 1] = p.y0;
      linePositions[o + 2] = p.z;
      linePositions[o + 3] = p.x;
      linePositions[o + 4] = p.baseY;
      linePositions[o + 5] = p.z;

      lineColors[o] = _color.r;
      lineColors[o + 1] = _color.g;
      lineColors[o + 2] = _color.b;
      lineColors[o + 3] = _color.r;
      lineColors[o + 4] = _color.g;
      lineColors[o + 5] = _color.b;
    }

    ballMesh.instanceMatrix.needsUpdate = true;
    if (ballMesh.instanceColor) ballMesh.instanceColor.needsUpdate = true;

    const lineGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(linePositions, 3);
    const colAttr = new THREE.BufferAttribute(lineColors, 3);
    lineGeo.setAttribute('position', posAttr);
    lineGeo.setAttribute('color', colAttr);
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true });
    const lineMesh = new THREE.LineSegments(lineGeo, lineMat);
    lineMesh.renderOrder = 20;
    lineMesh.frustumCulled = false;
    lineMesh.userData.noPick = true;

    this.group.add(ballMesh, lineMesh);
    this.ballMesh = ballMesh;
    this.lineMesh = lineMesh;
    this.linePosAttr = posAttr;
    this.lineColAttr = colAttr;
  }

  set visible(v: boolean) { this.group.visible = v; }
  get visible(): boolean { return this.group.visible; }

  update(t: number) {
    if (!this.group.visible || !this.ballMesh || !this.linePosAttr || !this.lineColAttr) return;
    let matrixDirty = false;
    let colorDirty = false;
    const posArr = this.linePosAttr.array as Float32Array;
    const colArr = this.lineColAttr.array as Float32Array;

    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i];
      const status: DeviceStatus = this.registry.getStatus(p.id) ?? 'normal';
      const isAbnormal = status !== 'normal';
      const statusChanged = status !== p.lastStatus;

      if (statusChanged) {
        p.lastStatus = status;
        const hex = STATUS_COLOR[status] ?? STATUS_COLOR.normal;
        _color.setHex(hex);
        this.ballMesh.setColorAt(i, _color);
        const o = i * 6;
        colArr[o] = _color.r;
        colArr[o + 1] = _color.g;
        colArr[o + 2] = _color.b;
        colArr[o + 3] = _color.r;
        colArr[o + 4] = _color.g;
        colArr[o + 5] = _color.b;
        colorDirty = true;
      }

      if (isAbnormal || p.bouncing || statusChanged) {
        const bounce = isAbnormal ? Math.abs(Math.sin(t * 5)) * 0.15 : 0;
        const y = p.baseY + bounce;
        _pos.set(p.x, y, p.z);
        _scale.setScalar(isAbnormal ? 1.6 : 1);
        _mat4.compose(_pos, _quat, _scale);
        this.ballMesh.setMatrixAt(i, _mat4);
        posArr[i * 6 + 4] = y;
        p.bouncing = isAbnormal;
        matrixDirty = true;
      }
    }

    if (matrixDirty) {
      this.ballMesh.instanceMatrix.needsUpdate = true;
      this.linePosAttr.needsUpdate = true;
    }
    if (colorDirty) {
      if (this.ballMesh.instanceColor) this.ballMesh.instanceColor.needsUpdate = true;
      this.lineColAttr.needsUpdate = true;
    }
  }
}
