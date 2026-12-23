import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { sectionPlane } from '../scene/common.js';
import type { SceneModuleHost } from '../modules/host.js';

interface MirrorSurface {
  reflector: Reflector;
  root: THREE.Object3D;
  localMatrix: THREE.Matrix4;
  halfHeight: number;
  rendered: boolean;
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

  constructor(host: SceneModuleHost, scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera,
    private readonly blockers: THREE.Object3D[], supported: boolean, playerBody: THREE.Object3D) {
    if (!supported) return;
    // 反射渲染对象独立于家具模块，避免预览克隆或资产导出共享离屏缓冲。
    this.group.name = 'mirror-reflections';
    scene.add(this.group);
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
      ), { color: 0xbfc4ca, textureWidth: 384, textureHeight: 512, multisample: 0, clipBias: 0.001 });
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
      const surface: MirrorSurface = { reflector, root, localMatrix: reflector.matrix.clone(), halfHeight: size.y / 2, rendered: false };
      const render = reflector.onBeforeRender;
      // N8AO 等 Pass 可能重复绘制场景。每帧只更新一次，且只接受主摄像机。
      reflector.onBeforeRender = (...args) => {
        if (surface.rendered || args[2] !== camera || args[4] !== material) return;
        surface.rendered = true;
        // 第一人称主画面会隐藏访客模型，镜像摄像机仍需看到本人。
        const bodyVisible = playerBody.visible;
        playerBody.visible = true;
        try { render.apply(reflector, args); }
        finally { playerBody.visible = bodyVisible; }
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

  update(enabled: boolean): void {
    for (const { reflector } of this.surfaces) reflector.visible = false;
    if (!enabled || !this.surfaces.length) return;
    const camera = this.camera;
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.eye);
    this.frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    let nearest: MirrorSurface | undefined;
    let nearestDistance = 5;
    for (const surface of this.surfaces) {
      const { reflector: mirror, root, localMatrix } = surface;
      if (!root.parent) continue;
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
      // 透过剖切看见镜子时允许反射；正常视图下被实墙遮住的镜子不额外渲染。
      this.ray.set(this.eye, this.direction.negate().normalize());
      this.ray.far = distance - 0.02;
      if (this.ray.intersectObjects(this.blockers, true).some((hit) =>
        hit.point.y <= sectionPlane.constant && this.visible(hit.object))) continue;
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
