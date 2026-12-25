import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { sectionPlane } from '../scene/common.js';
import { ELEVATOR } from '../scene/layout.js';
import { DEVICE_CAPABILITY, type ElevatorCapability } from '../modules/contracts.js';
import type { SceneModuleHost } from '../modules/host.js';

interface MirrorSurface {
  id: string;
  reflector: Reflector;
  root: THREE.Object3D;
  localMatrix: THREE.Matrix4;
  halfHeight: number;
  rendered: boolean;
  lastRenderMs: number;
  lastEye: THREE.Vector3;
  lastQuat: THREE.Quaternion;
  lastPlayerPos: THREE.Vector3;
  hasRenderedOnce: boolean;
}

const MIRRORS = [
  { id: '一层卫生间镜子-1', front: 'x' },
  { id: '二层卫生间镜子-1', front: 'x' },
  { id: 'blender-vanity-master', front: 'z' },
  { id: 'elevator', front: 'z' },
] as const;

/** 在原有金属镜片前叠加近景平面反射，远景仍使用原 PBR 材质。 */
export class MirrorReflections {
  private readonly surfaces: MirrorSurface[] = [];
  private readonly group = new THREE.Group();
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly ray = new THREE.Raycaster();
  private readonly position = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpPlayerPos = new THREE.Vector3();
  private readonly outdoorRoot: THREE.Object3D | null;
  private readonly elevatorCap: ElevatorCapability | undefined;

  constructor(host: SceneModuleHost, scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera,
    private readonly blockers: THREE.Object3D[], supported: boolean, playerBody: THREE.Object3D, integratedGpu = false) {
    this.outdoorRoot = scene.getObjectByName('environment') ?? null;
    this.elevatorCap = host.get('elevator')?.getCapability<ElevatorCapability>(DEVICE_CAPABILITY.elevator);
    if (!supported) return;
    // 反射渲染对象独立于家具模块，避免预览克隆或资产导出共享离屏缓冲。
    this.group.name = 'mirror-reflections';
    scene.add(this.group);
    const texW = integratedGpu ? 384 : 640;
    const texH = integratedGpu ? 512 : 800;
    for (const { id, front } of MIRRORS) {
      const root = host.get(id)?.root;
      if (!root) continue;
      root.updateWorldMatrix(true, true);
      const mirror = this.findMirror(root);
      if (!mirror) continue;
      mirror.geometry.computeBoundingBox();
      const local = root.matrixWorld.clone().invert().multiply(mirror.matrixWorld);
      const bounds = mirror.geometry.boundingBox!.clone().applyMatrix4(local);
      const size = bounds.getSize(new THREE.Vector3());
      const center = bounds.getCenter(new THREE.Vector3());
      const reflector = new Reflector(new THREE.PlaneGeometry(
        (front === 'x' ? size.z : size.x) - 0.008, size.y - 0.008,
      ), { color: 0xbfc4ca, textureWidth: texW, textureHeight: texH, multisample: 0, clipBias: 0.001 });
      if (front === 'x') {
        center.x = bounds.max.x + 0.001;
        reflector.rotation.y = Math.PI / 2;
      } else {
        center.z = bounds.max.z + 0.001;
      }
      reflector.position.copy(center);
      reflector.name = 'planar-mirror-reflection';
      reflector.userData.noPick = true;
      reflector.userData.sourceModule = id;
      reflector.visible = false;
      reflector.updateMatrix();
      reflector.matrixAutoUpdate = false;
      const material = reflector.material as THREE.ShaderMaterial;
      material.clippingPlanes = [sectionPlane];
      const surface: MirrorSurface = {
        id,
        reflector,
        root,
        localMatrix: reflector.matrix.clone(),
        halfHeight: size.y / 2,
        rendered: false,
        lastRenderMs: 0,
        lastEye: new THREE.Vector3(NaN, NaN, NaN),
        lastQuat: new THREE.Quaternion(),
        lastPlayerPos: new THREE.Vector3(NaN, NaN, NaN),
        hasRenderedOnce: false,
      };
      const render = reflector.onBeforeRender;
      // N8AO 等 Pass 可能重复绘制场景。每帧只更新一次，且只接受主摄像机。
      // 同时做 20Hz 智能节流，且渲染镜像时临时隐藏室外远景并收紧 far，大幅降低集显反射开销。
      reflector.onBeforeRender = (...args) => {
        if (surface.rendered || args[2] !== camera || args[4] !== material) return;
        surface.rendered = true;
        const now = performance.now();
        camera.getWorldQuaternion(this.tmpQuat);
        playerBody.getWorldPosition(this.tmpPlayerPos);
        const elapsed = now - surface.lastRenderMs;
        if (surface.hasRenderedOnce) {
          const moved = camera.position.distanceToSquared(surface.lastEye) > 1e-4
            || 1 - Math.abs(this.tmpQuat.dot(surface.lastQuat)) > 1e-5
            || this.tmpPlayerPos.distanceToSquared(surface.lastPlayerPos) > 1e-4;
          if (elapsed < 50 || (!moved && elapsed < 250)) return;
        }
        surface.hasRenderedOnce = true;
        surface.lastRenderMs = now;
        surface.lastEye.copy(camera.position);
        surface.lastQuat.copy(this.tmpQuat);
        surface.lastPlayerPos.copy(this.tmpPlayerPos);

        // 第一人称主画面会隐藏访客模型，镜像摄像机仍需看到本人。
        const bodyVisible = playerBody.visible;
        const outdoorVisible = this.outdoorRoot?.visible ?? true;
        const prevFar = camera.far;
        playerBody.visible = true;
        if (this.outdoorRoot) this.outdoorRoot.visible = false;
        if (prevFar > 18) {
          camera.far = 18;
          camera.updateProjectionMatrix();
        }
        try { render.apply(reflector, args); }
        finally {
          playerBody.visible = bodyVisible;
          if (this.outdoorRoot) this.outdoorRoot.visible = outdoorVisible;
          if (camera.far !== prevFar) {
            camera.far = prevFar;
            camera.updateProjectionMatrix();
          }
        }
      };
      this.group.add(reflector);
      this.surfaces.push(surface);
    }
  }

  private findMirror(root: THREE.Object3D): THREE.Mesh | undefined {
    let mirror: THREE.Mesh | undefined;
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && !Array.isArray(mesh.material) && /^(mirror|glass_mirror)(__indoor)?$/i.test(mesh.material.name)) mirror = mesh;
    });
    return mirror;
  }

  private visible(object: THREE.Object3D | null): boolean {
    for (let node = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  }

  private isOpaqueBlocker(hit: THREE.Intersection): boolean {
    if (hit.point.y > sectionPlane.constant || !this.visible(hit.object)) return false;
    const mesh = hit.object as THREE.Mesh;
    const rawMat = mesh.material;
    const m = (Array.isArray(rawMat) ? rawMat[hit.face?.materialIndex ?? 0] : rawMat) as THREE.Material | undefined;
    if (m && (m.name === 'glass' || (m.transparent && m.opacity < 0.7))) return false;
    return true;
  }

  update(enabled: boolean): void {
    for (const { reflector } of this.surfaces) reflector.visible = false;
    if (!enabled || !this.surfaces.length) return;
    const camera = this.camera;
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.eye);
    const inElevatorShaft = this.eye.x >= ELEVATOR.x0 - 0.15 && this.eye.x <= ELEVATOR.x1 + 0.15
      && this.eye.z >= ELEVATOR.z0 - 0.15 && this.eye.z <= ELEVATOR.z1 + 0.15;
    const elevatorDoorOpen = (this.elevatorCap?.getDoorOpen?.() ?? 0) > 0.05;
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let nearest: MirrorSurface | undefined;
    let nearestDistance = 3.8;
    for (const surface of this.surfaces) {
      const { reflector: mirror, root, localMatrix } = surface;
      if (!root.parent) continue;
      // 电梯轿门关闭且摄像机在井道外时，跳过电梯镜面反射
      if (surface.id === 'elevator' && !inElevatorShaft && !elevatorDoorOpen) continue;
      root.updateWorldMatrix(true, false);
      mirror.matrix.multiplyMatrices(root.matrixWorld, localMatrix);
      mirror.updateWorldMatrix(true, false);
      if (!this.visible(root)) continue;
      mirror.getWorldPosition(this.position);
      if (this.position.y + surface.halfHeight >= sectionPlane.constant) continue;
      const distance = this.direction.subVectors(this.eye, this.position).length();
      if (distance >= nearestDistance || distance < 0.1 || !this.frustum.intersectsObject(mirror)) continue;
      mirror.getWorldDirection(this.normal);
      if (this.normal.dot(this.direction) <= 0) continue;
      // 透过剖切看见镜子时允许反射；正常视图下被实墙或关闭门扇遮住的镜子不额外渲染。
      this.ray.set(this.eye, this.direction.negate().normalize());
      this.ray.far = distance - 0.02;
      if (this.ray.intersectObjects(this.blockers, true).some((hit) => this.isOpaqueBlocker(hit))) continue;
      nearest = surface;
      nearestDistance = distance;
    }
    if (nearest) {
      nearest.rendered = false;
      nearest.reflector.visible = true;
    }
  }

  dispose(): void {
    for (const { reflector } of this.surfaces) {
      reflector.removeFromParent();
      reflector.dispose();
      reflector.geometry.dispose();
    }
    this.surfaces.length = 0;
    this.group.removeFromParent();
  }
}
