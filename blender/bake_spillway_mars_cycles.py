"""
Blender 4.4 Apple Silicon Metal Cycles 2-Pass 6-Bounce Spillway Gallery Baker (Mars Dusk Edition).

Merges ALL Spillway Gallery architecture (concrete walls, curbs, coffered roof bays, chamfered
buttresses, overhead steel gantry I-beams & flanges, angled skylight louver baffles, twin wall
coolant ducts, pipe hanger brackets, armored impact rub-rails, amber safety stripes, and floor
plinth buttresses) into ONE optimized GLB (`public/models/spillway_gallery.glb` -> saves ~90
Three.js draw calls!) and bakes TWO 2048x2048 OpenImageDenoise Metal Cycles maps:

  1. `public/textures/spillway_lightmap.png`:
     - Pass A (Sun + Sky 6-Bounce INDIRECT ONLY): pure multi-bounce golden Martian floor-to-ceiling
       skylight radiosity with ZERO double-baked hard direct sun triangle!
     - Pass B (West Sodium-Amber & East Marine-Cyan Rect Area Lights DIRECT + 6-Bounce INDIRECT):
       silky physically-soft area-light wash & cross-tunnel color bleed on every beam, pipe & wall!
  2. `public/textures/spillway_ao.png`:
     - Raytraced 2048x2048 contact occlusion anchoring every gantry beam, conduit, louver & pier!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/bake_spillway_mars_cycles.py
"""

from __future__ import annotations
import math
from pathlib import Path
import numpy as np
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / 'public' / 'models'
TEX_DIR = ROOT / 'public' / 'textures'
MODELS_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)


def t2b(tx: float, ty: float, tz: float) -> tuple[float, float, float]:
    """Three.js Y-up (tx, ty, tz) -> Blender Z-up (tx, -tz, ty)."""
    return (tx, -tz, ty)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 96, bounces: int = 6) -> None:
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        gpu = False
        for d in prefs.devices:
            if d.type == 'METAL':
                d.use = True
                gpu = True
        scene.cycles.device = 'GPU' if gpu else 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'

    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = bounces + 2
    scene.cycles.diffuse_bounces = bounces
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 2
    scene.cycles.sample_clamp_indirect = 10.0
    scene.render.bake.margin = 8
    scene.render.bake.use_clear = True
    print(f'[CYCLES SPILLWAY] Device={scene.cycles.device} samples={samples} diffuse_bounces={bounces}')


def make_pbr_mat(name: str, rgb: tuple[float, float, float], roughness: float = 0.85, metallic: float = 0.05):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    return mat


def build_box_t(
    bm: bmesh.types.BMesh,
    min_x: float, min_y: float, min_z: float,
    max_x: float, max_y: float, max_z: float,
    bevel: float = 0.06,
) -> None:
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    cz = (min_z + max_z) * 0.5
    sx = max_x - min_x
    sy = max_y - min_y
    sz = max_z - min_z
    mat = Matrix.Translation((cx, -cz, cy)) @ Matrix.Diagonal((sx, sz, sy, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    if bevel > 0:
        verts = ret['verts']
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)


def build_rotated_box_t(
    bm: bmesh.types.BMesh,
    cx: float, cy: float, cz: float,
    sx: float, sy: float, sz: float,
    rx_rad: float = 0.0,
) -> None:
    # Three.js rotation.x = rx_rad -> Blender rotation around X by rx_rad (with Y=-Z, Z=Y mapping, +rx_t == +rx_b)
    mat = Matrix.Translation((cx, -cz, cy)) @ Matrix.Rotation(rx_rad, 4, 'X') @ Matrix.Diagonal((sx, sz, sy, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)


def build_pipe_z_t(
    bm: bmesh.types.BMesh,
    cx: float, cy: float, cz: float,
    radius: float, length_z: float, segments: int = 12,
) -> None:
    # Cylinder running along Three.js Z == Blender Y axis (rotate default Blender Z-cyl by 90 deg around X)
    mat = Matrix.Translation((cx, -cz, cy)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X')
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=length_z,
        matrix=mat,
    )


def smart_uv_unwrap(obj, uv_name: str, angle_limit: float = 58.0, island_margin: float = 0.010) -> None:
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    if uv_name not in obj.data.uv_layers:
        obj.data.uv_layers.new(name=uv_name)
    obj.data.uv_layers.active = obj.data.uv_layers[uv_name]
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle_limit), island_margin=island_margin)
    bpy.ops.object.mode_set(mode='OBJECT')
    obj.select_set(False)


def bake_float_pass(obj, bake_type: str, size: int, uv_name: str, use_direct: bool, use_indirect: bool) -> np.ndarray:
    img = bpy.data.images.new(name=f'tmp_{bake_type}', width=size, height=size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    temp_nodes = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat:
            continue
        mat.use_nodes = True
        nt = mat.node_tree
        for n in nt.nodes:
            n.select = False
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = img
        tn.select = True
        nt.nodes.active = tn
        temp_nodes.append((nt, tn))

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.data.uv_layers.active = obj.data.uv_layers[uv_name]
    obj.data.uv_layers[uv_name].active_render = True

    scene = bpy.context.scene
    scene.render.bake.use_pass_direct = use_direct
    scene.render.bake.use_pass_indirect = use_indirect
    scene.render.bake.use_pass_color = False

    print(f'[CYCLES BAKE] {bake_type} ({size}x{size}) direct={use_direct} indirect={use_indirect}...')
    bpy.ops.object.bake(type=bake_type, margin=8)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(-1, 4)[:, :3].copy()

    for nt, tn in temp_nodes:
        nt.nodes.remove(tn)
    bpy.data.images.remove(img)
    return px


def attach_ao_to_materials(obj, ao_img) -> None:
    grp_name = 'glTF Material Output'
    if grp_name not in bpy.data.node_groups:
        ng = bpy.data.node_groups.new(grp_name, 'ShaderNodeTree')
        ng.interface.new_socket(name='Occlusion', in_out='INPUT', socket_type='NodeSocketFloat')
    else:
        ng = bpy.data.node_groups[grp_name]

    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        uv_node = nt.nodes.new('ShaderNodeUVMap')
        uv_node.uv_map = 'UVLightMap'
        ao_node = nt.nodes.new('ShaderNodeTexImage')
        ao_node.image = ao_img
        ao_node.image.colorspace_settings.name = 'Non-Color'
        nt.links.new(uv_node.outputs['UV'], ao_node.inputs['Vector'])
        grp_node = nt.nodes.new('ShaderNodeGroup')
        grp_node.node_tree = ng
        nt.links.new(ao_node.outputs['Color'], grp_node.inputs['Occlusion'])


def main() -> None:
    reset_scene()
    setup_cycles_metal(samples=96, bounces=6)

    # Mars Dusk World Sky matching SUN_PRESETS[0] ('mars-dusk')!
    world = bpy.data.worlds.new('MarsDuskWorld')
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.24, 0.20, 0.24, 1.0)
    bg.inputs['Strength'].default_value = 0.55

    # Mars Dusk Directional Sun: Three.js dir = normalize(0.46, 0.45, -0.76) -> Blender (0.46, +0.76, 0.45)
    sun_data = bpy.data.lights.new('MarsSun', type='SUN')
    sun_data.energy = 6.4
    sun_data.color = (1.0, 0.72, 0.52)
    sun_data.angle = math.radians(3.0)
    sun_obj = bpy.data.objects.new('MarsSun', sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_from_b = Vector((0.46, 0.76, 0.45)).normalized()
    sun_obj.rotation_euler = (-sun_from_b).to_track_quat('-Z', 'Y').to_euler()

    # Materials with calibrated linear albedos so 6-bounce Mars Dusk GI produces rich warm/cool contrast
    mat_warm_conc = make_pbr_mat('SpillwayWestWarm', (0.44, 0.34, 0.26), roughness=0.88, metallic=0.04)
    mat_cool_conc = make_pbr_mat('SpillwayEastTeal', (0.24, 0.36, 0.40), roughness=0.86, metallic=0.05)
    mat_roof_conc = make_pbr_mat('SpillwayRoofConc', (0.34, 0.33, 0.32), roughness=0.90, metallic=0.05)
    mat_steel     = make_pbr_mat('SpillwaySteelTrim', (0.14, 0.16, 0.18), roughness=0.50, metallic=0.74)
    mat_rust      = make_pbr_mat('SpillwaySteelRust', (0.26, 0.15, 0.10), roughness=0.76, metallic=0.42)
    mat_pipe      = make_pbr_mat('SpillwaySteelPipe', (0.20, 0.24, 0.27), roughness=0.44, metallic=0.72)
    mat_hazard    = make_pbr_mat('SpillwayHazardAmber', (0.64, 0.38, 0.08), roughness=0.62, metallic=0.18)

    tun_x = -4.0
    tun_floor = 0.0
    tun_hw = 13.5
    tun_h = 14.8

    # Temporary Martian ochre sand floor bounce-plane ONLY for Cycles raytracing (excluded from exported GLB!)
    bm_floor = bmesh.new()
    build_box_t(bm_floor, tun_x - 36, -1.5, -92, tun_x + 36, 0.22, 42, bevel=0.0)
    me_floor = bpy.data.meshes.new('BounceSandFloor')
    bm_floor.to_mesh(me_floor)
    bm_floor.free()
    floor_obj = bpy.data.objects.new('BounceSandFloor', me_floor)
    floor_obj.data.materials.append(make_pbr_mat('BounceSand', (0.58, 0.44, 0.30), roughness=0.95, metallic=0.0))
    bpy.context.collection.objects.link(floor_obj)

    parts = []

    def add_arch_part(name: str, bm: bmesh.types.BMesh, mat):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        obj = bpy.data.objects.new(name, me)
        obj.data.materials.append(mat)
        bpy.context.collection.objects.link(obj)
        parts.append(obj)
        return obj

    # 1) West Wall + curb, East Wall + curb
    bm_w = bmesh.new()
    build_box_t(bm_w, tun_x - tun_hw - 3.5, tun_floor - 4.0, -52, tun_x - tun_hw, tun_floor + tun_h + 3.0, 6, bevel=0.14)
    build_box_t(bm_w, tun_x - tun_hw, tun_floor - 0.5, -52, tun_x - tun_hw + 1.15, tun_floor + 1.35, 6, bevel=0.12)
    add_arch_part('WestWall', bm_w, mat_warm_conc)

    bm_e = bmesh.new()
    build_box_t(bm_e, tun_x + tun_hw, tun_floor - 4.0, -52, tun_x + tun_hw + 3.5, tun_floor + tun_h + 3.0, 6, bevel=0.14)
    build_box_t(bm_e, tun_x + tun_hw - 1.15, tun_floor - 0.5, -52, tun_x + tun_hw, tun_floor + 1.35, 6, bevel=0.12)
    add_arch_part('EastWall', bm_e, mat_cool_conc)

    # 2) Coffered Roof Bays, Buttress Pillars & Haunches, Overhead Gantry I-Beams, Louvers, Pipes & Rub-Rails!
    bm_r = bmesh.new()
    bm_pw = bmesh.new()
    bm_pe = bmesh.new()
    bm_st = bmesh.new()
    bm_rust = bmesh.new()
    bm_pipe = bmesh.new()
    bm_haz = bmesh.new()

    roof_spans = [(-3.0, 6.0), (-20.0, -12.5), (-37.0, -29.5), (-52.0, -46.0)]
    for (z0, z1) in roof_spans:
        build_box_t(bm_r, tun_x - tun_hw - 3.5, tun_floor + tun_h, z0, tun_x + tun_hw + 3.5, tun_floor + tun_h + 3.2, z1, bevel=0.16)
        build_box_t(bm_r, tun_x - tun_hw, tun_floor + tun_h - 0.85, z0, tun_x + tun_hw, tun_floor + tun_h, z0 + 0.9, bevel=0.08)
        build_box_t(bm_r, tun_x - tun_hw, tun_floor + tun_h - 0.85, z1 - 0.9, tun_x + tun_hw, tun_floor + tun_h, z1, bevel=0.08)
        build_box_t(bm_st, tun_x - tun_hw - 0.1, tun_floor + tun_h - 0.92, z0 - 0.12, tun_x + tun_hw + 0.1, tun_floor + tun_h - 0.52, z0 + 0.25, bevel=0.04)
        build_box_t(bm_st, tun_x - tun_hw - 0.1, tun_floor + tun_h - 0.92, z1 - 0.25, tun_x + tun_hw + 0.1, tun_floor + tun_h - 0.52, z1 + 0.12, bevel=0.04)

        zm = (z0 + z1) * 0.5
        build_box_t(bm_pw, tun_x - tun_hw, tun_floor - 1.5, zm - 1.35, tun_x - tun_hw + 1.9, tun_floor + tun_h, zm + 1.35, bevel=0.14)
        build_box_t(bm_pw, tun_x - tun_hw + 1.5, tun_floor + tun_h - 2.6, zm - 1.05, tun_x - tun_hw + 3.2, tun_floor + tun_h, zm + 1.05, bevel=0.12)

        build_box_t(bm_pe, tun_x + tun_hw - 1.9, tun_floor - 1.5, zm - 1.35, tun_x + tun_hw, tun_floor + tun_h, zm + 1.35, bevel=0.14)
        build_box_t(bm_pe, tun_x + tun_hw - 3.2, tun_floor + tun_h - 2.6, zm - 1.05, tun_x + tun_hw - 1.5, tun_floor + tun_h, zm + 1.05, bevel=0.12)

    # Overhead ribbed steel gantry I-beams & flanges (previously 16 separate Three.js draw calls -> now Cycles-baked!)
    for gz in (4.2, -1.2, -13.5, -18.8, -30.5, -35.8, -47.2, -50.8):
        build_box_t(bm_st, tun_x - 13.5, 13.96, gz - 0.29, tun_x + 13.5, 14.68, gz + 0.29, bevel=0.03)
        build_box_t(bm_rust, tun_x - 13.4, 13.86, gz - 0.48, tun_x + 13.4, 14.02, gz + 0.48, bevel=0.02)

    # Angled architectural skylight louver baffles (casts crisp sculpted shadows AND catches real Cycles bounce!)
    for (z_start, z_end) in ((-12.0, -3.5), (-29.0, -20.5), (-45.5, -37.5)):
        for k in range(3):
            lz = z_start + ((k + 0.5) / 3.0) * (z_end - z_start)
            build_rotated_box_t(bm_st, tun_x, 14.78, lz, 26.8, 0.62, 0.18, rx_rad=0.28)

    # Twin longitudinal overhead coolant conduits, armored lower impact rub-rails, amber safety stripes & buttresses!
    for (wx, inward) in ((-17.25, 1.0), (9.25, -1.0)):
        for (dy, rad) in ((11.6, 0.34), (10.6, 0.24)):
            build_pipe_z_t(bm_pipe, wx + inward * 0.52, dy, -23.0, rad, 57.5, segments=10)
        # Armored steel rub-rail
        rx = wx + inward * 0.22
        build_box_t(bm_st, rx - 0.16, 1.67, -51.6, rx + 0.16, 2.03, 5.6, bevel=0.02)
        # Amber safety stripe
        sx = wx + inward * 0.39
        build_box_t(bm_haz, sx - 0.04, 1.78, -51.5, sx + 0.04, 1.92, 5.5, bevel=0.0)
        # Wall hanger brackets & concrete plinth buttresses
        bz = 3.5
        while bz >= -49.5:
            hx = wx + inward * 0.56
            build_box_t(bm_rust, hx - 0.575, 10.96, bz - 0.21, hx + 0.575, 11.24, bz + 0.21, bevel=0.02)
            px = wx + inward * 0.36
            build_box_t(bm_st, px - 0.34, -0.45, bz - 0.36, px + 0.34, 2.75, bz + 0.36, bevel=0.03)
            bz -= 8.8

    add_arch_part('RoofBeams', bm_r, mat_roof_conc)
    add_arch_part('WestPillars', bm_pw, mat_warm_conc)
    add_arch_part('EastPillars', bm_pe, mat_cool_conc)
    add_arch_part('SteelTrim', bm_st, mat_steel)
    add_arch_part('SteelRust', bm_rust, mat_rust)
    add_arch_part('CoolantPipes', bm_pipe, mat_pipe)
    add_arch_part('HazardStripes', bm_haz, mat_hazard)

    # 3) Real Cycles Area Lights for the glowing sodium-amber (West) and cyan-teal (East) wall strips!
    area_lights = []
    beacon_zs = [1.5, -16.2, -33.2, -49.0]
    for i, bz in enumerate(beacon_zs):
        lw = bpy.data.lights.new(f'AmberStrip_{i}', type='AREA')
        lw.shape = 'RECTANGLE'
        lw.size = 3.2
        lw.size_y = 1.4
        lw.energy = 2400.0
        lw.color = (1.0, 0.38, 0.10)
        lo_w = bpy.data.objects.new(f'AmberStrip_{i}', lw)
        lo_w.location = t2b(tun_x - tun_hw + 2.25, tun_floor + 5.8, bz)
        lo_w.rotation_euler = Vector((1.0, 0.0, -0.10)).normalized().to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo_w)
        area_lights.append(lo_w)

        le = bpy.data.lights.new(f'CyanStrip_{i}', type='AREA')
        le.shape = 'RECTANGLE'
        le.size = 3.2
        le.size_y = 1.2
        le.energy = 1750.0
        le.color = (0.14, 0.84, 0.96)
        lo_e = bpy.data.objects.new(f'CyanStrip_{i}', le)
        lo_e.location = t2b(tun_x + tun_hw - 2.25, tun_floor + 4.9, bz)
        lo_e.rotation_euler = Vector((-1.0, 0.0, -0.10)).normalized().to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo_e)
        area_lights.append(lo_e)

    # Join entire static Spillway Gallery into ONE single multi-material mesh!
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    gallery_obj = bpy.context.active_object
    gallery_obj.name = 'SpillwayGallery'

    smart_uv_unwrap(gallery_obj, 'UVMap', angle_limit=55.0, island_margin=0.008)
    smart_uv_unwrap(gallery_obj, 'UVLightMap', angle_limit=58.0, island_margin=0.012)

    tex_size = 2048

    # PASS A: Mars Dusk Sun + Sky 6-Bounce INDIRECT ONLY (area lights OFF -> ZERO double-baked hard sun triangle!)
    for al in area_lights:
        al.hide_render = True
    pass_a = bake_float_pass(gallery_obj, 'DIFFUSE', tex_size, 'UVLightMap', use_direct=False, use_indirect=True)

    # PASS B: Warm Sodium-Amber & Cool Marine-Cyan Rectangular Area Strips DIRECT + 6-Bounce INDIRECT!
    sun_obj.hide_render = True
    bg.inputs['Strength'].default_value = 0.0
    for al in area_lights:
        al.hide_render = False
    pass_b = bake_float_pass(gallery_obj, 'DIFFUSE', tex_size, 'UVLightMap', use_direct=True, use_indirect=True)

    # Combine smoothly in linear float32 -> gamma-encoded 2048x2048 lightmap (no clipping, buttery dark gradients!)
    combined_lin = pass_a * 1.15 + pass_b * 0.95
    rgb_enc = np.power(np.clip(combined_lin / 2.6, 0.0, 1.0), 1.0 / 2.2)
    out_px = np.ones((rgb_enc.shape[0], 4), dtype=np.float32)
    out_px[:, :3] = rgb_enc

    lm_img = bpy.data.images.new(name='SpillwayLightmap2K', width=tex_size, height=tex_size, alpha=False)
    lm_img.colorspace_settings.name = 'Non-Color'
    lm_img.pixels.foreach_set(out_px.ravel())
    lm_path = TEX_DIR / 'spillway_lightmap.png'
    lm_img.filepath_raw = str(lm_path)
    lm_img.file_format = 'PNG'
    lm_img.save()
    print(f'[CYCLES SPILLWAY] Saved {lm_path.name} ({lm_path.stat().st_size / 1024:.1f} KB)')

    # PASS C: 2048x2048 Cycles Raytraced Contact AO across walls, gantry beams, louvers, pipes & buttresses!
    ao_px = bake_float_pass(gallery_obj, 'AO', tex_size, 'UVLightMap', use_direct=True, use_indirect=True)
    ao_out = np.ones((ao_px.shape[0], 4), dtype=np.float32)
    ao_out[:, :3] = np.clip(ao_px, 0.0, 1.0)
    ao_img = bpy.data.images.new(name='SpillwayAO2K', width=tex_size, height=tex_size, alpha=False)
    ao_img.colorspace_settings.name = 'Non-Color'
    ao_img.pixels.foreach_set(ao_out.ravel())
    ao_path = TEX_DIR / 'spillway_ao.png'
    ao_img.filepath_raw = str(ao_path)
    ao_img.file_format = 'PNG'
    ao_img.save()
    print(f'[CYCLES SPILLWAY] Saved {ao_path.name} ({ao_path.stat().st_size / 1024:.1f} KB)')

    attach_ao_to_materials(gallery_obj, ao_img)

    # Export clean merged Spillway Gallery GLB (7 material primitives -> 7 draw calls instead of ~95!)
    bpy.ops.object.select_all(action='DESELECT')
    gallery_obj.select_set(True)
    bpy.context.view_layer.objects.active = gallery_obj
    out_glb = MODELS_DIR / 'spillway_gallery.glb'
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_yup=True,
    )
    print(f'[CYCLES SPILLWAY] Exported {out_glb.name} ({out_glb.stat().st_size / 1024:.1f} KB, tris={len(gallery_obj.data.polygons)})')


if __name__ == '__main__':
    main()
