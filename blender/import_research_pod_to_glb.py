"""
CR-07 Mobile Exo-Research Pod — OpenCASCADE CAD -> Blender 4.4 Metal GPU Cycles AO -> Game-Ready GLBs!

Converts the new OpenCASCADE B-Rep pressurized research pod hull (`hero_hull.glb`), center
geo-seismic scanner pod (`hero_turret.glb` with named children `TurretBase` & `TurretBarrels`),
and all 9 articulated research machinery GLBs (`hero_solar_yoke`, `hero_solar_panel`,
`hero_dish_yoke`, `hero_dish_parabola`, `hero_lidar_mast`, `hero_lidar_spinner`,
`hero_anemometer`, `hero_hull_fan`, `hero_radiator_louver`), then renders a studio-lit
Blender 4.4 Metal Cycles AgX Engineering Inspection Shot of the complete Exo-Research Pod!

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/import_research_pod_to_glb.py
"""

from __future__ import annotations
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
STL_ROOT = ROOT / 'cad' / 'stl'
MODELS_DIR = ROOT / 'public' / 'models'
TEX_DIR = ROOT / 'public' / 'textures'
RENDER_DIR = ROOT / 'cad' / 'renders'
MODELS_DIR.mkdir(parents=True, exist_ok=True)
TEX_DIR.mkdir(parents=True, exist_ok=True)
RENDER_DIR.mkdir(parents=True, exist_ok=True)

# Material library: (linear_rgb, roughness, metallic, optional_emission_rgb, emission_strength)
RESEARCH_PALETTE: dict[str, tuple[tuple[float, float, float], float, float, tuple[float, float, float] | None, float]] = {
    'HullArmorLight':   ((0.46, 0.49, 0.48), 0.72, 0.14, None, 0.0),         # Weathered military cool light-slate armor
    'HullArmorMid':     ((0.28, 0.31, 0.32), 0.74, 0.22, None, 0.0),         # Basalt Run mid-slate tactical hull plate
    'HullArmorSlate':   ((0.14, 0.16, 0.18), 0.70, 0.30, None, 0.0),         # Deep charcoal armored deck & lower chine
    'HullDarkSteel':    ((0.05, 0.06, 0.07), 0.56, 0.72, None, 0.0),         # Deep forged frame & recesses
    'HullGunmetal':     ((0.14, 0.16, 0.18), 0.48, 0.74, None, 0.0),         # Machined matte gunmetal ribs & frames (zero shimmer!)
    'HullTitanium':     ((0.40, 0.44, 0.48), 0.34, 0.84, None, 0.0),         # Satin brushed titanium trim (zero pixel sparkle!)
    'HullChrome':       ((0.76, 0.80, 0.84), 0.20, 0.94, None, 0.0),         # ISO M24 bolts & chrome shafts
    'HullSignalRed':    ((0.54, 0.10, 0.05), 0.48, 0.20, None, 0.0),         # Weathered crimson tactical slash & shackles
    'HullTeal':         ((0.04, 0.18, 0.20), 0.52, 0.26, None, 0.0),         # Muted expedition slate-teal tactical slash
    'HullHazardYel':    ((0.68, 0.46, 0.05), 0.48, 0.18, None, 0.0),         # Muted industrial safety yellow
    'ArmBronze':        ((0.60, 0.42, 0.20), 0.28, 0.90, None, 0.0),         # Phosphor-bronze trunnion bushings
    'HullArmoredGlass': ((0.03, 0.06, 0.08), 0.05, 0.12, None, 0.0),         # Dark smoked clearcoat optical bridge glass
    'SolarCellBlue':    ((0.015, 0.055, 0.16), 0.11, 0.78, None, 0.0),       # Deep monocrystalline sapphire solar silicon
    'SolarBusGold':     ((0.84, 0.62, 0.18), 0.20, 0.94, None, 0.0),         # Gold-copper collector busbars & RF feed horn
    'HullCabinGlow':    ((1.0, 0.70, 0.34), 0.22, 0.0, (1.0, 0.62, 0.24), 1.6),   # Subtle warm interior lab/HUD console glow
    'HullHeadlight':    ((1.0, 0.94, 0.82), 0.10, 0.0, (1.0, 0.88, 0.66), 5.5),   # Crisp forward floodlamps (no white blowout)
    'HullTaillight':    ((1.0, 0.16, 0.06), 0.14, 0.0, (1.0, 0.14, 0.05), 5.2),   # Crisp rear tail bars
    'ResearchCyanGlow': ((0.45, 0.96, 1.0), 0.10, 0.0, (0.16, 0.92, 1.0), 3.2),   # Subtle cyan LiDAR & spectrograph optics
}


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 32):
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
    scene.cycles.adaptive_threshold = 0.03
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 2
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True


def make_pbr_mat(name: str):
    color, rough, metal, em, em_str = RESEARCH_PALETTE.get(
        name, ((0.35, 0.38, 0.40), 0.45, 0.65, None, 0.0)
    )
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if em is not None and em_str > 0:
        bsdf.inputs['Emission Color'].default_value = (*em, 1.0)
        bsdf.inputs['Emission Strength'].default_value = em_str
    return mat


def import_stl_part(stl_path: Path, mat_name: str, target_tris: int = 2500):
    bpy.ops.wm.stl_import(filepath=str(stl_path), global_scale=0.001)
    obj = bpy.context.active_object
    obj.name = mat_name
    mat = make_pbr_mat(mat_name)
    obj.data.materials.clear()
    obj.data.materials.append(mat)

    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode='OBJECT')

    poly_count = len(obj.data.polygons)
    if target_tris > 0 and poly_count > target_tris:
        mod = obj.modifiers.new(name='GameLOD', type='DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = max(0.04, target_tris / poly_count)
        bpy.ops.object.modifier_apply(modifier=mod.name)

    for p in obj.data.polygons:
        p.use_smooth = True
    es = obj.modifiers.new(name='EdgeSplit', type='EDGE_SPLIT')
    es.split_angle = math.radians(38.0)
    es.use_edge_angle = True
    bpy.ops.object.modifier_apply(modifier=es.name)
    return obj


def smart_unwrap_and_bake_ao(obj, ao_name: str, tex_size: int, out_png: Path):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if 'UVMap' not in obj.data.uv_layers:
        obj.data.uv_layers.new(name='UVMap')
    obj.data.uv_layers.active = obj.data.uv_layers['UVMap']
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60.0), island_margin=0.006)
    bpy.ops.object.mode_set(mode='OBJECT')

    img = bpy.data.images.new(name=ao_name, width=tex_size, height=tex_size, alpha=False)
    img.colorspace_settings.name = 'Non-Color'

    temp_nodes = []
    for slot in obj.material_slots:
        mat = slot.material
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree
        for n in nt.nodes:
            n.select = False
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = img
        tn.select = True
        nt.nodes.active = tn
        temp_nodes.append((nt, tn))

    print(f'[CAD->CYCLES AO] Baking {obj.name} ({len(obj.data.polygons)} tris -> {tex_size}x{tex_size})...')
    bpy.ops.object.bake(type='AO', margin=4)
    img.filepath_raw = str(out_png)
    img.file_format = 'PNG'
    img.save()

    for nt, tn in temp_nodes:
        nt.nodes.remove(tn)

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
        tex.image = img
        tex.location = (-360, -340)
        og = nt.nodes.new('ShaderNodeGroup')
        og.node_tree = ng
        og.location = (220, -340)
        nt.links.new(tex.outputs['Color'], og.inputs['Occlusion'])


def _import_joined(name: str, target_tris_map: dict[str, int] | None = None):
    manifest_path = STL_ROOT / name / 'manifest.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    objs = []
    for entry in manifest['parts']:
        mat_name = entry['material']
        stl_path = ROOT / entry['stl']
        target = target_tris_map.get(mat_name, 1400) if target_tris_map else 1400
        objs.append(import_stl_part(stl_path, mat_name, target_tris=target))
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.scene.cursor.location = (0.0, 0.0, 0.0)
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    return joined


def convert_single_cad(name: str, bake_ao_size: int = 0, target_tris_map: dict[str, int] | None = None):
    reset_scene()
    setup_cycles_metal(samples=28)
    joined = _import_joined(name, target_tris_map)
    if bake_ao_size > 0:
        smart_unwrap_and_bake_ao(joined, f'{name}_ao', bake_ao_size, TEX_DIR / f'{name}_ao.png')

    out_glb = MODELS_DIR / f'{name}.glb'
    bpy.ops.object.select_all(action='DESELECT')
    joined.select_set(True)
    bpy.context.view_layer.objects.active = joined
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[CAD->GLB] {out_glb.name:28s} | {len(joined.data.polygons):6d} tris | {out_glb.stat().st_size / 1024:6.1f} KB')


def convert_scanner_turret():
    """Export combined hero_turret.glb with named children `TurretBase` and `TurretBarrels` (exact pivot!)."""
    reset_scene()
    setup_cycles_metal(samples=28)
    base_obj = _import_joined(
        'hero_scanner_base',
        {
            'HullArmorLight': 2400,
            'HullArmorSlate': 1200,
            'HullGunmetal': 1600,
            'HullDarkSteel': 900,
            'HullTitanium': 1800,
            'HullSignalRed': 700,
            'HullTeal': 400,
            'ResearchCyanGlow': 300,
            'HullArmoredGlass': 400,
            'HullChrome': 500,
        },
    )
    base_obj.name = 'TurretBase'
    smart_unwrap_and_bake_ao(base_obj, 'hero_turret_ao', 1024, TEX_DIR / 'hero_turret_ao.png')

    emitter_obj = _import_joined(
        'hero_scanner_emitter',
        {
            'HullGunmetal': 800,
            'HullDarkSteel': 600,
            'HullTitanium': 900,
            'SolarBusGold': 1200,
            'ResearchCyanGlow': 500,
            'HullChrome': 400,
        },
    )
    emitter_obj.name = 'TurretBarrels'
    # Place emitter trunnion in Blender Z-up coordinates matching sculpted mantlet cradle:
    # Three.js (0, +0.58, +0.52) -> Blender (0, -0.52, +0.58)
    emitter_obj.location = (0.0, -0.52, 0.58)

    out_glb = MODELS_DIR / 'hero_turret.glb'
    bpy.ops.object.select_all(action='DESELECT')
    base_obj.select_set(True)
    emitter_obj.select_set(True)
    bpy.context.view_layer.objects.active = base_obj
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format='GLB',
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    total_tris = len(base_obj.data.polygons) + len(emitter_obj.data.polygons)
    print(f'[CAD->GLB] {out_glb.name:28s} | {total_tris:6d} tris | {out_glb.stat().st_size / 1024:6.1f} KB')


def render_research_pod_studio_hero():
    """Render a Blender 4.4 Metal Cycles AgX studio showcase of the full OpenCASCADE Research Pod!"""
    reset_scene()
    setup_cycles_metal(samples=48)
    scene = bpy.context.scene
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900

    world = bpy.data.worlds.new('PodStudioWorld')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.04, 0.048, 0.058, 1.0)
    bg.inputs['Strength'].default_value = 0.85

    bpy.ops.mesh.primitive_plane_add(size=60.0, location=(0, 0, -2.5))
    floor = bpy.context.active_object
    fmat = bpy.data.materials.new('StudioFloor')
    fmat.use_nodes = True
    fbsdf = fmat.node_tree.nodes.get('Principled BSDF')
    fbsdf.inputs['Base Color'].default_value = (0.075, 0.082, 0.095, 1.0)
    fbsdf.inputs['Roughness'].default_value = 0.62
    floor.data.materials.append(fmat)

    def place_glb(glb_name: str, loc: tuple[float, float, float], rot_deg: tuple[float, float, float] = (0, 0, 0)):
        bpy.ops.import_scene.gltf(filepath=str(MODELS_DIR / f'{glb_name}.glb'))
        imported = [o for o in bpy.context.selected_objects]
        parent = bpy.data.objects.new(f'Root_{glb_name}', None)
        bpy.context.collection.objects.link(parent)
        for o in imported:
            if o.parent is None:
                o.parent = parent
        parent.location = loc
        parent.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        return parent

    # Blender Z-up mapping from Three.js meters (tx, ty, tz) -> (tx, -tz, ty)
    place_glb('hero_hull', (0, 0, 0))
    place_glb('hero_turret', (0, 0.75, 2.02), (0, 0, -14))
    # Twin sun-tracking solar wings angled toward the studio key light!
    for side in (-1.0, 1.0):
        place_glb('hero_solar_yoke', (side * 1.04, 4.65, 2.02), (0, 0, -28))
        place_glb('hero_solar_panel', (side * 1.04, 4.65, 2.70), (24, 0, -28))
        for fz in (-3.65, 3.65):
            place_glb('hero_hull_fan', (side * 1.98, -fz, 0.68), (0, 0, 0))
    # Rotating deep-space parabolic radio dish aimed skyward-forward!
    place_glb('hero_dish_yoke', (-0.82, -2.95, 2.02), (0, 0, 32))
    place_glb('hero_dish_parabola', (-0.82, -2.95, 2.74), (36, 0, 32))
    # Spinning LiDAR + 3-cup weather anemometer mast!
    place_glb('hero_lidar_mast', (0.82, -4.55, 2.02))
    place_glb('hero_lidar_spinner', (0.82, -4.55, 2.94), (0, 0, 25))
    place_glb('hero_anemometer', (1.08, -4.55, 3.40), (0, 0, 15))
    # 5 Active aft RTG thermal louvers slightly cracked open!
    for i in range(5):
        lz = -5.75 - i * 0.20
        place_glb('hero_radiator_louver', (0.0, -lz, 2.08), (32, 0, 0))

    def add_area(name, loc, rot_deg, energy, size, color):
        ld = bpy.data.lights.new(name, type='AREA')
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        lo.location = loc
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        bpy.context.collection.objects.link(lo)

    add_area('KeyWarm',  (10.5, -12.0, 10.0), (54, 0, 42), 9500.0, 6.5, (1.0, 0.94, 0.86))
    add_area('FillCool', (-11.0, -7.5, 7.5),  (62, 0, -52), 4500.0, 7.0, (0.76, 0.88, 1.0))
    add_area('RimTop',   (0.5, 11.0, 10.5),   (-130, 0, 0), 6500.0, 8.0, (1.0, 0.86, 0.72))

    cam_data = bpy.data.cameras.new('PodCam')
    cam_data.lens = 42.0
    cam = bpy.data.objects.new('PodCam', cam_data)
    cam.location = (11.2, -13.5, 6.2)
    direction = Vector((0.0, -0.3, 1.75)) - cam.location
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    scene.view_settings.view_transform = 'AgX'
    out_img = RENDER_DIR / 'cr07_research_pod_cycles_showcase.png'
    scene.render.filepath = str(out_img)
    print(f'[CYCLES SHOWCASE] Rendering {out_img.name} (1600x900 AgX Metal GPU)...')
    bpy.ops.render.render(write_still=True)
    print(f'[CYCLES SHOWCASE] Saved {out_img} ({out_img.stat().st_size / 1024:.1f} KB)')


def main():
    hull_only = '--hull-only' in sys.argv
    convert_single_cad(
        'hero_hull',
        bake_ao_size=1024,
        target_tris_map={
            'HullArmorLight': 3600,
            'HullArmorMid': 3400,
            'HullArmorSlate': 3200,
            'HullDarkSteel': 3400,
            'HullGunmetal': 6200,
            'HullTitanium': 4800,
            'HullChrome': 2800,
            'HullSignalRed': 2200,
            'HullTeal': 1400,
            'HullHazardYel': 600,
            'HullArmoredGlass': 1000,
            'HullCabinGlow': 600,
            'HullHeadlight': 240,
            'HullTaillight': 240,
        },
    )
    if hull_only:
        print('[CAD->GLB] HERO HULL GLB UPDATED!')
        return
    convert_scanner_turret()
    convert_single_cad('hero_solar_yoke', bake_ao_size=0, target_tris_map={'HullGunmetal': 500, 'HullDarkSteel': 300, 'HullTitanium': 450, 'HullSignalRed': 200, 'HullChrome': 400})
    convert_single_cad('hero_solar_panel', bake_ao_size=512, target_tris_map={'HullTitanium': 700, 'HullDarkSteel': 200, 'SolarCellBlue': 200, 'SolarBusGold': 360, 'HullSignalRed': 260})
    convert_single_cad('hero_dish_yoke', bake_ao_size=0, target_tris_map={'HullGunmetal': 500, 'HullDarkSteel': 300, 'HullTitanium': 400, 'ArmBronze': 300, 'HullSignalRed': 180})
    convert_single_cad('hero_dish_parabola', bake_ao_size=512, target_tris_map={'HullArmorLight': 1400, 'HullGunmetal': 600, 'HullDarkSteel': 260, 'HullTitanium': 900, 'SolarBusGold': 350, 'HullSignalRed': 300, 'ResearchCyanGlow': 140})
    convert_single_cad('hero_lidar_mast', bake_ao_size=0, target_tris_map={'HullGunmetal': 450, 'HullTitanium': 650, 'HullDarkSteel': 220, 'HullSignalRed': 320})
    convert_single_cad('hero_lidar_spinner', bake_ao_size=0, target_tris_map={'HullTitanium': 400, 'HullDarkSteel': 240, 'HullArmoredGlass': 320, 'ResearchCyanGlow': 100, 'HullSignalRed': 100})
    convert_single_cad('hero_anemometer', bake_ao_size=0, target_tris_map={'HullTitanium': 320, 'HullSignalRed': 900})
    convert_single_cad('hero_hull_fan', bake_ao_size=0, target_tris_map={'HullTitanium': 560, 'HullGunmetal': 240, 'HullSignalRed': 160})
    convert_single_cad('hero_radiator_louver', bake_ao_size=0, target_tris_map={'HullTitanium': 120, 'HullGunmetal': 120})

    render_research_pod_studio_hero()
    print('[CAD->GLB] ALL RESEARCH POD & MACHINERY GLBs EXPORTED!')


if __name__ == '__main__':
    main()
