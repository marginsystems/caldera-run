"""CR-07 field kit. Open CASCADE solids, mm, Y up and Z forward."""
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


from math import atan2,hypot
from build123d import Sphere, Cone
rubber=(29,33,37)
brass=(188,128,63)
red=(193,58,27)
arch=[(-2140,1000),(-2140,2450),(-1680,3480),(-820,4040),(0,4210),
      (820,4040),(1680,3480),(2140,2450),(2140,1000)]
joint=tessellate(Sphere(96))
for z in [-4750,4750]:
    for (x,y),(u,v) in zip(arch,arch[1:]):
        put(blank(94,hypot(u-x,v-y),0,0),steel,(x+u)/2,(y+v)/2,z,
            rx=-pi/2,rz=atan2(x-u,v-y))
        put(joint,steel,x,y,z)
    for s in [-1,1]:
        box(coal,s*2010,1120,z,440,480,370,59)
        for dy in [1340,1450,2240]:
            cyl(amber if dy==1450 else alloy,s*2140,dy,z,114,64,'y')
        for dy in [1000,1220]:
            for dz in [-102,102]:
                cyl(bright,s*2238,dy,z+dz,29,29,'x')
for s in [-1,1]:
    cyl(steel,s*1680,3480,0,51,9500)
    for z in [-4630,4630]:
        cyl(amber,s*1680,3480,z,65,124)
    x=s*2480
    box(steel,s*2150,1650,810,620,420,490,70)
    cyl(coal,x,1760,810,266,286,'y')
    for y in (1590,1930):
        cyl(alloy,x,y,810,244,48,'y')
        for i in range(8):
            cyl(brass,x+192*cos(i*pi/4),y,810+192*sin(i*pi/4),23,78,'y')
    box(coal,x,1620,-480,250,130,214,21)
    box(steel,s*2140,1620,-480,540,88,182,22)
save('Guard')
# Five coaxial stages. 1137.5 mm useful travel and 172.5 mm overlap per stage.
for i in range(5):
    r=158-25*i
    cyl(coal if not i else alloy,0,705,0,r,1310,'y',r-15)
    for y,c in [(80,steel),(1270,brass),(1330,rubber)]:
        cyl(c,0,y,0,r+8,48,'y',r-14)
    if not i:
        cyl(steel,0,0,0,194,392,'x')
        for s in [-1,1]:
            cyl(amber,s*203,0,0,120,29,'x')
            cyl(bright,s*221,0,0,76,25,'x')
            box(amber,s*150,674,0,26,822,112,10)
            cyl(brass,s*75,683,151,12,1050,'y')
    save('Ram'+str(i))
cyl(steel,0,-120,0,47,334,'y')
put(tessellate(Sphere(92)),coal,0,0,0)
put(tessellate(Cone(92,235,118)),steel,0,86,0,rx=-pi/2)
cyl(amber,0,150,0,246,49,'y')
for i in range(-3,4):
    box(rubber,i*63,202,0,52,72,2*(234**2-(i*63)**2)**.5,13)
save('Shoe')

lens=tessellate(Sphere(46))
for s in [-1,1]:
    x=s*1120
    box(coal,x,960,7834,734,276,109,35)
    box(alloy,x,960,7890,697,239,39,16)
    box(rubber,x,960,7912,655,208,26,11)
    for i in range(-2,3):
        a=x+i*119
        put(tessellate(Cone(30,55,40)),bright,a,978,7941)
        cyl(coal,a,978,7963,53,14,bore=44)
    for i in [-1,1]:
        for j in [-1,1]:
            cyl(steel,x+i*321,960+j*82,7915,13,32)
    # Survey head with recessed multi-coated glass, scalloped focus ring and sunshade
    a=s*900
    cyl(rubber,a,2240,6878,109,120,bore=76)
    cyl(glass,a,2240,6895,75,7)
    cyl(steel,a,2240,6909,67,23,bore=49)
    put(lens,(24,60,76),a,2240,6898)
    cyl(brass,a,2240,6936,99,11,bore=84)
    for i in range(22):
        t=i*pi/11
        box(steel,a+110*cos(t),2240+110*sin(t),6889,12,17,78,4,rz=t)
    box(coal,a,2368,6848,330,30,291,11,rx=.064)
    for j in [-1,1]:
        box(steel,a+j*173,2240,6725,85,173,28,11)
        for i in range(4):
            box(rubber,a+j*173,2186+i*35,6744,68,19,24,6)
save('Optics')
for s in [-1,1]:
    for i in range(-2,3):
        put(lens,(255,247,211),s*1120+i*119,978,7957)
    for i in range(13):
        box(ivory,s*1120+i*44-264,887,7929,38,17,12,4)
save('Beam')
# Bucket seats, harnesses, equipment lockers, vented instrument binnacles.
for s in [-1,1]:
    x=s*600
    box(steel,x,1476,5920,496,532,155,60,rx=-.11)
    box(coal,x,1470,5992,423,445,117,41,rx=-.11)
    box(rubber,x,1710,5960,292,174,153,55)
    for j in [-1,1]:
        box(steel,x+j*215,1444,6060,98,395,227,38,rx=-.23)
        box(red,x+j*117,1476,6065,52,381,22,8,rz=-j*.13)
        box(alloy,x+j*112,1490,6080,70,45,21,7)
    for i in range(5):
        box(coal,s*1103,1266+111*i,5630,471,100,165,14)
        box(alloy,s*1103,1266+111*i,5721,173,23,28,7)
    box(steel,x,1382,6580,786,154,264,37,rx=-.11)
    box(rubber,x,1430,6570,728,80,237,27)
    for i in range(10):
        box(alloy,x+i*58-261,1407,6716,31,66,37,8,rx=-.24)
    for j in [-1,1]:
        box(steel,x+j*335,1446,6540,94,103,207,17)
        cyl(amber,x+j*335,1505,6542,33,25,'y')
    box(coal,s*1300,1433,6260,207,225,713,43)
    for i in range(7):
        box(alloy,s*1300,1510,6060+i*68,159,75,36,13,rx=.22)
box(steel,0,1410,6270,337,256,665,38)
box(coal,0,1550,6380,304,194,126,19,rx=-.22)
for i in range(7):
    box(amber if i==2 else alloy,-116+i*39,1540,6140,21,41,66,7)
save('Bridge')
for s in [-1,1]:
    for i in range(5):
        box((63,218,214) if i<4 else amber,s*1080+i*37,1660,5722,27,19,21,6)
    box(ivory,s*820,1816,5940,517,21,72,7)
save('Instruments')
scene.export(Path(__file__).resolve().parents[1]/'public/models/recovery.glb')
