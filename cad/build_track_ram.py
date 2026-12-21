"""Twin CR-07 lift cartridges. Open CASCADE solids in millimetres, exported Y-up."""
from pathlib import Path
import numpy as np
import trimesh
from build123d import Box, BuildPart, BuildSketch, Circle, Cylinder, Helix, Plane, Pos, sweep

scene = trimesh.Scene()
steel, bronze, dark, chrome = (108,121,126), (200,85,30), (31,40,45), (179,191,193)


def export(name, parts):
    meshes = []
    for solid, color in parts:
        assert solid.is_valid and solid.volume > 0
        verts, faces = solid.tessellate(0.75, 0.22)
        xyz = np.array([(p.X, p.Z, -p.Y) for p in verts]) / 1000
        mesh = trimesh.Trimesh(xyz, faces, process=False)
        mesh.visual.vertex_colors = [*color,255]
        meshes.append(mesh)
    scene.add_geometry(trimesh.util.concatenate(meshes), node_name=name, geom_name=name)


def ring(r, bore, bottom, height):
    blank = Cylinder(r, height)
    if bore:
        blank = blank - Cylinder(bore, height+2)
    return Pos(Z=bottom+height/2) * blank


# Each rigid sleeve nests with 2 mm radial clearance. The retaining bands on
# sleeve 0 are 8 mm external collars (r 91-99 mm), outside its 85-91 mm wall.
# Their clearance against the parent bore is not modelled in this file.
for i in range(8):
    r = 91 - i*8
    bore = r-6 if i<7 else 0
    parts = [(ring(r,bore,0,692), dark if i==0 else chrome),
             (ring(r+1,bore,692,12), bronze), (ring(r,bore,704,16), steel)]
    if i==0:
        parts.extend([(ring(99,r,offset,9), steel) for offset in (21,36,51,662,677)])
    export('Sleeve'+str(i), parts)

# Stationary axle collar around the 193 mm rotating bronze bushing.
# The bridge flares into a flat mounting pad below the spring seat.
collar = Cylinder(229,88,rotation=(0,90,0)) - Cylinder(195,92,rotation=(0,90,0))
collar += Pos(Z=224.5)*Box(88,124,49)
export('Saddle',[(collar,steel)])

parts = [(ring(94,0,0,20), dark), (ring(139,0,20,15), bronze),
         (ring(132,0,35,15), steel)]
for i in range(12):
    angle = i*np.pi/6
    parts.append((Pos(108*np.cos(angle),108*np.sin(angle),0)*ring(9,0,13,7), chrome))
export('Seat',parts)
path = Helix(pitch=150, height=1800, radius=116)
with BuildPart() as coil:
    with BuildSketch(Plane(origin=path.position_at(0), z_dir=path.tangent_at(0))):
        Circle(15)
    sweep(path=path, is_frenet=True)
export('Coil',[(coil.part,(167,175,184))])
scene.export(Path(__file__).resolve().parents[1]/'public/models/track_ram.glb')
