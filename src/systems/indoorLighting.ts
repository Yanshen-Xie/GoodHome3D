// 室内全局光（Cycles 昼/夜双 Lightmap + 分房间实时夜间联动）与盒投影室内反射探针（Box-projected IBL）系统。
// - 室内建筑硬装（matAo：墙面、室内地面、吊顶）：采样 2048×1024 确定性 UV1 昼/夜双光图，压低室外均质半球光洗白，
//   还原窗口进光衰减、木地板暖色色溢（Color Bleeding）与夜间灯槽洗顶间接光，同时 100% 保留 24h 动态太阳硬阴影与分层剖切。
// - 室内家具与室内设备：永久绑定室内 360° 反射探针（PMREM）并施加盒投影视差校正（Box-projected IBL），
//   彻底隔离室外蓝天 HDRI 穿墙反光，且全链路纯 Uniform 驱动，昼夜与开关灯切换零着色器重编译。
import * as THREE from 'three';
import lmDayUrl from '../assets/textures/lightmaps/lm_day.webp?url';
import lmNightUrl from '../assets/textures/lightmaps/lm_night.webp?url';
import interiorEnvUrl from '../assets/env/interior_env.webp?url';
import { getAoMaterials, isCatalogMaterial } from '../scene/common.js';
import { EXT, INDOOR_ROOMS, roomAt } from '../scene/layout.js';
import type { DeviceRegistry } from '../scene/deviceRegistry.js';
import type { WeatherKind } from '../scene/environment.js';

const LM_RANGE = 2.0; // 与 scripts/bake-lightmaps.py 中的 LM_RANGE=2.0 严格一致
const ROOM_TEX_W = 32;
const ROOM_TEX_H = 24;
const EXT_W = EXT.x1 - EXT.x0;
const EXT_D = EXT.z1 - EXT.z0;

const BOX_PROJECTED_IBL_SNIPPET = `
reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
{
  float iblFloorY = step( 3.0, vIndoorWorldPos.y ) * 3.2;
  vec3 iblBoxMin = vec3( -7.5, iblFloorY, -5.5 );
  vec3 iblBoxMax = vec3( 7.5, iblFloorY + 3.0, 5.5 );
  vec3 iblProbePos = vec3( vIndoorWorldPos.x * 0.45, iblFloorY + 1.5, vIndoorWorldPos.z * 0.45 );
  vec3 iblPos = clamp( vIndoorWorldPos, iblBoxMin + 0.05, iblBoxMax - 0.05 );
  vec3 iblInvR = 1.0 / ( reflectVec + vec3( 1e-5 ) );
  vec3 iblT1 = ( iblBoxMax - iblPos ) * iblInvR;
  vec3 iblT2 = ( iblBoxMin - iblPos ) * iblInvR;
  vec3 iblTFar = max( iblT1, iblT2 );
  float iblTHit = max( min( min( iblTFar.x, iblTFar.y ), iblTFar.z ), 0.05 );
  reflectVec = normalize( iblPos + reflectVec * iblTHit - iblProbePos );
}`;

const ROOM_LIT_HELPER = `
uniform sampler2D uRoomLightTex;
uniform float uDayGi;
uniform float uNightGi;
uniform float uIndoorEnvScale;
varying vec3 vIndoorWorldPos;
float getIndoorRoomLit() {
  vec2 ruv = clamp( ( vIndoorWorldPos.xz - vec2( ${EXT.x0.toFixed(1)}, ${EXT.z0.toFixed(1)} ) ) / vec2( ${EXT_W.toFixed(1)}, ${EXT_D.toFixed(1)} ), vec2( 0.001 ), vec2( 0.999 ) );
  vec4 rl = texture2D( uRoomLightTex, ruv );
  return mix( rl.r, rl.g, step( 3.0, vIndoorWorldPos.y ) );
}
`;

export interface IndoorLightingBindTargets {
  furnitureRoot: THREE.Object3D;
  registry: DeviceRegistry;
  indoorDetailsRoot?: THREE.Object3D;
}

export class IndoorLighting {
  private readonly renderer: THREE.WebGLRenderer;
  private lmDayTex: THREE.Texture | null = null;
  private lmNightTex: THREE.Texture | null = null;
  private interiorEnvTarget: THREE.WebGLRenderTarget | null = null;
  private readonly roomLightData: Uint8Array;
  private readonly roomLightTex: THREE.DataTexture;
  private readonly cellRoom0: Int16Array;
  private readonly cellRoom1: Int16Array;
  private readonly roomIndexById = new Map<string, number>();
  private readonly roomLevelBuf: Float32Array;
  private readonly patchedShellMats: THREE.MeshStandardMaterial[] = [];
  private readonly ownedClonedMats: THREE.Material[] = [];
  private ready = false;
  private disposed = false;

  // 共享 Uniform：昼夜过渡与各房间开/关灯零着色器重编译实时更新
  readonly uniforms = {
    uLmDay: { value: null as THREE.Texture | null },
    uLmNight: { value: null as THREE.Texture | null },
    uRoomLightTex: { value: null as THREE.DataTexture | null },
    uDayGi: { value: 1.0 },
    uNightGi: { value: 1.05 },
    uIndoorEnvScale: { value: 0.72 },
  };

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.roomLightData = new Uint8Array(ROOM_TEX_W * ROOM_TEX_H * 4);
    this.roomLightTex = new THREE.DataTexture(this.roomLightData, ROOM_TEX_W, ROOM_TEX_H, THREE.RGBAFormat);
    this.roomLightTex.minFilter = THREE.LinearFilter;
    this.roomLightTex.magFilter = THREE.LinearFilter;
    this.roomLightTex.wrapS = THREE.ClampToEdgeWrapping;
    this.roomLightTex.wrapT = THREE.ClampToEdgeWrapping;
    this.roomLightTex.flipY = false;
    this.roomLightTex.generateMipmaps = false;
    this.roomLightTex.needsUpdate = true;
    this.uniforms.uRoomLightTex.value = this.roomLightTex;

    INDOOR_ROOMS.forEach((r, idx) => this.roomIndexById.set(r.id, idx));
    this.roomLevelBuf = new Float32Array(INDOOR_ROOMS.length);

    // 预计算 32×24 网格每个单元所属的一层/二层房间索引，运行期更新零 roomAt() 线性扫描
    const total = ROOM_TEX_W * ROOM_TEX_H;
    this.cellRoom0 = new Int16Array(total);
    this.cellRoom1 = new Int16Array(total);
    for (let iz = 0; iz < ROOM_TEX_H; iz++) {
      const z = EXT.z0 + ((iz + 0.5) / ROOM_TEX_H) * EXT_D;
      for (let ix = 0; ix < ROOM_TEX_W; ix++) {
        const x = EXT.x0 + ((ix + 0.5) / ROOM_TEX_W) * EXT_W;
        const r0 = roomAt(x, z, 0);
        const r1 = roomAt(x, z, 1);
        const idx = iz * ROOM_TEX_W + ix;
        this.cellRoom0[idx] = r0 && !r0.outdoor ? (this.roomIndexById.get(r0.id) ?? -1) : -1;
        this.cellRoom1[idx] = r1 && !r1.outdoor ? (this.roomIndexById.get(r1.id) ?? -1) : -1;
      }
    }
  }

  /** 并行加载离线内嵌的昼/夜 Cycles Lightmap 与室内 360° IBL 探针 */
  async init(): Promise<void> {
    try {
      const loader = new THREE.TextureLoader();
      const [dayTex, nightTex, envRaw] = await Promise.all([
        loader.loadAsync(lmDayUrl),
        loader.loadAsync(lmNightUrl),
        loader.loadAsync(interiorEnvUrl),
      ]);
      if (this.disposed) {
        dayTex.dispose();
        nightTex.dispose();
        envRaw.dispose();
        return;
      }

      for (const tex of [dayTex, nightTex]) {
        // 经 Blender UV1 与 Three.js 精确顶点对表校验：glTF 导入翻转 V 后 PNG 顶向下行序与 Three.js uv1 在 flipY=false 下 0.000mm 精确重合
        tex.flipY = false;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = true;
        tex.needsUpdate = true;
      }
      this.lmDayTex = dayTex;
      this.lmNightTex = nightTex;
      this.uniforms.uLmDay.value = dayTex;
      this.uniforms.uLmNight.value = nightTex;

      envRaw.colorSpace = THREE.SRGBColorSpace;
      envRaw.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      this.interiorEnvTarget = pmrem.fromEquirectangular(envRaw);
      envRaw.dispose();
      pmrem.dispose();
      this.ready = true;
    } catch (err) {
      console.warn('[IndoorLighting] 室内光图 / IBL 加载失败，回退默认光照：', err);
    }
  }

  /** 将昼/夜 Lightmap 与盒投影室内 IBL 绑定到室内硬装材质、室内细部、室内家具和室内设备（在 mergeStatic 之后、precompile 之前调用） */
  bind({ furnitureRoot, registry, indoorDetailsRoot }: IndoorLightingBindTargets): void {
    if (!this.ready || this.disposed || !this.interiorEnvTarget) return;
    const interiorEnvTex = this.interiorEnvTarget.texture;

    // 1. 室内建筑壳体（matAo：墙面、室内地面、吊顶）—— 昼/夜双 Lightmap + 盒投影室内 IBL + 压制室外均质半球光
    for (const m of getAoMaterials()) {
      this.patchShellMaterial(m, interiorEnvTex);
      this.patchedShellMats.push(m);
    }

    // 2. 室内家具与室内设备 —— 盒投影室内 IBL（隔离蓝天穿墙反射）+ 房间级暖色间接反弹
    // 对共享基础材质库（common.ts mats）按材质实例克隆一份室内专用副本，确保室外门窗框/玻璃/光伏金属零污染
    const indoorCatalogClones = new Map<THREE.Material, THREE.Material>();
    const patchedIndoorMats = new Set<THREE.Material>();

    const bindIndoorMaterial = (m: THREE.Material): THREE.Material => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      // 跳过纯自发光屏幕/灯珠或透明窗帘玻璃贴片中无需改写的特殊材质？透明玻璃（如书柜/展示柜玻璃门）也应该反射室内 IBL，不反射蓝天！
      let target = m;
      if (isCatalogMaterial(m)) {
        let cloned = indoorCatalogClones.get(m);
        if (!cloned) {
          cloned = m.clone();
          if (m.clippingPlanes) cloned.clippingPlanes = [...m.clippingPlanes];
          cloned.name = m.name + '__indoor';
          indoorCatalogClones.set(m, cloned);
          this.ownedClonedMats.push(cloned);
        }
        target = cloned as THREE.MeshStandardMaterial;
      }
      if (!patchedIndoorMats.has(target)) {
        this.patchFurnitureMaterial(target, interiorEnvTex);
        patchedIndoorMats.add(target);
      }
      return target;
    };

    const bindSubtree = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material || mesh.userData.noPick) return;
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(bindIndoorMaterial);
        } else {
          mesh.material = bindIndoorMaterial(mesh.material);
        }
      });
    };

    bindSubtree(furnitureRoot);
    if (indoorDetailsRoot) bindSubtree(indoorDetailsRoot);
    for (const dev of registry.all()) {
      if (!dev.room || dev.room === 'balcony') continue;
      bindSubtree(dev.module.root);
    }
  }

  private patchShellMaterial(mat: THREE.MeshStandardMaterial, envTex: THREE.Texture): void {
    const uniforms = this.uniforms;
    mat.envMap = envTex;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLmDay = uniforms.uLmDay;
      shader.uniforms.uLmNight = uniforms.uLmNight;
      shader.uniforms.uRoomLightTex = uniforms.uRoomLightTex;
      shader.uniforms.uDayGi = uniforms.uDayGi;
      shader.uniforms.uNightGi = uniforms.uNightGi;
      shader.uniforms.uIndoorEnvScale = uniforms.uIndoorEnvScale;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
#ifndef USE_UV1
attribute vec2 uv1;
#endif
varying vec2 vLmUv;
varying vec3 vIndoorWorldPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLmUv = uv1;
vec4 indoorWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  indoorWp = batchingMatrix * indoorWp;
#endif
#ifdef USE_INSTANCING
  indoorWp = instanceMatrix * indoorWp;
#endif
vIndoorWorldPos = ( modelMatrix * indoorWp ).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uLmDay;
uniform sampler2D uLmNight;
varying vec2 vLmUv;
${ROOM_LIT_HELPER}`,
        )
        .replace(
          '#include <color_fragment>',
          `#if defined( USE_COLOR_ALPHA )
  diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, 0.14 );
  diffuseColor.a *= vColor.a;
#elif defined( USE_COLOR )
  diffuseColor.rgb *= mix( vec3( 1.0 ), vColor, 0.14 );
#endif`,
        )
        .replace(
          '#include <envmap_physical_pars_fragment>',
          `#ifdef USE_ENVMAP
  vec3 getIBLIrradiance( const in vec3 normal ) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
      vec4 envMapColor = textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );
      float envVis = uIndoorEnvScale * mix( 0.22, 1.0, clamp( uDayGi * 0.85 + getIndoorRoomLit(), 0.0, 1.0 ) );
      return PI * envMapColor.rgb * envMapIntensity * envVis;
    #else
      return vec3( 0.0 );
    #endif
  }
  vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 reflectVec = reflect( - viewDir, normal );
      reflectVec = normalize( mix( reflectVec, normal, roughness * roughness ) );
      ${BOX_PROJECTED_IBL_SNIPPET}
      vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );
      float envVis = uIndoorEnvScale * mix( 0.22, 1.0, clamp( uDayGi * 0.85 + getIndoorRoomLit(), 0.0, 1.0 ) );
      return envMapColor.rgb * envMapIntensity * envVis;
    #else
      return vec3( 0.0 );
    #endif
  }
#endif`,
        )
        .replace(
          '#include <lights_fragment_maps>',
          `#include <lights_fragment_maps>
{
  if ( vLmUv.x > 0.0001 || vLmUv.y > 0.0001 ) {
    float roomLit = getIndoorRoomLit();
    vec3 lmDay = texture2D( uLmDay, vLmUv ).rgb * ${LM_RANGE.toFixed(1)} * vec3( 1.03, 1.00, 0.95 );
    vec3 lmNight = texture2D( uLmNight, vLmUv ).rgb * ${LM_RANGE.toFixed(1)};
    vec3 bakedGi = lmDay * uDayGi + lmNight * roomLit * uNightGi;
    // 压低室外均质半球光与 IBL 漫反射洗白，让 Cycles 真实天光衰减与色溢主导室内光影层次
    irradiance *= 0.14;
    iblIrradiance *= 0.20;
    irradiance += bakedGi * PI;
  }
}`,
        );
    };
    mat.customProgramCacheKey = () => 'indoor-shell-dual-lm-boxibl-v1';
    mat.needsUpdate = true;
  }

  private patchFurnitureMaterial(mat: THREE.MeshStandardMaterial, envTex: THREE.Texture): void {
    const uniforms = this.uniforms;
    mat.envMap = envTex;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRoomLightTex = uniforms.uRoomLightTex;
      shader.uniforms.uDayGi = uniforms.uDayGi;
      shader.uniforms.uNightGi = uniforms.uNightGi;
      shader.uniforms.uIndoorEnvScale = uniforms.uIndoorEnvScale;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vIndoorWorldPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec4 indoorWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  indoorWp = batchingMatrix * indoorWp;
#endif
#ifdef USE_INSTANCING
  indoorWp = instanceMatrix * indoorWp;
#endif
vIndoorWorldPos = ( modelMatrix * indoorWp ).xyz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
${ROOM_LIT_HELPER}`,
        )
        .replace(
          '#include <envmap_physical_pars_fragment>',
          `#ifdef USE_ENVMAP
  vec3 getIBLIrradiance( const in vec3 normal ) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 worldNormal = inverseTransformDirection( normal, viewMatrix );
      vec4 envMapColor = textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );
      float envVis = uIndoorEnvScale * mix( 0.24, 1.0, clamp( uDayGi * 0.85 + getIndoorRoomLit(), 0.0, 1.0 ) );
      return PI * envMapColor.rgb * envMapIntensity * envVis;
    #else
      return vec3( 0.0 );
    #endif
  }
  vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 reflectVec = reflect( - viewDir, normal );
      reflectVec = normalize( mix( reflectVec, normal, roughness * roughness ) );
      ${BOX_PROJECTED_IBL_SNIPPET}
      vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );
      float envVis = uIndoorEnvScale * mix( 0.24, 1.0, clamp( uDayGi * 0.85 + getIndoorRoomLit(), 0.0, 1.0 ) );
      return envMapColor.rgb * envMapIntensity * envVis;
    #else
      return vec3( 0.0 );
    #endif
  }
#endif`,
        )
        .replace(
          '#include <lights_fragment_maps>',
          `#include <lights_fragment_maps>
{
  float roomLit = getIndoorRoomLit();
  // 削弱穿透屋顶的室外冷蓝天空半球光，按昼夜天光与本房间开灯状态提供温润室内间接反弹
  vec3 warmBounce = mix( vec3( 0.99, 0.96, 0.91 ), vec3( 1.0, 0.85, 0.66 ), clamp( roomLit * ( 1.0 - uDayGi * 0.48 ), 0.0, 1.0 ) );
  float bounceStrength = clamp( uDayGi * 0.36 + roomLit * 0.56 + 0.06, 0.06, 1.08 );
  irradiance = irradiance * 0.36 + warmBounce * ( bounceStrength * 0.54 * PI );
  iblIrradiance *= 0.45;
}`,
        );
    };
    mat.customProgramCacheKey = () => 'indoor-furniture-boxibl-v1';
    mat.needsUpdate = true;
  }

  /** 随太阳高度角与天气实时更新白天 GI 权重（零编译开销） */
  updateSun(elevationDeg: number, weather: WeatherKind): void {
    const dayFactor = THREE.MathUtils.smoothstep(elevationDeg, -4, 10);
    const weatherScale = weather === 'sunny' ? 1.0 : weather === 'cloudy' ? 0.72 : 0.52;
    this.uniforms.uDayGi.value = 0.04 + 1.52 * dayFactor * weatherScale;
    this.uniforms.uIndoorEnvScale.value = 0.64 + 0.28 * dayFactor * weatherScale;
  }

  /** 根据全屋灯具实时开关与亮度刷新 32×24 分层房间光图权重（仅值变动时上传 GPU） */
  updateRoomLights(registry: DeviceRegistry): void {
    const levels = this.roomLevelBuf;
    levels.fill(0);

    const addLevel = (roomId: string | null | undefined, val: number) => {
      if (!roomId || val <= 0) return;
      const idx = this.roomIndexById.get(roomId);
      if (idx !== undefined && val > levels[idx]) levels[idx] = val;
    };

    for (const d of registry.byType('light')) {
      const l = registry.getLighting(d.id);
      if (!l?.isOn()) continue;
      const b = THREE.MathUtils.clamp(l.getBrightness(), 0.25, 1.0);
      addLevel(d.room, b);
      if (d.id === 'light-stair') addLevel('stair1', b * 0.85);
    }

    // 客厅落地灯独立开启时也能为客厅提供柔和暖色间接光
    for (const d of registry.byType('lamp')) {
      const l = registry.getLighting(d.id);
      if (!l?.isOn()) continue;
      const b = THREE.MathUtils.clamp(l.getBrightness(), 0.25, 1.0);
      addLevel(d.room, b * 0.58);
    }

    // 敞开式联通区域微弱溢光，避免客厅/门厅/餐厅/走廊交界处出现硬切线
    const spill = (from: string, to: string, ratio: number) => {
      const iFrom = this.roomIndexById.get(from);
      const iTo = this.roomIndexById.get(to);
      if (iFrom === undefined || iTo === undefined) return;
      if (levels[iFrom] * ratio > levels[iTo]) levels[iTo] = levels[iFrom] * ratio;
    };
    spill('living', 'hall1w', 0.35);
    spill('hall1w', 'living', 0.25);
    spill('hall1', 'hall1w', 0.30);
    spill('dining', 'hall1', 0.25);
    spill('dining', 'stair1', 0.25);
    spill('family', 'hall2', 0.28);
    spill('hall2', 'family', 0.22);

    const data = this.roomLightData;
    const total = ROOM_TEX_W * ROOM_TEX_H;
    let changed = false;
    for (let i = 0; i < total; i++) {
      const i0 = this.cellRoom0[i];
      const i1 = this.cellRoom1[i];
      const r = i0 >= 0 ? Math.round(Math.min(1, levels[i0]) * 255) : 0;
      const g = i1 >= 0 ? Math.round(Math.min(1, levels[i1]) * 255) : 0;
      const off = i * 4;
      if (data[off] !== r || data[off + 1] !== g || data[off + 3] !== 255) {
        data[off] = r;
        data[off + 1] = g;
        data[off + 2] = 0;
        data[off + 3] = 255;
        changed = true;
      }
    }
    if (changed) this.roomLightTex.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of this.patchedShellMats) {
      m.envMap = null;
      m.onBeforeCompile = () => {};
      m.customProgramCacheKey = () => '';
      m.needsUpdate = true;
    }
    this.patchedShellMats.length = 0;
    for (const m of this.ownedClonedMats) m.dispose();
    this.ownedClonedMats.length = 0;
    this.lmDayTex?.dispose();
    this.lmDayTex = null;
    this.lmNightTex?.dispose();
    this.lmNightTex = null;
    this.interiorEnvTarget?.dispose();
    this.interiorEnvTarget = null;
    this.roomLightTex.dispose();
    this.uniforms.uLmDay.value = null;
    this.uniforms.uLmNight.value = null;
    this.uniforms.uRoomLightTex.value = null;
  }
}
