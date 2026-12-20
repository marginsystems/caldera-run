"""Six-wheel patrol scout. Open CASCADE solids in mm, Y up, +Z forward.
Each named mesh is one rigid or telescoping subassembly, with its own pivot.
Run with the same build123d/trimesh environment as build_track_ram.py.
"""
from pathlib import Path
from functools import lru_cache
from math import sin, cos, pi
import numpy as np
import trimesh
from build123d import (Box, Cylinder, BuildPart, BuildSketch, Circle, Helix,
                       Plane, chamfer, sweep)

scene = trimesh.Scene()
parts = []
coal, tire, lug = (63,66,65), (44,42,41), (72,68,64)
steel, alloy, bright = (98,108,110), (142,151,146), (205,211,203)
ivory, glass, amber = (225,206,163), (16,39,48), (226,94,24)


@lru_cache(None)
def blank(w,h,d,r):
    if not d:  # cylinder along local Z, optional bore
        shape = Cylinder(w,h)
        if r:
            shape -= Cylinder(r,h+2)
    else:
        shape = Box(w,h,d)
        if r:
            shape = chamfer(shape.edges(),r)
    return tessellate(shape)


def tessellate(shape):
    assert shape.is_valid and shape.volume > 0
    vertices, faces = shape.tessellate(2.5, .52)
    xyz = np.array([(v.X,v.Y,v.Z) for v in vertices])
    return trimesh.Trimesh(xyz, faces, process=False)


def put(mesh,color,x,y,z,rx=0,ry=0,rz=0):
    transform = trimesh.transformations.euler_matrix(rx,ry,rz)
    transform[:3,3] = (x,y,z)
    m = mesh.copy().apply_transform(transform)
    m.visual.vertex_colors = [*color,255]
    parts.append(m)


def box(c,x,y,z,w,h,d,r=0,**rot):
    put(blank(w,h,d,r),c,x,y,z,**rot)


def cyl(c,x,y,z,r,h,axis='z',bore=0):
    put(blank(r,h,0,bore),c,x,y,z,rx=-pi/2 if axis=='y' else 0,
        ry=pi/2 if axis=='x' else 0)


def save(name):
    mesh = trimesh.util.concatenate(parts)
    mesh.apply_scale(.001)
    scene.add_geometry(mesh,node_name=name,geom_name=name)
    print(name,len(parts),'solids',len(mesh.faces),'triangles')
    parts.clear()


# Skid plate, ladder frame, sealed power pack and glazed forward cab.
box(coal,0,-535,0,2240,380,5480,120)
box(steel,0,-90,0,2370,650,5640,105)
box(coal,0,345,-1480,2240,410,2430,80)
box(glass,0,658,1020,2280,740,2410,115)
box(steel,0,380,2380,2200,340,680,70,rx=.20)
for side in (-1,1):
    box(alloy,side*1150,666,960,42,94,2430,15)
    for z in (-120,875,2140):
        box(steel,side*1130,682,z,103,736,110,26)
    box(coal,side*1050,-156,2800,420,240,210,54)
    box(steel,side*750,-245,-2840,815,325,206,54)
    for n in range(2):
        cyl(coal,side*(605+285*n),-245,-2990,124,195,bore=90)
        cyl(alloy,side*(605+285*n),-245,-3080,135,41,bore=91)
    for z in (-2070,0,2070):
        box(steel,side*1430,726,z,540,178,450,35)
        box(coal,side*1970,815,z,1080,94,1930,34)
        for j in (-1,1):
            box(alloy,side*2450,865,z+j*640,60,116,173,15)
    # Antenna feet, aerials and insulated tips.
    cyl(steel,side*970,720,-2330,78,292,'y')
    cyl(coal,side*970,1430,-2330,15,1180,'y')
    cyl(ivory,side*970,2026,-2330,22,62,'y')
    for j in range(3):
        box(steel,side*1160,370,-640-j*740,115,375,624,40)
        box(bright,side*1226,399,-640-j*740,26,80,193,10)
for i in range(11):
    box(alloy,0,590,-970-i*135,1480,54,69,14,rx=.26)
for i in range(9):
    box(coal,(i-4)*158,64,2820,90,214,46,14)
box(ivory,0,669,2229,86,720,75,20,rx=.03)
cyl(steel,0,1140,230,664,176,'y')
save('Frame')

# Painted panels take different finishes on the two patrols.
box(bright,0,1030,1000,2490,172,2740,72)
box(bright,0,342,2390,2430,267,780,77,rx=.26)
for side in (-1,1):
    box(bright,side*1180,439,997,86,310,2190,32)
    for z in (-2070,0,2070):
        box(bright,side*1930,909,z,1100,105,1960,34)
    box(bright,side*925,575,-1510,285,133,2270,30)
save('Paint')
for side in (-1,1):
    # Service hatches and recessed traction strips along the mudguards.
    for z in (-2070,0,2070):
        box(steel,side*1685,965,z,428,20,1290,8)
        for j in range(-3,4):
            box(alloy,side*1685,981,z+j*157,346,15,45,5)
        box(coal,side*2479,907,z+330,28,84,628,11)
        box(ivory,side*2494,907,z+330,9,44,511)
    box(ivory,side*2065,969,2070,174,19,1880)
    for j in range(3):
        box(amber,side*2480,904,-2350+j*225,18,98,130)
    for z in (-2070,0,2070):
        for j in (-1,1):
            cyl(coal,side*2360,967,z+j*778,37,16,'y')
for i in (-1,1):
    box(ivory,i*793,139,-2817,583,79,32,12)
    box(steel,i*861,235,2815,516,100,103,21)
    cyl(alloy,i*861,235,2873,84,51,bore=48)
    box(amber,i*1225,435,1430,20,196,393,8)
    for j in range(3):
        box(ivory,i*1235,435,1355+j*75,8,144,37,rx=.24)
save('Trim')
for side in (-1,1):
    for j in (-1,1):
        box(bright,side*1060+87*j,-143,2910,121,87,30,10)
save('Headlights')
for side in (-1,1):
    box(bright,side*997,127,-2841,236,92,45,15)
save('Tail')

# Pivot at y=1480. Bores share the emitter offsets used by TurretPulseFx.
box(steel,0,0,0,1460,590,1630,115)
box(ivory,0,300,0,1590,114,1760,42)
for side in (-1,1):
    box(coal,side*715,0,-120,173,460,1100,51)
    for j in range(6):
        box(alloy,side*805,-16,-513+j*151,28,249,49,rx=-.25)
    x=side*220
    cyl(coal,x,20,1610,104,1690,bore=76)
    for z in range(888,1520,78):
        cyl(steel,x,20,z,162,49,bore=104)
    for z in (1550,1740,2110,2370):
        cyl(alloy,x,20,z,134,55,bore=104)
    cyl(steel,x,20,2290,163,360,bore=135)
    cyl(amber,x,20,2450,169,40,bore=161)
cyl(steel,0,388,-233,305,100,'y')
save('Turret')
for side in (-1,1):
    box(bright,0,156,side*822,1130,87,56,23)
    box(bright,side*813,142,-122,38,59,790,12)
save('Signal')

# One master tyre, hub and brake assembly instanced on each axle.
cyl(tire,0,0,0,845,662,'x',499)
cyl(steel,0,0,0,499,655,'x')
for i in range(30):
    a=i*pi/15
    for side in (-1,1):
        box(lug,side*172,862*cos(a),862*sin(a),327,80,119,14,rx=a,ry=side*.16)
for side in (-1,1):
    for x,r,b,w,c in [(341,747,720,24,lug),(350,594,511,46,tire),
                       (357,517,421,63,alloy),(374,410,329,56,coal),
                       (393,253,0,138,steel),(461,171,0,49,amber)]:
        cyl(c,side*x,0,0,r,w,'x',b)
    for i in range(12):
        a=i*pi/6
        cyl(bright,side*401,463*cos(a),463*sin(a),26,42,'x')
        box(alloy,side*364,325*cos(a),325*sin(a),74,205,69,8,rx=a)
save('Wheel')

# Linear suspension. Upper sleeve fixed to rail, piston and stub axle move
# with the wheel carrier. The spring spans the two seats.
cyl(coal,0,-390,0,91,780,'y',74)
cyl(amber,0,-41,0,170,82,'y')
cyl(alloy,0,-765,0,98,42,'y',74)
save('Sleeve')
cyl(alloy,0,0,0,70,756,'y',57)
save('Guide')
cyl(bright,0,380,0,54,760,'y')
cyl(steel,0,50,0,170,58,'y')
cyl(steel,95,0,0,145,240,'x')
save('Carrier')
helix=Helix(pitch=122,height=1220,radius=136)
with BuildPart() as spring:
    with BuildSketch(Plane(origin=helix.position_at(0),z_dir=helix.tangent_at(0))):
        Circle(21)
    sweep(path=helix,is_frenet=True)
put(tessellate(spring.part),alloy,0,0,0,rx=-pi/2)
save('Spring')
scene.export(Path(__file__).resolve().parents[1]/'public/models/scout.glb')
