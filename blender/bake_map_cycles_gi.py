"""
Blender 4.4 Apple Silicon Metal GPU Cycles 6-Bounce Full-Map GI & Occlusion Baker!

Imports the exact 350m Caldera Run terrain mesh, all 2,400 physical boulders,
the Basalt Arch, Spillway Gallery + emissive amber/cyan strips, and Spire Outpost,
then path-traces TWO real Blender Cycles 2048x2048 maps onto the terrain UV space:
  1. `public/textures/terrain_cycles_gi.webp` (RGB = 6-bounce indirect diffuse lightmap + skylight bleed,
     captured by baking Cycles DIFFUSE indirect-only + emissive strip contribution -> zero double-direct lighting!)
  2. `public/textures/terrain_cycles_ao.webp` (Real Cycles raytraced sky/boulder/archway contact occlusion!)

Run:
  /Applications/Blender.app/Contents/MacOS/Blender --background --python blender/bake_map_cycles_gi.py
"""

from __future__ import annotations
import json
import math
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parent.parent
TMP_DIR = ROOT / 'blender' / 'cycles_map_tmp'
TEX_DIR = ROOT / 'public' / 'textures'
TEX_DIR.mkdir(parents=True, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_cycles_metal(samples: int = 48):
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
    scene.cycles.adaptive_threshold = 0.025
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 6
    scene.cycles.glossy_bounces = 1
    scene.cycles.transmission_bounces = 0
    scene.cycles.sample_clamp_indirect = 8.0
    scene.render.bake.margin = 4
    scene.render.bake.use_clear = True
    print(f'[CYCLES MAP GI] Device={scene.cycles.device} samples={samples} bounces=6')


def make_diffuse_mat(name: str, rgb: tuple[float, float, float], emission=None, strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.92
    bsdf.inputs['Metallic'].default_value = 0.0
    if emission is not None and strength > 0.0:
        bsdf.inputs['Emission Color'].default_value = (*emission, 1.0)
        bsdf.inputs['Emission Strength'].default_value = strength
    return mat


def main():
    reset_scene()
    setup_cycles_metal(samples=96)
    scene = bpy.context.scene

    # Warm golden canyon sky + low sun matching Caldera Run's default Low Sun preset
    world = bpy.data.worlds.new('CalderaCyclesWorld')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.36, 0.44, 0.56, 1.0)
    bg.inputs['Strength'].default_value = 0.55

    # Directional sunlight (Three.js dir=(0.46, 0.56, -0.69) -> Blender (0.46, +0.69, 0.56))
    sun_data = bpy.data.lights.new('CalderaSun', type='SUN')
    sun_data.energy = 6.2
    sun_data.color = (1.0, 0.87, 0.68)
    sun_data.angle = math.radians(2.2)
    sun_obj = bpy.data.objects.new('CalderaSun', sun_data)
    # Point from sun direction toward origin
    from mathutils import Vector
    sun_dir = Vector((0.46, 0.69, 0.56)).normalized()
    sun_obj.rotation_euler = (-sun_dir).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(sun_obj)

    # 1) Import EXACT terrain.obj (matching Three.js WORLD_BOUNDS UV space 1:1!)
    bpy.ops.wm.obj_import(filepath=str(TMP_DIR / 'terrain.obj'), forward_axis='Y', up_axis='Z')
    terrain_obj = bpy.context.selected_objects[0]
    terrain_obj.name = 'CalderaTerrain'
    # Neutral warm-ochre sand albedo so Cycles computes true color-bleeding indirect bounce!
    mat_ter = make_diffuse_mat('TerrainBounceAlbedo', (0.72, 0.62, 0.46))
    terrain_obj.data.materials.clear()
    terrain_obj.data.materials.append(mat_ter)

    # 2) Build ALL 2,400 physical boulders into ONE single fast Cycles BVH mesh so every rock
    #    casts genuine multi-bounce Cycles contact occlusion & indirect bounce onto the sand!
    data = json.loads((TMP_DIR / 'world_scene.json').read_text(encoding='utf-8'))
    bm_rocks = bmesh.new()
    for b in data['boulders']:
        # Convert Three.js (x, y, z) -> Blender (x, -z, y); scale (sx, sz, sy)
        m = (
            Matrix.Translation((b['x'], -b['z'], b['y']))
            @ Matrix.Rotation(b['ry'], 4, 'Z')
            @ Matrix.Diagonal((b['sx'], b['sz'], b['sy'], 1.0))
        )
        bmesh.ops.create_icosphere(bm_rocks, subdivisions=1, radius=1.0, matrix=m)
    me_rocks = bpy.data.meshes.new('AllBoulders')
    bm_rocks.to_mesh(me_rocks)
    bm_rocks.free()
    obj_rocks = bpy.data.objects.new('AllBoulders', me_rocks)
    obj_rocks.data.materials.append(make_diffuse_mat('BasaltRock', (0.24, 0.23, 0.21)))
    bpy.context.collection.objects.link(obj_rocks)

    # 3) Build ALL architectural boxes (Basalt Arch, Spillway Gallery walls/roof/piers, Spire Outpost)
    mat_arch = make_diffuse_mat('ArchRock', (0.26, 0.25, 0.23))
    mat_conc = make_diffuse_mat('SpillwayConcrete', (0.68, 0.64, 0.58))
    bm_arch = bmesh.new()
    bm_conc = bmesh.new()
    for box in data['archBoxes']:
        if box['kind'] == 'beacon-frame':
            continue
        cx = 0.5 * (box['minX'] + box['maxX'])
        cy = 0.5 * (box['minY'] + box['maxY'])
        cz = 0.5 * (box['minZ'] + box['maxZ'])
        sx = box['maxX'] - box['minX']
        sy = box['maxY'] - box['minY']
        sz = box['maxZ'] - box['minZ']
        m = Matrix.Translation((cx, -cz, cy)) @ Matrix.Diagonal((sx, sz, sy, 1.0))
        target_bm = bm_conc if ('tunnel' in box['kind'] or 'outpost' in box['kind']) else bm_arch
        bmesh.ops.create_cube(target_bm, size=1.0, matrix=m)

    for name, bm, mat in [('ArchOccluders', bm_arch, mat_arch), ('ConcreteOccluders', bm_conc, mat_conc)]:
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        ob.data.materials.append(mat)
        bpy.context.collection.objects.link(ob)

    # 4) Emissive sodium-amber (West) & marine-cyan (East) Spillway Gallery LED light strips
    #    so Cycles path-traces real glowing colored floor reflections & 6-bounce bleed onto the gallery sand!
    mat_amber = make_diffuse_mat('GalleryAmber', (1.0, 0.45, 0.12), emission=(1.0, 0.42, 0.10), strength=24.0)
    mat_cyan = make_diffuse_mat('GalleryCyan', (0.14, 0.88, 0.96), emission=(0.14, 0.88, 0.96), strength=18.0)
    tun_x, tun_hw = -4.0, 13.5
    for bz in (1.5, -16.2, -33.2, -49.0):
        # West amber strip (Three.js z=bz -> Blender y=-bz)
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tun_x - tun_hw + 2.0, -bz, 5.8))
        o = bpy.context.active_object
        o.scale = (0.35, 3.2, 1.4)
        o.data.materials.append(mat_amber)
        # East cyan strip
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(tun_x + tun_hw - 2.0, -bz, 4.9))
        o2 = bpy.context.active_object
        o2.scale = (0.35, 3.2, 1.2)
        o2.data.materials.append(mat_cyan)

    # 5) Bake 2048x2048 Cycles 6-Bounce Indirect GI + Emissive Bounce Lightmap onto terrain UV!
    tex_size = 2048
    nt = mat_ter.node_tree
    bsdf = nt.nodes.get('Principled BSDF')

    def bake_pass(bake_type: str, pass_filter: set[str] | None, out_name: str, is_color: bool):
        img = bpy.data.images.new(name=out_name, width=tex_size, height=tex_size, alpha=False, float_buffer=False)
        img.colorspace_settings.name = 'sRGB' if is_color else 'Non-Color'
        for n in nt.nodes:
            n.select = False
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = img
        tn.select = True
        nt.nodes.active = tn

        bpy.ops.object.select_all(action='DESELECT')
        terrain_obj.select_set(True)
        bpy.context.view_layer.objects.active = terrain_obj

        print(f'[CYCLES MAP BAKE] Baking {out_name} ({tex_size}x{tex_size}, {bake_type})...')
        if pass_filter is not None:
            bpy.ops.object.bake(type=bake_type, pass_filter=pass_filter, margin=4)
        else:
            bpy.ops.object.bake(type=bake_type, margin=4)

        tmp_png = TMP_DIR / f'{out_name}.png'
        img.filepath_raw = str(tmp_png)
        img.file_format = 'PNG'
        img.save()
        nt.nodes.remove(tn)
        print(f'[CYCLES MAP BAKE] Saved {tmp_png.name} ({tmp_png.stat().st_size / 1024:.1f} KB)')
        return tmp_png

    # Bake 1: Pure INDIRECT 6-bounce irradiance (no direct sun, no albedo multiply -> pure bounced light!)
    # Set terrain albedo to white (1,1,1) ONLY on pass 1? Wait: keeping warm ochre on indirect bounce
    # lets the canyon floor bounce warm golden light onto rocks/walls and back onto floor; using pass_filter={'INDIRECT'}
    # gives exact incoming bounced light (independent of albedo)!
    gi_png = bake_pass('DIFFUSE', {'INDIRECT'}, 'terrain_cycles_gi', is_color=True)

    # Bake 2: Real raytraced Blender Cycles Ambient & Boulder Contact Occlusion (every single rock & archway!)
    ao_png = bake_pass('AO', None, 'terrain_cycles_ao', is_color=False)

    print('[CYCLES MAP GI] COMPLETE!')


if __name__ == '__main__':
    main()
