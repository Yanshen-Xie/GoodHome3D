#!/usr/bin/env python3
"""
Blender 5.3 无缝 PBR+ORM 建筑与室内材质贴图生成器。
生成 512x512 无缝可平铺真实感 PBR+ORM 贴图（albedo / normal / orm）：
  Phase 7 室内：plaster / linen / cashmere / rug / kitchenTile
  Phase 8 外墙与天花板：exteriorWall / render / facadeTrim / ceiling / aluCeiling
运行方式：
  /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/bake-pbr-textures.py -- <out_dir> [--only exteriorWall,render,facadeTrim,ceiling,aluCeiling]
"""
import math
import os
import sys
import numpy as np
import bpy

argv = sys.argv
extra = argv[argv.index("--") + 1:] if "--" in argv else []
out_dir = os.path.abspath(extra[0]) if extra and not extra[0].startswith("--") else os.path.abspath("src/assets/textures")
only_set = None
if "--only" in extra:
    idx = extra.index("--only")
    if idx + 1 < len(extra):
        only_set = {s.strip() for s in extra[idx + 1].split(",") if s.strip()}
os.makedirs(out_dir, exist_ok=True)
SIZE = 512


def want(name):
    return only_set is None or name in only_set


def fbm_tileable(u, v, freq_x, freq_y, octaves=4, seed=1, lacunarity=2.0, gain=0.5):
    """在 4D 环面坐标上计算严格周期性无缝平滑值噪声（0~1）。"""
    rng = np.random.default_rng(seed)
    total = np.zeros_like(u, dtype=np.float32)
    amp = 1.0
    norm = 0.0
    fx, fy = float(freq_x), float(freq_y)
    for _ in range(octaves):
        gx = max(2, int(round(fx)))
        gy = max(2, int(round(fy)))
        grid = rng.random((gy, gx), dtype=np.float32)
        px = (u * gx) % gx
        py = (v * gy) % gy
        x0 = np.floor(px).astype(np.int32)
        y0 = np.floor(py).astype(np.int32)
        x1 = (x0 + 1) % gx
        y1 = (y0 + 1) % gy
        tx = px - x0
        ty = py - y0
        sx = tx * tx * (3.0 - 2.0 * tx)
        sy = ty * ty * (3.0 - 2.0 * ty)
        c00 = grid[y0, x0]
        c10 = grid[y0, x1]
        c01 = grid[y1, x0]
        c11 = grid[y1, x1]
        val = (c00 * (1 - sx) + c10 * sx) * (1 - sy) + (c01 * (1 - sx) + c11 * sx) * sy
        total += val * amp
        norm += amp
        amp *= gain
        fx *= lacunarity
        fy *= lacunarity
    return total / norm


def height_to_normal_and_ao(height, strength=2.2, ao_strength=0.45):
    """由周期性高度场生成 OpenGL 切线空间法线（R,G,B 0~1）与微尺度 AO（0~1）。"""
    # 周期性中心差分
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    # OpenGL normal: +X right, +Y up (图像 v 向下，翻转 dy 符号对齐 Three.js OpenGL 法线)
    nx = -dx
    ny = dy
    nz = np.ones_like(height, dtype=np.float32)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    n_rgb = np.stack([nx * inv_len * 0.5 + 0.5, ny * inv_len * 0.5 + 0.5, nz * inv_len * 0.5 + 0.5], axis=-1)

    # 简易多半径局部均值做微凹陷 AO
    blur = height.copy()
    for shift in (1, 2, 4, 8):
        blur = 0.25 * (
            np.roll(blur, shift, axis=0)
            + np.roll(blur, -shift, axis=0)
            + np.roll(blur, shift, axis=1)
            + np.roll(blur, -shift, axis=1)
        )
    cavity = np.clip((blur - height) * 3.5, 0.0, 1.0)
    ao = np.clip(1.0 - cavity * ao_strength, 0.55, 1.0)
    return np.clip(n_rgb, 0.0, 1.0), ao


def save_image(path_png, rgb_float, is_srgb=True):
    """用 Blender Image API 写入无损 PNG（后续由 sharp 批量压为 WebP）。"""
    h, w, _ = rgb_float.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    # Blender Image pixels 从底行向上存储，翻转 Y 轴以匹配标准 PNG 顶行向下
    rgba[:, :, :3] = np.clip(rgb_float[::-1, :, :], 0.0, 1.0)
    img = bpy.data.images.new("tmp_tex", width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "sRGB" if is_srgb else "Non-Color"
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path_png
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def write_pbr_set(name, albedo_srgb, height, roughness, metalness=None, normal_strength=2.2, ao_strength=0.42):
    sub = os.path.join(out_dir, name)
    os.makedirs(sub, exist_ok=True)
    normal_rgb, ao = height_to_normal_and_ao(height, strength=normal_strength, ao_strength=ao_strength)
    if metalness is None:
        metalness = np.zeros_like(roughness, dtype=np.float32)
    orm = np.stack([np.clip(ao, 0.0, 1.0), np.clip(roughness, 0.05, 1.0), np.clip(metalness, 0.0, 1.0)], axis=-1)
    save_image(os.path.join(sub, "albedo.png"), albedo_srgb, is_srgb=True)
    save_image(os.path.join(sub, "normal.png"), normal_rgb, is_srgb=False)
    save_image(os.path.join(sub, "orm.png"), orm, is_srgb=False)
    print(f"BAKED PBR SET: {name} -> {sub}")


ys, xs = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)
u = xs / SIZE
v = ys / SIZE

# 1. plaster：威尼斯艺术灰泥 / 微水泥（细腻手工批刀云纹 + 微砂颗粒 + 哑光光泽变化）
if want("plaster"):
    cloud_macro = fbm_tileable(u, v, 3, 3, octaves=4, seed=101, gain=0.55)
    trowel_x = fbm_tileable(u + cloud_macro * 0.08, v, 5, 14, octaves=3, seed=102, gain=0.45)
    trowel_y = fbm_tileable(u, v + cloud_macro * 0.08, 14, 5, octaves=3, seed=103, gain=0.45)
    micro_grain = fbm_tileable(u, v, 64, 64, octaves=3, seed=104, gain=0.5)
    plaster_h = cloud_macro * 0.35 + (trowel_x * 0.5 + trowel_y * 0.5) * 0.35 + micro_grain * 0.30
    # 纯净暖象牙白基底（方便 Three.js 不同房间按 color tint 着色，零脏灰）
    tone = 0.90 + (cloud_macro - 0.5) * 0.07 + (trowel_x - 0.5) * 0.03 + (micro_grain - 0.5) * 0.025
    plaster_albedo = np.stack([tone, tone * 0.985, tone * 0.955], axis=-1)
    plaster_rough = np.clip(0.84 + (0.5 - cloud_macro) * 0.14 + (micro_grain - 0.5) * 0.08, 0.68, 0.96)
    write_pbr_set("plaster", plaster_albedo, plaster_h, plaster_rough, normal_strength=2.4, ao_strength=0.35)

# 2. linen：高端亚麻织物壁布（真实经纬交织 + 轻微纱线粗细不均 + 丝麻柔哑光）
if want("linen"):
    warp_wave = np.sin(u * 2 * math.pi * 128) * 0.5 + 0.5
    weft_wave = np.sin(v * 2 * math.pi * 128) * 0.5 + 0.5
    slub_u = fbm_tileable(u, v, 4, 96, octaves=2, seed=201)
    slub_v = fbm_tileable(u, v, 96, 4, octaves=2, seed=202)
    linen_macro = fbm_tileable(u, v, 4, 4, octaves=3, seed=203)
    weave = np.maximum(warp_wave * (0.72 + 0.28 * slub_v), weft_wave * (0.68 + 0.32 * slub_u))
    linen_h = weave * 0.65 + (slub_u + slub_v) * 0.12 + linen_macro * 0.11
    lt = 0.89 + (weave - 0.5) * 0.06 + (slub_u - 0.5) * 0.04 + (linen_macro - 0.5) * 0.04
    linen_albedo = np.stack([lt, lt * 0.982, lt * 0.950], axis=-1)
    linen_rough = np.clip(0.91 - (weave - 0.5) * 0.06 + (linen_macro - 0.5) * 0.05, 0.80, 0.98)
    write_pbr_set("linen", linen_albedo, linen_h, linen_rough, normal_strength=3.0, ao_strength=0.45)

# 3. cashmere：细腻羊绒斜纹暗花壁布（主卧/儿童房高级柔哑光壁布，细密人字/菱格微浮雕）
if want("cashmere"):
    diag1 = np.abs(((u + v) * 16.0) % 1.0 - 0.5) * 2.0
    diag2 = np.abs(((u - v) * 16.0) % 1.0 - 0.5) * 2.0
    diamond_edge = np.exp(-((np.minimum(diag1, diag2)) ** 2) / 0.008)
    fine_twill = np.sin((u * 160 + v * 160) * 2 * math.pi) * 0.5 + 0.5
    cash_macro = fbm_tileable(u, v, 5, 5, octaves=3, seed=301)
    cash_h = fine_twill * 0.40 + diamond_edge * 0.35 + cash_macro * 0.25
    ct = 0.90 - diamond_edge * 0.032 + (fine_twill - 0.5) * 0.025 + (cash_macro - 0.5) * 0.045
    cash_albedo = np.stack([ct, ct * 0.985, ct * 0.962], axis=-1)
    cash_rough = np.clip(0.89 + diamond_edge * 0.04 + (cash_macro - 0.5) * 0.06, 0.78, 0.97)
    write_pbr_set("cashmere", cash_albedo, cash_h, cash_rough, normal_strength=2.6, ao_strength=0.38)

# 4. rug：现代北欧/意式手工羊毛圈绒地毯（彻底消灭蓝底白圆点！暖燕麦米灰 + 编织凹凸 + 柔和几何双线暗纹）
if want("rug"):
    tuft_u = np.sin(u * 2 * math.pi * 160) * 0.5 + 0.5
    tuft_v = np.sin(v * 2 * math.pi * 120) * 0.5 + 0.5
    wool_noise = fbm_tileable(u, v, 48, 48, octaves=4, seed=401, gain=0.58)
    heather_macro = fbm_tileable(u, v, 6, 6, octaves=3, seed=402, gain=0.55)
    stripe_soft = np.sin(v * 2 * math.pi * 24) * 0.5 + 0.5
    edge_dist = np.minimum(np.minimum(u, 1.0 - u), np.minimum(v, 1.0 - v))
    border_trim = np.exp(-((edge_dist - 0.055) ** 2) / (0.008 ** 2)) * 0.55
    outer_hem = (edge_dist < 0.022).astype(np.float32)
    grid_u = np.abs(((u - 0.08) * 6.0) % 1.0 - 0.5)
    grid_v = np.abs(((v - 0.08) * 6.0) % 1.0 - 0.5)
    in_field = (edge_dist > 0.085).astype(np.float32)
    subtle_line = in_field * np.maximum(
        np.exp(-((grid_u) ** 2) / (0.018 ** 2)),
        np.exp(-((grid_v) ** 2) / (0.018 ** 2)),
    ) * 0.28

    rug_h = wool_noise * 0.50 + tuft_u * tuft_v * 0.25 + stripe_soft * 0.08 + subtle_line * 0.14 - border_trim * 0.12 - outer_hem * 0.18
    base_r = 0.81 + (heather_macro - 0.5) * 0.09 + (wool_noise - 0.5) * 0.07 - border_trim * 0.11 - subtle_line * 0.06 - outer_hem * 0.06
    base_g = 0.77 + (heather_macro - 0.5) * 0.085 + (wool_noise - 0.5) * 0.065 - border_trim * 0.115 - subtle_line * 0.062 - outer_hem * 0.065
    base_b = 0.71 + (heather_macro - 0.5) * 0.08 + (wool_noise - 0.5) * 0.06 - border_trim * 0.11 - subtle_line * 0.06 - outer_hem * 0.065
    rug_albedo = np.stack([base_r, base_g, base_b], axis=-1)
    rug_rough = np.clip(0.95 - (wool_noise - 0.5) * 0.06, 0.88, 0.99)
    write_pbr_set("rug", rug_albedo, rug_h, rug_rough, normal_strength=4.2, ao_strength=0.58)

# 5. kitchenTile：现代暖浅米白大板哑光石纹墙砖（2x4 错缝大砖，细腻石材纹理+柔和浅灰美缝，彻底告别灰暗小方格）
if want("kitchenTile"):
    cols, rows = 2, 4
    row_idx = np.floor(v * rows)
    u_shift = (u * cols + (row_idx % 2) * 0.5) % cols
    v_tile = (v * rows) % 1.0
    u_tile = u_shift % 1.0
    grout_w = 0.014
    is_grout = ((u_tile < grout_w) | (u_tile > 1.0 - grout_w) | (v_tile < grout_w * 1.4) | (v_tile > 1.0 - grout_w * 1.4)).astype(np.float32)
    tile_id_x = np.floor(u_shift).astype(np.int32)
    tile_id_y = row_idx.astype(np.int32)
    tile_hash = np.sin(tile_id_x * 12.9898 + tile_id_y * 78.233) * 43758.5453
    tile_var = (tile_hash - np.floor(tile_hash) - 0.5) * 0.028
    stone_vein = fbm_tileable(u, v, 4, 6, octaves=4, seed=501, gain=0.55)
    stone_micro = fbm_tileable(u, v, 40, 40, octaves=3, seed=502)
    kt_h = (1.0 - is_grout) * (0.78 + stone_vein * 0.14 + stone_micro * 0.08) + is_grout * 0.22
    kt_base = 0.88 + tile_var + (stone_vein - 0.5) * 0.065 + (stone_micro - 0.5) * 0.02
    kt_r = kt_base * (1.0 - is_grout) + 0.72 * is_grout
    kt_g = (kt_base * 0.985) * (1.0 - is_grout) + 0.70 * is_grout
    kt_b = (kt_base * 0.955) * (1.0 - is_grout) + 0.67 * is_grout
    kt_albedo = np.stack([kt_r, kt_g, kt_b], axis=-1)
    kt_rough = np.clip((0.46 + (0.5 - stone_vein) * 0.14 + stone_micro * 0.08) * (1.0 - is_grout) + 0.92 * is_grout, 0.34, 0.96)
    write_pbr_set("kitchenTile", kt_albedo, kt_h, kt_rough, normal_strength=3.2, ao_strength=0.45)

# 6. exteriorWall：现代暖雅别墅一层大板干挂莱姆石（worldSize=2.4m，2x4 错缝 1.2m×0.6m 干挂大板 + 倒角阴影缝 + 天然沉积层理）
if want("exteriorWall"):
    cols, rows = 2, 4
    row_idx = np.floor(v * rows)
    u_shift = (u * cols + (row_idx % 2) * 0.5) % cols
    u_tile = u_shift % 1.0
    v_tile = (v * rows) % 1.0
    du = np.minimum(u_tile, 1.0 - u_tile)
    dv = np.minimum(v_tile, 1.0 - v_tile)
    # 清晰现代干挂开缝（约 9–10mm）与微倒角，阳光斜照时石板体块感极强
    joint_u = np.clip(1.0 - (du - 0.0055) / 0.006, 0.0, 1.0)
    joint_v = np.clip(1.0 - (dv - 0.0105) / 0.011, 0.0, 1.0)
    joint = np.maximum(joint_u, joint_v)
    bevel_u = np.clip((du - 0.0055) / 0.018, 0.0, 1.0)
    bevel_v = np.clip((dv - 0.0105) / 0.032, 0.0, 1.0)
    bevel = np.minimum(bevel_u, bevel_v)

    # 每块石板自然莱姆石暖灰米色差（真实矿石批次感，避免统一瓷砖感）
    tid_x = np.floor(u_shift).astype(np.int32)
    tid_y = row_idx.astype(np.int32)
    phash = np.sin(tid_x * 19.31 + tid_y * 91.73 + 4.2) * 43758.5453
    panel_var = (phash - np.floor(phash) - 0.5) * 0.115
    phash2 = np.sin(tid_x * 41.17 + tid_y * 23.89 + 1.9) * 29483.17
    panel_warm = (phash2 - np.floor(phash2) - 0.5) * 0.036
    # 每块石板独立偏移纹理采样，避免相邻石板层理完全连贯穿缝
    p_off_u = (phash - np.floor(phash)) * 0.65
    p_off_v = (phash2 - np.floor(phash2)) * 0.65

    # 莱姆石水平沉积层理 + 洞石纹理 + 细微方解石晶粒与天然细孔
    strata = fbm_tileable((u + p_off_u) % 1.0, (v + p_off_v) % 1.0, 2, 18, octaves=4, seed=601, gain=0.58)
    cloud = fbm_tileable((u + p_off_v) % 1.0, (v + p_off_u) % 1.0, 5, 6, octaves=4, seed=602, gain=0.55)
    fine_mineral = fbm_tileable(u, v, 64, 64, octaves=3, seed=604, gain=0.56)
    pores = fbm_tileable((u + p_off_u) % 1.0, v, 24, 96, octaves=3, seed=603, gain=0.60)
    pit = np.clip((0.36 - pores) * 4.5, 0.0, 1.0) * 0.30
    vein_band = np.sin((v * 22.0 + strata * 3.8 + p_off_v * 6.0) * math.pi) * 0.5 + 0.5

    # 暖米灰莱姆石基底（#cdc1ae ~ #b4a58f），比二层真石漆沉稳一阶，有真实天然石材层次
    stone_face_h = 0.78 + (strata - 0.5) * 0.15 + (cloud - 0.5) * 0.08 + (fine_mineral - 0.5) * 0.09 - pit * 0.42
    ew_h = (1.0 - joint) * (0.25 + 0.75 * bevel) * stone_face_h + joint * 0.08

    base_l = 0.745 + panel_var + (strata - 0.5) * 0.095 + (vein_band - 0.5) * 0.036 + (cloud - 0.5) * 0.060 + (fine_mineral - 0.5) * 0.042 - pit * 0.125
    ew_r = np.clip(base_l + 0.042 + panel_warm, 0.0, 1.0) * (1.0 - joint) + 0.41 * joint
    ew_g = np.clip(base_l + 0.010, 0.0, 1.0) * (1.0 - joint) + 0.385 * joint
    ew_b = np.clip(base_l - 0.046 - panel_warm * 0.5, 0.0, 1.0) * (1.0 - joint) + 0.345 * joint
    ew_albedo = np.stack([ew_r, ew_g, ew_b], axis=-1)
    ew_rough = np.clip((0.76 + (0.5 - strata) * 0.14 + (fine_mineral - 0.5) * 0.08 + pit * 0.18) * (1.0 - joint) + 0.95 * joint, 0.60, 0.97)
    write_pbr_set("exteriorWall", ew_albedo, ew_h, ew_rough, normal_strength=4.6, ao_strength=0.62)

# 7. render：现代暖雅别墅二层与山墙暖米白质感真石漆 + 外立面细建筑分格缝（worldSize=1.6m，1x2 建筑板幅 1.6m×0.8m 精准对齐层高 3.2m 与檐口 6.4m）
if want("render"):
    cols, rows = 1, 2
    u_tile = (u * cols) % 1.0
    v_tile = (v * rows) % 1.0
    du = np.minimum(u_tile, 1.0 - u_tile)
    dv = np.minimum(v_tile, 1.0 - v_tile)
    # 纤细精致的 10mm 建筑分格阴影槽（柔和 V 槽，不喧宾夺主但远近均有清晰立面韵律）
    seam_u = np.clip(1.0 - (du - 0.0045) / 0.0055, 0.0, 1.0)
    seam_v = np.clip(1.0 - (dv - 0.0085) / 0.0095, 0.0, 1.0)
    seam = np.maximum(seam_u, seam_v)

    # 真石漆多尺度矿物砂粒 + 喷涂云团 + 微彩砂点
    macro_stucco = fbm_tileable(u, v, 4, 4, octaves=4, seed=701, gain=0.55)
    mid_grain = fbm_tileable(u, v, 28, 28, octaves=3, seed=702, gain=0.55)
    fine_sand = fbm_tileable(u, v, 96, 96, octaves=3, seed=703, gain=0.60)
    speck = fbm_tileable(u, v, 128, 128, octaves=2, seed=704, gain=0.55)
    dark_fleck = (speck > 0.74).astype(np.float32) * 0.055
    light_fleck = (speck < 0.24).astype(np.float32) * 0.025

    rn_h = (1.0 - seam) * (0.72 + (macro_stucco - 0.5) * 0.14 + (mid_grain - 0.5) * 0.12 + (fine_sand - 0.5) * 0.16) + seam * 0.16
    rn_base = 0.895 + (macro_stucco - 0.5) * 0.045 + (mid_grain - 0.5) * 0.025 + (fine_sand - 0.5) * 0.032 - dark_fleck + light_fleck
    rn_r = np.clip(rn_base + 0.018, 0.0, 1.0) * (1.0 - seam) + 0.68 * seam
    rn_g = np.clip(rn_base - 0.004, 0.0, 1.0) * (1.0 - seam) + 0.645 * seam
    rn_b = np.clip(rn_base - 0.044, 0.0, 1.0) * (1.0 - seam) + 0.585 * seam
    rn_albedo = np.stack([rn_r, rn_g, rn_b], axis=-1)
    rn_rough = np.clip((0.86 + (fine_sand - 0.5) * 0.10 + (0.5 - macro_stucco) * 0.06) * (1.0 - seam) + 0.95 * seam, 0.76, 0.97)
    write_pbr_set("render", rn_albedo, rn_h, rn_rough, normal_strength=3.4, ao_strength=0.46)

# 8. facadeTrim：外饰细腻预制莱姆石 / 砂岩线条材质（窗套、腰线、包角壁柱、门廊柱身、山墙檐口，告别亮白塑料条）
if want("facadeTrim"):
    ft_macro = fbm_tileable(u, v, 4, 4, octaves=4, seed=801, gain=0.54)
    ft_vein = fbm_tileable(u, v, 6, 14, octaves=3, seed=802, gain=0.52)
    ft_sand = fbm_tileable(u, v, 72, 72, octaves=3, seed=803, gain=0.58)
    ft_fleck = (fbm_tileable(u, v, 112, 112, octaves=2, seed=804) > 0.73).astype(np.float32) * 0.045
    ft_h = 0.55 + (ft_macro - 0.5) * 0.24 + (ft_vein - 0.5) * 0.18 + (ft_sand - 0.5) * 0.26
    ft_base = 0.855 + (ft_macro - 0.5) * 0.055 + (ft_vein - 0.5) * 0.042 + (ft_sand - 0.5) * 0.040 - ft_fleck
    ft_albedo = np.stack([
        np.clip(ft_base + 0.022, 0.0, 1.0),
        np.clip(ft_base - 0.004, 0.0, 1.0),
        np.clip(ft_base - 0.048, 0.0, 1.0),
    ], axis=-1)
    ft_rough = np.clip(0.74 + (ft_sand - 0.5) * 0.12 + (0.5 - ft_macro) * 0.08, 0.60, 0.90)
    write_pbr_set("facadeTrim", ft_albedo, ft_h, ft_rough, normal_strength=3.0, ao_strength=0.42)

# 9. ceiling：室内柔和哑光乳胶漆 / 石膏微肌理（明快洁净不发灰，近看有真实滚涂微肌理而非塑料片）
if want("ceiling"):
    c_macro = fbm_tileable(u, v, 3, 3, octaves=3, seed=901, gain=0.50)
    c_roller = fbm_tileable(u, v, 72, 72, octaves=3, seed=902, gain=0.52)
    c_fine = fbm_tileable(u, v, 144, 144, octaves=2, seed=903, gain=0.48)
    c_h = 0.50 + (c_macro - 0.5) * 0.18 + (c_roller - 0.5) * 0.22 + (c_fine - 0.5) * 0.14
    c_base = 0.945 + (c_macro - 0.5) * 0.024 + (c_roller - 0.5) * 0.014
    c_albedo = np.stack([
        np.clip(c_base, 0.0, 1.0),
        np.clip(c_base - 0.008, 0.0, 1.0),
        np.clip(c_base - 0.024, 0.0, 1.0),
    ], axis=-1)
    c_rough = np.clip(0.91 + (c_roller - 0.5) * 0.06 + (0.5 - c_macro) * 0.04, 0.84, 0.97)
    write_pbr_set("ceiling", c_albedo, c_h, c_rough, normal_strength=1.5, ao_strength=0.22)

# 10. aluCeiling：厨卫极细暗缝哑光大板铝扣板集成吊顶（worldSize=1.2m，2x2=600x600mm 蜂窝大板 + 5mm 暗缝 + 微拉丝哑光涂层）
if want("aluCeiling"):
    cols, rows = 2, 2
    u_tile = (u * cols) % 1.0
    v_tile = (v * rows) % 1.0
    du = np.minimum(u_tile, 1.0 - u_tile)
    dv = np.minimum(v_tile, 1.0 - v_tile)
    # 极细 5mm 暗缝 + 锐利微小倒角，尽显现代集成吊顶大板精致感
    seam = np.maximum(
        np.clip(1.0 - (du - 0.0055) / 0.0045, 0.0, 1.0),
        np.clip(1.0 - (dv - 0.0055) / 0.0045, 0.0, 1.0),
    )
    bevel = np.minimum(
        np.clip((du - 0.0055) / 0.016, 0.0, 1.0),
        np.clip((dv - 0.0055) / 0.016, 0.0, 1.0),
    )
    px = np.floor(u * cols).astype(np.int32)
    py = np.floor(v * rows).astype(np.int32)
    ph = np.sin(px * 37.2 + py * 73.1 + 2.5) * 43758.5453
    pvar = (ph - np.floor(ph) - 0.5) * 0.018

    brush = fbm_tileable(u, v, 8, 96, octaves=2, seed=1001, gain=0.45)
    coat = fbm_tileable(u, v, 32, 32, octaves=2, seed=1002, gain=0.45)
    ac_h = (1.0 - seam) * (0.35 + 0.65 * bevel) * (0.86 + (brush - 0.5) * 0.05 + (coat - 0.5) * 0.04) + seam * 0.08
    ac_base = 0.915 + pvar + (brush - 0.5) * 0.014 + (coat - 0.5) * 0.012
    ac_r = np.clip(ac_base, 0.0, 1.0) * (1.0 - seam) + 0.34 * seam
    ac_g = np.clip(ac_base - 0.004, 0.0, 1.0) * (1.0 - seam) + 0.35 * seam
    ac_b = np.clip(ac_base - 0.012, 0.0, 1.0) * (1.0 - seam) + 0.36 * seam
    ac_albedo = np.stack([ac_r, ac_g, ac_b], axis=-1)
    ac_rough = np.clip((0.46 + (brush - 0.5) * 0.06 + (coat - 0.5) * 0.04) * (1.0 - seam) + 0.92 * seam, 0.36, 0.95)
    ac_metal = np.clip(0.16 * (1.0 - seam), 0.0, 1.0)
    write_pbr_set("aluCeiling", ac_albedo, ac_h, ac_rough, metalness=ac_metal, normal_strength=3.6, ao_strength=0.52)

print("PBR GENERATION COMPLETE.")
