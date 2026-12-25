// 后处理管线：HalfFloat EffectComposer + 半分辨率 N8AO + 克制 HDR Bloom + ACES Filmic 色调映射 + SMAA。
// 遇到 SwiftShader 软件渲染器或不支持 WebGL2 时自动回退直出 renderer.render；
// 关闭高画质（setQuality(false)）时关闭 N8AO / Bloom / SMAA，仅保留单 Pass ACES 输出，避免离屏/直出切换引发全场景着色器重编译。
import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';

const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|softpipe|mesa offscreen|basic render driver|apple software renderer/i;
const INTEGRATED_GPU_RE = /intel|uhd|iris|radeon\(tm\) graphics|vega|mali|adreno/i;
const DISCRETE_GPU_RE = /nvidia|rtx|gtx|geforce|rx \d|apple m/i;

/** 检测当前 WebGL 上下文是否为 CPU 软件渲染器（如 SwiftShader） */
export function isSoftwareRenderer(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return SOFTWARE_RENDERER_RE.test(name);
  } catch {
    return false;
  }
}

/** 检测当前 WebGL 上下文是否为集成显卡（如 Intel UHD / Iris Xe），用于自适应后处理采样分级 */
export function isIntegratedGpu(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(debugExt ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    return INTEGRATED_GPU_RE.test(name) && !DISCRETE_GPU_RE.test(name);
  } catch {
    return false;
  }
}

/**
 * 彻底释放 N8AOPostPass 内部创建的全部 RenderTarget、DataTexture 和 ShaderMaterial。
 * n8ao 2.x 的 N8AOPostPass 未覆写基类 Pass.dispose()，不手动释放会在 rebuild / 重建时残留 GPU 对象。
 */
interface DisposableInternalResource {
  dispose?: () => void;
  depthTexture?: { dispose?: () => void };
}

function disposeN8AOPostPass(pass: N8AOPostPass): void {
  const internal = pass as unknown as Record<string, DisposableInternalResource | null | undefined>;
  const disposables = [
    'writeTargetInternal',
    'readTargetInternal',
    'outputTargetInternal',
    'accumulationRenderTarget',
    'depthDownsampleTarget',
    'depthDownsampleQuad',
    'transparencyRenderTargetDWFalse',
    'transparencyRenderTargetDWTrue',
    'depthCopyPass',
    'depthMipAtlas',
    'bluenoise',
    'copyQuad',
    'effectShaderQuad',
    'poissonBlurQuad',
    'standardDenoiseMaterial',
    'neuralDenoiseMaterial',
    'effectCompositerQuad',
    'standardCompositerMaterial',
    'neuralCompositerMaterial',
    'accumulationQuad',
  ];
  for (const key of disposables) {
    const res = internal[key];
    if (!res) continue;
    if (res.depthTexture && typeof res.depthTexture.dispose === 'function') {
      res.depthTexture.dispose();
    }
    if (typeof res.dispose === 'function') {
      res.dispose();
    }
    internal[key] = null;
  }
}

export class PostFXPipeline {
  readonly supported: boolean;
  readonly integratedGpu: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private n8aoPass: N8AOPostPass | null = null;
  private colorPass: EffectPass | null = null;
  private smaaPass: EffectPass | null = null;
  private lowQualityTonePass: EffectPass | null = null;
  private bloomEffect: BloomEffect | null = null;
  private toneMappingEffect: ToneMappingEffect | null = null;
  private lowQualityToneEffect: ToneMappingEffect | null = null;
  private smaaEffect: SMAAEffect | null = null;
  private enabled: boolean;
  private twinMode = false;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;

    const webgl2 = renderer.capabilities.isWebGL2;
    const software = isSoftwareRenderer(renderer);
    const integrated = isIntegratedGpu(renderer);
    this.integratedGpu = integrated;
    // N8AOPostPass(halfRes=true) 内部使用 FloatType(R32F) + HalfFloatType MRT，缺少 EXT_color_buffer_float 时（如部分 Safari/老核显）安全回退直出
    const hasFloatRT = renderer.extensions.has('EXT_color_buffer_float');
    const hasHalfFloatRT = renderer.extensions.has('EXT_color_buffer_half_float') || hasFloatRT;
    let supported = webgl2 && !software && hasFloatRT && hasHalfFloatRT;

    if (supported) {
      try {
        const drawingSize = renderer.getDrawingBufferSize(new THREE.Vector2());
        const composer = new EffectComposer(renderer, {
          frameBufferType: THREE.HalfFloatType,
          depthBuffer: true,
          stencilBuffer: false,
          multisampling: 0,
        });
        // 手动指定高/低画质各自的尾 Pass 输出到屏幕，避免 addPass 的 autoRenderToScreen 覆写 smaaPass.renderToScreen 导致首屏黑屏
        composer.autoRenderToScreen = false;

        const renderPass = new RenderPass(scene, camera);
        composer.addPass(renderPass);

        const n8aoPass = new N8AOPostPass(scene, camera, drawingSize.x, drawingSize.y);
        // 半分辨率 + 深度感知上采样 + 稳定双边/泊松降噪：兼顾帧率与墙角/家具接触暗部清晰度；
        // 关闭 transparencyAware 避免每帧额外渲染两遍透明场景，并按核显/独显自动分级采样。
        n8aoPass.configuration.halfRes = true;
        n8aoPass.configuration.aoSamples = integrated ? 8 : 16;
        n8aoPass.configuration.denoiseSamples = integrated ? 4 : 8;
        n8aoPass.configuration.denoiseRadius = integrated ? 10 : 12;
        n8aoPass.configuration.denoiseIterations = integrated ? 1 : 2;
        n8aoPass.configuration.aoRadius = 0.72;
        n8aoPass.configuration.distanceFalloff = 1.0;
        n8aoPass.configuration.intensity = 2.4;
        n8aoPass.configuration.color = new THREE.Color(0x0b0e14);
        n8aoPass.configuration.gammaCorrection = false;
        n8aoPass.configuration.transparencyAware = false;
        composer.addPass(n8aoPass);

        // 克制 HDR Bloom（仅高于 1.08 线性亮度的自发光体泛光，白墙和浅色材质不发糊）+ ACES Filmic 色调映射
        const bloomEffect = new BloomEffect({
          mipmapBlur: true,
          luminanceThreshold: 1.08,
          luminanceSmoothing: 0.22,
          intensity: 0.42,
          radius: 0.62,
          levels: integrated ? 4 : 6,
        });
        const toneMappingEffect = new ToneMappingEffect({
          mode: ToneMappingMode.ACES_FILMIC,
        });
        const colorPass = new EffectPass(camera, bloomEffect, toneMappingEffect);
        composer.addPass(colorPass);

        // 在 ToneMapping 后的边缘做 SMAA 抗锯齿，作为高画质尾 Pass 自动编码 sRGB 输出到屏幕
        const smaaEffect = new SMAAEffect({
          preset: integrated ? SMAAPreset.LOW : SMAAPreset.MEDIUM,
        });
        const smaaPass = new EffectPass(camera, smaaEffect);
        smaaPass.renderToScreen = true;
        composer.addPass(smaaPass);

        // 低画质快速通道：关闭 N8AO / Bloom / SMAA，仅保留一次轻量 ACES 输出，
        // 复用 composer.inputBuffer 避免切低画质时触发全场景 26+ 材质直出着色器重编译（省去 ~880ms 冻结）。
        const lowQualityToneEffect = new ToneMappingEffect({
          mode: ToneMappingMode.ACES_FILMIC,
        });
        const lowQualityTonePass = new EffectPass(camera, lowQualityToneEffect);
        lowQualityTonePass.renderToScreen = true;
        lowQualityTonePass.enabled = false;
        composer.addPass(lowQualityTonePass);

        this.composer = composer;
        this.n8aoPass = n8aoPass;
        this.colorPass = colorPass;
        this.smaaPass = smaaPass;
        this.lowQualityTonePass = lowQualityTonePass;
        this.bloomEffect = bloomEffect;
        this.toneMappingEffect = toneMappingEffect;
        this.lowQualityToneEffect = lowQualityToneEffect;
        this.smaaEffect = smaaEffect;
      } catch (err) {
        console.warn('后处理管线初始化失败，自动回退直出渲染：', err);
        this.releaseResources();
        supported = false;
      }
    }

    this.supported = supported;
    this.enabled = supported;
  }

  /** 是否使用离屏 EffectComposer（支持硬件后处理时高低画质均走同一离屏目标避免着色器重编译） */
  get active(): boolean {
    return this.supported && !this.disposed && this.composer !== null;
  }

  /** 高/低画质切换：高画质启用 N8AO+Bloom+SMAA；低画质仅保留单 Pass 轻量 ACES，零着色器重编译 */
  setEnabled(highQuality: boolean): void {
    this.enabled = this.supported && highQuality;
    if (!this.composer) {
      this.renderer.setRenderTarget(null);
      return;
    }
    if (this.n8aoPass) this.n8aoPass.enabled = this.enabled && !this.twinMode;
    if (this.colorPass) this.colorPass.enabled = this.enabled;
    if (this.smaaPass) this.smaaPass.enabled = this.enabled;
    if (this.lowQualityTonePass) this.lowQualityTonePass.enabled = !this.enabled;
  }

  /** 数字孪生半透明运维视图时关闭 N8AO，避免透明建筑重绘与深度穿帮 */
  setTwinMode(active: boolean): void {
    if (this.twinMode === active) return;
    this.twinMode = active;
    if (this.n8aoPass) {
      this.n8aoPass.enabled = this.enabled && !active;
    }
  }

  /** 随相机距离房屋中心的远近微调 AO 半径（纯 uniform 更新，不触发着色器重编译） */
  updateForCamera(distToHouse: number): void {
    if (!this.n8aoPass || !this.enabled || this.twinMode) return;
    // 近景/室内收紧至 0.55m 刻画家具脚与踢脚线；鸟瞰放宽至 1.15m 强化屋檐、阳台与墙脚体块暗部
    const t = THREE.MathUtils.clamp((distToHouse - 9) / 24, 0, 1);
    const targetRadius = THREE.MathUtils.lerp(0.55, 1.15, t);
    if (Math.abs(this.n8aoPass.configuration.aoRadius - targetRadius) > 0.02) {
      this.n8aoPass.configuration.aoRadius = targetRadius;
    }
  }

  /** 响应窗口缩放或 pixelRatio 改变 */
  setSize(width: number, height: number): void {
    if (!this.composer || this.disposed) return;
    this.composer.setSize(width, height, false);
  }

  /**
   * 针对当前实际生效的渲染管线预编译场景着色器：
   * 后处理管线可用时绑定 composer.inputBuffer（HalfFloat 线性离屏目标）预编译，
   * 运行期切夜景、孪生视图或高低画质均保持同一渲染目标，零现场重编译卡顿。
   */
  precompile(): void {
    if (this.disposed) return;
    if (this.active && this.composer) {
      const prevTarget = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(this.composer.inputBuffer);
      this.renderer.compile(this.scene, this.camera);
      this.renderer.setRenderTarget(prevTarget);
      return;
    }
    this.renderer.compile(this.scene, this.camera);
  }

  /** 渲染一帧；若后处理渲染异常则自动降级回直出渲染，避免黑屏或卡死加载页 */
  render(deltaSeconds?: number): void {
    if (this.disposed) return;
    if (this.active && this.composer) {
      try {
        this.composer.render(deltaSeconds);
        return;
      } catch (err) {
        console.warn('后处理渲染异常，已自动回退直出渲染：', err);
        this.enabled = false;
        this.releaseResources();
      }
    }
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  }

  private releaseResources(): void {
    if (this.n8aoPass) {
      disposeN8AOPostPass(this.n8aoPass);
      this.n8aoPass = null;
    }
    this.composer?.dispose();
    this.composer = null;
    this.colorPass = null;
    this.smaaPass = null;
    this.lowQualityTonePass = null;
    this.bloomEffect?.dispose();
    this.bloomEffect = null;
    this.toneMappingEffect?.dispose();
    this.toneMappingEffect = null;
    this.lowQualityToneEffect?.dispose();
    this.lowQualityToneEffect = null;
    this.smaaEffect?.dispose();
    this.smaaEffect = null;
  }

  /** 彻底释放后处理全部 GPU 资源 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseResources();
  }
}
