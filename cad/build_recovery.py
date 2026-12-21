"""CR-07 field kit. Open CASCADE solids, mm, Y up and Z forward."""
from solid_mesh import (Path, sin, cos, pi, scene, coal, steel, alloy, bright, ivory, glass, amber, blank, tessellate, put, box, cyl, save)

from math import atan2,hypot
from build123d import Sphere, Cone
rubber=(29,33,37)
brass=(188,128,63)
red=(193,58,27)
arch=[(-2140,1000),(-2140,2450),(-1680,3480),(-820,4040),(0,4210),
      (820,4040),(1680,3480),(2140,2450),(2140,1000)]
# Continuously bent tube with straight lower legs. Keep the original contact
# stations so the Rapier capsules follow the shoulders and crown.
from build123d import Spline, Plane, Circle, sweep
from solid_mesh import trimesh
rail=(80,91,102)
path=Spline(*[(x,y,0) for x,y in arch], tangents=[(0,1,0),(0,-1,0)])
tube=sweep(Plane.XZ.offset(-1000) * Circle(75).translate((-2140,0,0)),path=path)
assert tube.is_valid
verts,faces=tube.tessellate(.7,.15)
mesh=trimesh.Trimesh([(p.X,p.Y,p.Z) for p in verts],faces)
for z in [-4750,4750]:
    put(mesh,rail,0,0,z)
    for s in [-1,1]:
        box(coal,s*2010,1120,z,440,480,370,59)
        for dy in [1340,1450,2240]:
            cyl(alloy,s*2140,dy,z,94,64,'y')
        for dy in [1000,1220]:
            for dz in [-102,102]:
                cyl(bright,s*2238,dy,z+dz,29,29,'x')
        # Forged shoulder saddles and paired flanges
        for dz in [0,-100,100]:
            cyl(steel if not dz else alloy,s*1680,3480,z+dz,109 if not dz else 118,188 if not dz else 18)
        for i in range(6):
            cyl(bright,s*1680+91*cos(i*pi/3),3480+91*sin(i*pi/3),z,13,246)
for s in [-1,1]:
    # Deep side rails with bolted splice plates and diagonal knee braces
    box(rail,s*1680,3480,0,105,155,9320,22)
    for y in (3410,3550):
        box(alloy,s*1680,y,0,114,19,9280,7)
    for k in [-1,1]:
        for z in [k*4460,k*1650,k*3500]:
            box(steel,s*1680,3480,z,140,193,310,23)
            for dz in [-95,95]:
                for dy in [-47,47]:
                    cyl(bright,s*1756,3480+dy,z+dz,18,24,'x')
        start=(s*2140,2240,k*4750)
        end=(s*1680,3480,k*3500)
        brace=trimesh.creation.cylinder(radius=47,segment=[start,end],sections=36)
        put(brace,steel,0,0,0)
save('Cage')
for s in [-1,1]:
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
