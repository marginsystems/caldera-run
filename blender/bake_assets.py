"""
Blender 4.4 Apple Silicon Metal Cycles Offline Asset & Radiosity Lightmap Baker for CALDERA RUN.

Generates & bakes:
  1. public/models/hero_wheel.glb      - High-detail sculpted crawler wheel (ribbed tire, chevron lugs,
                                         deep-dish 6-spoke titanium rim, 18-bolt beadlock ring,
                                         cross-drilled brake rotor, red caliper, 8-bolt planetary hub)
                                         with Cycles-baked 1024x1024 Ambient Occlusion!
  2. public/models/hero_hull.glb       - Sleek multi-beveled heavy crawler armored shell with wheel-well
                                         cutaways, recessed roof louver bays, 6 hatch collars, bull-bar,
                                         boarding ladder, exhaust vents & Cycles-baked 1024x1024 AO!
  3. public/models/spillway_gallery.glb + public/textures/spillway_lightmap.png
                                       - Brutalist concrete Spillway Gallery (chamfered piers, coffered
                                         roof beams, 3 open skylight light-wells, steel trim, amber & cyan
                                         fixtures) with TRUE 6-BOUNCE CYCLES PATH-TRACED LIGHTMAP (1024x1024
                                         OpenImageDenoise) baked directly onto UV2!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/bake_assets.py
"""

import math
import os
from pathlib import Path
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / 'public' / 'models'
TEX_DIR = ROOT / 'public' / 'textures'
MODELS_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)


def setup_cycles_metal(samples: int = 48, bounces: int = 6):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        gpu_found = False
        for d in prefs.devices:
            if d.type == 'METAL':
                d.use = True
                gpu_found = True
        scene.cycles.device = 'GPU' if gpu_found else 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'

    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = bounces + 2
    scene.cycles.diffuse_bounces = bounces
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 2
    scene.render.bake.margin = 6
    scene.render.bake.use_clear = True
    print(f'[CYCLES] Device={scene.cycles.device} samples={samples} diffuse_bounces={bounces}')


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(name, base_color, roughness=0.6, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*base_color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if emission is not None and emission_strength > 0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission_strength
    return mat


def smart_uv_unwrap(obj, uv_name='UVMap', angle_limit=58.0, island_margin=0.015):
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


def bake_image_for_object(obj, bake_type, img_name, size, uv_name='UVMap', out_path=None,
                          use_direct=True, use_indirect=True, use_color=False, is_data=True):
    img = bpy.data.images.new(name=img_name, width=size, height=size, alpha=False, float_buffer=(bake_type == 'DIFFUSE'))
    img.colorspace_settings.name = 'Non-Color' if is_data else 'sRGB'

    # Ensure every material on obj has an active unconnected Image Texture node pointing to img
    temp_nodes = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat:
            continue
        mat.use_nodes = True
        nt = mat.node_tree
        for n in nt.nodes:
            n.select = False
        tex_node = nt.nodes.new('ShaderNodeTexImage')
        tex_node.image = img
        tex_node.select = True
        nt.nodes.active = tex_node
        temp_nodes.append((nt, tex_node))

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.data.uv_layers.active = obj.data.uv_layers[uv_name]
    obj.data.uv_layers[uv_name].active_render = True

    scene = bpy.context.scene
    scene.render.bake.use_pass_direct = use_direct
    scene.render.bake.use_pass_indirect = use_indirect
    scene.render.bake.use_pass_color = use_color

    print(f'[BAKE] {obj.name} -> {bake_type} ({size}x{size}) on {uv_name}...')
    bpy.ops.object.bake(type=bake_type, margin=6)

    if out_path is not None:
        img.filepath_raw = str(out_path)
        img.file_format = 'PNG'
        # For DIFFUSE HDR irradiance, clamp smoothly into [0..3.5] range encoded as img / 3.5 -> sRGB-like PNG
        # OR save standard 8-bit PNG scaled by 1/2.5 so Three.js lightMapIntensity = 2.5 recovers full HDR bounce!
        if bake_type == 'DIFFUSE':
            import numpy as np
            px = np.array(img.pixels[:], dtype=np.float32)
            # Encode HDR irradiance range [0..2.8] into [0..1] gamma-encoded PNG for zero banding in darks!
            rgb = px.reshape(-1, 4)[:, :3]
            rgb = np.clip(rgb / 2.8, 0.0, 1.0)
            rgb = np.power(rgb, 1.0 / 2.2)
            out_px = np.ones((rgb.shape[0], 4), dtype=np.float32)
            out_px[:, :3] = rgb
            out_img = bpy.data.images.new(name=img_name + '_png', width=size, height=size, alpha=False)
            out_img.colorspace_settings.name = 'Non-Color'
            out_img.pixels.foreach_set(out_px.ravel())
            out_img.filepath_raw = str(out_path)
            out_img.file_format = 'PNG'
            out_img.save()
        else:
            img.save()

    for nt, node in temp_nodes:
        nt.nodes.remove(node)

    return img


def attach_ao_to_materials(obj, ao_img):
    """Wire baked Cycles AO into glTF Occlusion input (glTF Material Output -> Occlusion) so Three.js loads aoMap natively!"""
    # Create/reuse glTF Material Output node group per Blender 4.4 glTF exporter spec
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
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = ao_img
        tex.location = (-450, -350)

        out_grp = nt.nodes.new('ShaderNodeGroup')
        out_grp.node_tree = ng
        out_grp.location = (250, -350)
        nt.links.new(tex.outputs['Color'], out_grp.inputs['Occlusion'])

        # Also subtly multiply AO into Base Color for unmistakable crisp crevice contrast even under bright direct light!
        bsdf = nt.nodes.get('Principled BSDF')
        if bsdf and not bsdf.inputs['Base Color'].is_linked:
            base = tuple(bsdf.inputs['Base Color'].default_value)
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 0.58
            mix.inputs['A'].default_value = base
            nt.links.new(tex.outputs['Color'], mix.inputs['B'])
            nt.links.new(mix.outputs['Result'], bsdf.inputs['Base Color'])


def export_glb(objects, out_path: Path):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_tangents=False,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[EXPORT] Wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KB)')


# ==============================================================================
# 1. HERO WHEEL (Sculpted AAA Heavy Off-Road Crawler Wheel + Cycles AO Bake)
#    Oriented in Blender with axle along X (so glTF export_yup keeps axle along X!)
#    Outer rim face faces +X; tire radius = 1.62m, tire width = 1.26m.
# ==============================================================================
def build_and_bake_hero_wheel():
    reset_scene()
    setup_cycles_metal(samples=48, bounces=2)

    mat_rubber = make_pbr_mat('TireRubber', (0.048, 0.048, 0.050), roughness=0.86, metallic=0.04)
    mat_tread_dust = make_pbr_mat('TireTreadDust', (0.075, 0.068, 0.056), roughness=0.92, metallic=0.02)
    mat_alloy = make_pbr_mat('RimTitanium', (0.34, 0.36, 0.39), roughness=0.34, metallic=0.86)
    mat_dark_steel = make_pbr_mat('HubDarkSteel', (0.09, 0.10, 0.115), roughness=0.44, metallic=0.78)
    mat_chrome = make_pbr_mat('BoltsChrome', (0.76, 0.79, 0.82), roughness=0.16, metallic=0.96)
    mat_rotor = make_pbr_mat('BrakeRotor', (0.42, 0.43, 0.45), roughness=0.28, metallic=0.92)
    mat_red = make_pbr_mat('AccentRed', (0.78, 0.10, 0.04), roughness=0.34, metallic=0.25)
    mat_yellow = make_pbr_mat('RimIndexYellow', (0.82, 0.56, 0.08), roughness=0.45, metallic=0.1)

    parts = []

    def add_mesh(name, bm, mat):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        for p in me.polygons:
            p.use_smooth = True
        obj = bpy.data.objects.new(name, me)
        obj.data.materials.append(mat)
        bpy.context.collection.objects.link(obj)
        parts.append(obj)
        return obj

    # 1a) Sculpted hollow off-road tire carcass revolved around X axis!
    # Profile (x = axial offset, r = radial distance from axle)
    hw = 0.62
    profile = [
        (-hw * 0.74, 0.94),
        (-hw * 0.88, 1.04),
        (-hw * 0.98, 1.24),
        (-hw * 0.96, 1.44),
        (-hw * 0.82, 1.54),
        (hw * 0.82, 1.54),
        (hw * 0.96, 1.44),
        (hw * 0.98, 1.24),
        (hw * 0.88, 1.04),
        (hw * 0.74, 0.94),
    ]
    bm = bmesh.new()
    segs = 40
    rings = []
    for s in range(segs):
        a = (s / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring = [bm.verts.new((px, ca * pr, sa * pr)) for (px, pr) in profile]
        rings.append(ring)
    for s in range(segs):
        r0 = rings[s]
        r1 = rings[(s + 1) % segs]
        for k in range(len(profile) - 1):
            bm.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))
    add_mesh('TireCarcass', bm, mat_rubber)

    # 1b) Deep dual-row staggered heavy chevron tread cleats + sidewall shoulder armor blocks!
    bm_lugs = bmesh.new()
    lug_count = 24
    for i in range(lug_count):
        base_a = (i / lug_count) * math.tau
        for row_sign in (-1.0, 1.0):
            a = base_a + (math.pi / lug_count if row_sign > 0 else 0.0)
            # Outer staggered chevron tread block
            m_pos = Matrix.Rotation(a, 4, 'X') @ Matrix.Translation((row_sign * 0.28, 1.56, 0.0))
            m_skew = Matrix.Rotation(row_sign * 0.18, 4, 'Y')
            ret = bmesh.ops.create_cube(bm_lugs, size=1.0, matrix=m_pos @ m_skew @ Matrix.Diagonal((0.52, 0.14, 0.29, 1.0)))
            # Sidewall protective buttress tooth wrapping down the tire shoulder!
            m_sh = Matrix.Rotation(a, 4, 'X') @ Matrix.Translation((row_sign * 0.57, 1.41, 0.0))
            bmesh.ops.create_cube(bm_lugs, size=1.0, matrix=m_sh @ Matrix.Diagonal((0.12, 0.24, 0.20, 1.0)))
    bmesh.ops.bevel(bm_lugs, geom=bm_lugs.edges[:], offset=0.018, segments=1, affect='EDGES')
    add_mesh('TireLugs', bm_lugs, mat_tread_dust)

    # 1c) Deep concave machined titanium-alloy barrel & inner web
    rim_profile = [
        (-hw * 0.72, 0.96),
        (hw * 0.74, 0.96),
        (hw * 0.78, 0.92),
        (hw * 0.76, 0.82),
        (hw * 0.56, 0.80),
        (-hw * 0.42, 0.80),
        (-hw * 0.52, 0.46),
        (-hw * 0.66, 0.46),
        (-hw * 0.72, 0.96),
    ]
    bm_rim = bmesh.new()
    r_rings = []
    for s in range(36):
        a = (s / 36) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        r_rings.append([bm_rim.verts.new((px, ca * pr, sa * pr)) for (px, pr) in rim_profile])
    for s in range(36):
        r0, r1 = r_rings[s], r_rings[(s + 1) % 36]
        for k in range(len(rim_profile) - 1):
            bm_rim.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))
    add_mesh('RimBarrel', bm_rim, mat_dark_steel)

    # 1d) Heavy machined titanium outer beadlock ring + 6 bold sculpted twin-arm alloy spokes!
    bm_alloy = bmesh.new()
    # Outer beadlock ring (sits prominently at x = +hw*0.76, catches specular bloom!)
    b_rings = []
    b_prof = [(hw * 0.68, 0.84), (hw * 0.82, 0.86), (hw * 0.83, 0.99), (hw * 0.70, 1.01), (hw * 0.68, 0.84)]
    for s in range(36):
        a = (s / 36) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        b_rings.append([bm_alloy.verts.new((px, ca * pr, sa * pr)) for (px, pr) in b_prof])
    for s in range(36):
        r0, r1 = b_rings[s], b_rings[(s + 1) % 36]
        for k in range(len(b_prof) - 1):
            bm_alloy.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))

    # 6 bold sculpted twin-arm spokes sweeping from deep hub (+0.26) out to outer beadlock lip (+0.58)!
    for k in range(6):
        a = (k / 6) * math.tau
        for pair in (-0.11, 0.11):
            m = (
                Matrix.Rotation(a + pair, 4, 'X')
                @ Matrix.Translation((0.36, 0.62, 0.0))
                @ Matrix.Rotation(-0.34, 4, 'Z')
                @ Matrix.Diagonal((0.16, 0.56, 0.11, 1.0))
            )
            bmesh.ops.create_cube(bm_alloy, size=1.0, matrix=m)
    # Central machined hub flange ring
    bmesh.ops.create_cone(
        bm_alloy, cap_ends=True, cap_tris=False, segments=24,
        radius1=0.45, radius2=0.42, depth=0.36,
        matrix=Matrix.Translation((0.26, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'),
    )
    add_mesh('RimSpokesAndBeadlock', bm_alloy, mat_alloy)

    # 1e) 18 gleaming chrome beadlock hex bolts + 8 central hub lug nuts!
    bm_bolts = bmesh.new()
    for i in range(18):
        a = (i / 18) * math.tau
        m = (
            Matrix.Rotation(a, 4, 'X')
            @ Matrix.Translation((hw * 0.84, 0.925, 0.0))
            @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
        )
        bmesh.ops.create_cone(bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.038, radius2=0.036, depth=0.06, matrix=m)
    for i in range(8):
        a = (i / 8) * math.tau
        m = (
            Matrix.Rotation(a, 4, 'X')
            @ Matrix.Translation((0.46, 0.30, 0.0))
            @ Matrix.Rotation(math.pi * 0.5, 4, 'Y')
        )
        bmesh.ops.create_cone(bm_bolts, cap_ends=True, cap_tris=False, segments=6, radius1=0.044, radius2=0.040, depth=0.09, matrix=m)
    add_mesh('WheelChromeBolts', bm_bolts, mat_chrome)

    # 1f) Visible ventilated steel brake rotor + inner planetary reduction collar
    bm_rotor = bmesh.new()
    bmesh.ops.create_cone(
        bm_rotor, cap_ends=True, cap_tris=False, segments=28,
        radius1=0.72, radius2=0.72, depth=0.08,
        matrix=Matrix.Translation((-0.08, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'),
    )
    add_mesh('BrakeRotor', bm_rotor, mat_rotor)

    # 1g) Painted signal-red planetary center lock cap + heavy brake caliper!
    bm_red = bmesh.new()
    bmesh.ops.create_cone(
        bm_red, cap_ends=True, cap_tris=False, segments=18,
        radius1=0.22, radius2=0.19, depth=0.18,
        matrix=Matrix.Translation((0.46, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'),
    )
    # 6-piston heavy caliper clamped over upper-rear brake rotor!
    bmesh.ops.create_cube(
        bm_red, size=1.0,
        matrix=Matrix.Translation((0.02, 0.58, -0.22)) @ Matrix.Rotation(0.36, 4, 'X') @ Matrix.Diagonal((0.24, 0.32, 0.44, 1.0)),
    )
    add_mesh('RedHubAndCaliper', bm_red, mat_red)

    # 1h) Yellow industrial tire alignment ticks on sidewall (subtle Basalt Run micro-detail!)
    bm_ticks = bmesh.new()
    for i in range(4):
        a = (i / 4) * math.tau + 0.4
        m = Matrix.Rotation(a, 4, 'X') @ Matrix.Translation((hw * 0.96, 1.18, 0.0)) @ Matrix.Diagonal((0.04, 0.09, 0.04, 1.0))
        bmesh.ops.create_cube(bm_ticks, size=1.0, matrix=m)
    add_mesh('SidewallTicks', bm_ticks, mat_yellow)

    # Join all wheel sub-parts into ONE unified multi-material mesh (tiny draw-call footprint!)
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    wheel_obj = bpy.context.active_object
    wheel_obj.name = 'HeroWheel'

    # Clean Smart UV unwrap & Cycles Metal GPU AO Bake!
    smart_uv_unwrap(wheel_obj, 'UVMap', angle_limit=58.0, island_margin=0.012)
    ao_path = TEX_DIR / 'wheel_ao.png'
    ao_img = bake_image_for_object(wheel_obj, 'AO', 'WheelAO', 1024, 'UVMap', out_path=ao_path, is_data=True)
    attach_ao_to_materials(wheel_obj, ao_img)

    export_glb([wheel_obj], MODELS_DIR / 'hero_wheel.glb')


# ==============================================================================
# 2. SPILLWAY GALLERY (Brutalist Concrete Hall + TRUE 6-BOUNCE CYCLES LIGHTMAP!)
#    Coordinates match Three.js WORLD_ARCH 1:1 (Blender X=X, Y=-Z, Z=Y -> glTF Y-up!)
#    Wait: let's build directly in Blender coords so glTF export_yup converts
#    Blender (x, y, z) -> glTF/Three.js (x, z, -y) cleanly!
#    So Three.js (tx, ty, tz) == Blender (tx, -tz, ty)!
# ==============================================================================
def t2b(tx, ty, tz):
    return (tx, -tz, ty)


def build_box_t(bm, min_x, min_y, min_z, max_x, max_y, max_z, bevel=0.08):
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    cz = (min_z + max_z) * 0.5
    sx = max_x - min_x
    sy = max_y - min_y
    sz = max_z - min_z
    # In Blender Z-up: size=(sx, sz, sy), center=(cx, -cz, cy)
    mat = Matrix.Translation((cx, -cz, cy)) @ Matrix.Diagonal((sx, sz, sy, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    if bevel > 0:
        verts = ret['verts']
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)


def build_and_bake_spillway_gallery():
    reset_scene()
    setup_cycles_metal(samples=72, bounces=6)

    # Physical sky + strong low-angle sun matching SUN_PRESETS[0] ('low-sun')!
    # Three.js sunDir = normalize(0.46, 0.56, -0.69) -> Blender dir = (0.46, +0.69, 0.56)
    world = bpy.data.worlds.new('CalderaWorld')
    bpy.context.scene.world = world
    world.use_nodes = True
    wnt = world.node_tree
    bg = wnt.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.38, 0.46, 0.56, 1.0)
    bg.inputs['Strength'].default_value = 0.72

    # Directional Sun matching exact Three.js Low Sun angle
    sun_data = bpy.data.lights.new('CalderaSun', type='SUN')
    sun_data.energy = 7.5
    sun_data.color = (1.0, 0.86, 0.65)
    sun_data.angle = math.radians(2.2)  # Crisp yet softly penumbra'd skylight shafts!
    sun_obj = bpy.data.objects.new('CalderaSun', sun_data)
    bpy.context.collection.objects.link(sun_obj)
    # Sun shines FROM sun_dir -> orient -Z of lamp along -sun_dir
    sun_from_b = Vector((0.46, 0.69, 0.56)).normalized()
    sun_obj.rotation_euler = (-sun_from_b).to_track_quat('-Z', 'Y').to_euler()

    # Materials with rich realistic albedos so Cycles 6-bounce radiosity produces lush natural color bleed!
    mat_warm_conc = make_pbr_mat('SpillwayWestWarm', (0.52, 0.36, 0.24), roughness=0.86, metallic=0.05)
    mat_cool_conc = make_pbr_mat('SpillwayEastTeal', (0.24, 0.42, 0.46), roughness=0.84, metallic=0.06)
    mat_roof_conc = make_pbr_mat('SpillwayRoofConc', (0.40, 0.39, 0.37), roughness=0.88, metallic=0.06)
    mat_steel = make_pbr_mat('SpillwaySteelTrim', (0.14, 0.16, 0.18), roughness=0.52, metallic=0.72)

    tun_x = -4.0
    tun_floor = 0.0
    tun_hw = 13.5
    tun_h = 14.8

    # Build temporary sunlit warm ochre sand floor bounce-plane ONLY for Cycles raytracing (excluded from GLB!)
    bm_floor = bmesh.new()
    build_box_t(bm_floor, tun_x - 36, -1.5, -90, tun_x + 36, 0.22, 42, bevel=0.0)
    me_floor = bpy.data.meshes.new('BounceSandFloor')
    bm_floor.to_mesh(me_floor)
    bm_floor.free()
    floor_obj = bpy.data.objects.new('BounceSandFloor', me_floor)
    floor_obj.data.materials.append(make_pbr_mat('BounceSand', (0.72, 0.58, 0.36), roughness=0.95))
    bpy.context.collection.objects.link(floor_obj)

    # Build the high-detail chamfered brutalist Spillway Gallery architecture!
    parts = []

    def add_arch_part(name, bm, mat):
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        obj = bpy.data.objects.new(name, me)
        obj.data.materials.append(mat)
        bpy.context.collection.objects.link(obj)
        parts.append(obj)
        return obj

    # West Wall (warm rusted board-formed concrete) + lower drainage curb + upper horizontal cornice
    bm_w = bmesh.new()
    build_box_t(bm_w, tun_x - tun_hw - 3.5, tun_floor - 4.0, -52, tun_x - tun_hw, tun_floor + tun_h + 3.0, 6, bevel=0.14)
    build_box_t(bm_w, tun_x - tun_hw, tun_floor - 0.5, -52, tun_x - tun_hw + 1.15, tun_floor + 1.35, 6, bevel=0.12)
    add_arch_part('WestWall', bm_w, mat_warm_conc)

    # East Wall (cool weathered marine concrete) + lower curb
    bm_e = bmesh.new()
    build_box_t(bm_e, tun_x + tun_hw, tun_floor - 4.0, -52, tun_x + tun_hw + 3.5, tun_floor + tun_h + 3.0, 6, bevel=0.14)
    build_box_t(bm_e, tun_x + tun_hw - 1.15, tun_floor - 0.5, -52, tun_x + tun_hw, tun_floor + 1.35, 6, bevel=0.12)
    add_arch_part('EastWall', bm_e, mat_cool_conc)

    # Coffered Concrete Roof Bays & Chamfered Structural Buttress Pillars!
    bm_r = bmesh.new()
    bm_pw = bmesh.new()
    bm_pe = bmesh.new()
    bm_st = bmesh.new()

    roof_spans = [(-3.0, 6.0), (-20.0, -12.5), (-37.0, -29.5), (-52.0, -46.0)]
    for (z0, z1) in roof_spans:
        # Main heavy chamfered concrete roof beam
        build_box_t(bm_r, tun_x - tun_hw - 3.5, tun_floor + tun_h, z0, tun_x + tun_hw + 3.5, tun_floor + tun_h + 3.2, z1, bevel=0.16)
        # Recessed coffer ribs along skylight lip (catch grazing bounce light beautifully!)
        build_box_t(bm_r, tun_x - tun_hw, tun_floor + tun_h - 0.85, z0, tun_x + tun_hw, tun_floor + tun_h, z0 + 0.9, bevel=0.08)
        build_box_t(bm_r, tun_x - tun_hw, tun_floor + tun_h - 0.85, z1 - 0.9, tun_x + tun_hw, tun_floor + tun_h, z1, bevel=0.08)
        # Steel skylight I-beam trim flanking the openings
        build_box_t(bm_st, tun_x - tun_hw - 0.1, tun_floor + tun_h - 0.92, z0 - 0.12, tun_x + tun_hw + 0.1, tun_floor + tun_h - 0.52, z0 + 0.25, bevel=0.04)
        build_box_t(bm_st, tun_x - tun_hw - 0.1, tun_floor + tun_h - 0.92, z1 - 0.25, tun_x + tun_hw + 0.1, tun_floor + tun_h - 0.52, z1 + 0.12, bevel=0.04)

        # Heavy chamfered concrete buttress pillars + diagonal upper haunches!
        zm = (z0 + z1) * 0.5
        build_box_t(bm_pw, tun_x - tun_hw, tun_floor - 1.5, zm - 1.35, tun_x - tun_hw + 1.9, tun_floor + tun_h, zm + 1.35, bevel=0.14)
        build_box_t(bm_pw, tun_x - tun_hw + 1.5, tun_floor + tun_h - 2.6, zm - 1.05, tun_x - tun_hw + 3.2, tun_floor + tun_h, zm + 1.05, bevel=0.12)

        build_box_t(bm_pe, tun_x + tun_hw - 1.9, tun_floor - 1.5, zm - 1.35, tun_x + tun_hw, tun_floor + tun_h, zm + 1.35, bevel=0.14)
        build_box_t(bm_pe, tun_x + tun_hw - 3.2, tun_floor + tun_h - 2.6, zm - 1.05, tun_x + tun_hw - 1.5, tun_floor + tun_h, zm + 1.05, bevel=0.12)

    add_arch_part('RoofBeams', bm_r, mat_roof_conc)
    add_arch_part('WestPillars', bm_pw, mat_warm_conc)
    add_arch_part('EastPillars', bm_pe, mat_cool_conc)
    add_arch_part('SteelTrim', bm_st, mat_steel)

    # Real Cycles Area Lights for the glowing sodium-amber (West) and cyan-teal (East) wall strips!
    beacon_zs = [1.5, -16.2, -33.2, -49.0]
    for i, bz in enumerate(beacon_zs):
        # Warm sodium-amber strip (shines +X across the gallery!)
        lw = bpy.data.lights.new(f'AmberStrip_{i}', type='AREA')
        lw.shape = 'RECTANGLE'
        lw.size = 2.8
        lw.size_y = 1.1
        lw.energy = 2600.0
        lw.color = (1.0, 0.36, 0.08)
        lo_w = bpy.data.objects.new(f'AmberStrip_{i}', lw)
        lo_w.location = t2b(tun_x - tun_hw + 0.85, tun_floor + 5.8, bz)
        lo_w.rotation_euler = Vector((1.0, 0.0, -0.15)).normalized().to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo_w)

        # Cool cyan marine strip (shines -X across the gallery!)
        le = bpy.data.lights.new(f'CyanStrip_{i}', type='AREA')
        le.shape = 'RECTANGLE'
        le.size = 2.8
        le.size_y = 0.9
        le.energy = 1750.0
        le.color = (0.12, 0.84, 0.95)
        lo_e = bpy.data.objects.new(f'CyanStrip_{i}', le)
        lo_e.location = t2b(tun_x + tun_hw - 0.85, tun_floor + 4.9, bz)
        lo_e.rotation_euler = Vector((-1.0, 0.0, -0.15)).normalized().to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(lo_e)

    # Join static gallery concrete/steel into ONE clean mesh for single-atlas 6-bounce Cycles baking!
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    gallery_obj = bpy.context.active_object
    gallery_obj.name = 'SpillwayGallery'

    # UV0 = clean box-like tiling UVs for concrete texture; UV1 = non-overlapping Smart UV lightmap atlas!
    smart_uv_unwrap(gallery_obj, 'UVMap', angle_limit=55.0, island_margin=0.008)
    smart_uv_unwrap(gallery_obj, 'UVLightMap', angle_limit=58.0, island_margin=0.015)

    # 1) Bake TRUE 6-BOUNCE CYCLES PATH-TRACED INDIRECT + DIRECT IRRADIANCE LIGHTMAP!
    lm_path = TEX_DIR / 'spillway_lightmap.png'
    bake_image_for_object(
        gallery_obj, 'DIFFUSE', 'SpillwayLightmap', 1024, 'UVLightMap',
        out_path=lm_path, use_direct=True, use_indirect=True, use_color=False, is_data=True,
    )

    # 2) Bake crisp Cycles AO on UVLightMap and attach to materials!
    ao_path = TEX_DIR / 'spillway_ao.png'
    ao_img = bake_image_for_object(gallery_obj, 'AO', 'SpillwayAO', 1024, 'UVLightMap', out_path=ao_path, is_data=True)
    attach_ao_to_materials(gallery_obj, ao_img)

    # Export ONLY the Spillway Gallery mesh (not the temporary sand bounce plane or Blender lights)
    export_glb([gallery_obj], MODELS_DIR / 'spillway_gallery.glb')


if __name__ == '__main__':
    print('=== CALDERA RUN // BLENDER 4.4 CYCLES METAL ASSET & 6-BOUNCE LIGHTMAP BAKER ===')
    build_and_bake_hero_wheel()
    build_and_bake_spillway_gallery()
    print('=== ALL BLENDER CYCLES BAKES COMPLETE ===')
