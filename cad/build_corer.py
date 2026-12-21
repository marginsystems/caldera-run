"""CR-07 corer. Open CASCADE solids in mm. Joints exported in metres, Y up."""
from solid_mesh import (Path, sin, cos, pi, scene, coal, steel, alloy, bright,
                        ivory, amber, blank, put, box, cyl, save)
black=(29,34,38)
gold=(217,145,58)

# Common nose crossmember with a reinforced slew pedestal and sealed transfer lock.
for x in [-600,530]:
    box(steel,x,515,8010,306,248,728,46)
    for dx in [-143,143]:
        box(alloy,x+dx,548,7980,40,222,511,14,rx=-.11)
        for z in [7790,8120]:
            cyl(black,x+dx,543,z,35,58,'x')
box(coal,-35,469,8310,1460,220,319,42)
box(ivory,-34,483,8471,1050,148,48,18)
for x in [-380,380]:
    for i in range(4):
        box(amber,x+45*i,480,8500,21,103,14,4,rz=-.32)
# Sample chute connects aft through the service bay.
box(steel,530,727,8050,346,307,865,49)
box(coal,530,700,8510,426,421,436,54)
for y,r,c in [(910,193,alloy),(955,176,black),(986,152,gold)]:
    cyl(c,530,y,8510,r,47,'y',109)
for i in range(10):
    a=pi*i/5
    cyl(bright,530+169*cos(a),944,8510+169*sin(a),12,26,'y')
for j in range(5):
    box(alloy,530,600+47*j,8734,278,19,37,7)
cyl(black,-600,605,8350,231,155,'y')
cyl(amber,-600,695,8350,209,40,'y')
save('Manifold')
# Rotating fork and trunnion.
for s in [-1,1]:
    box(steel,208*s,-48,0,53,306,278,22)
    cyl(alloy,231*s,0,0,117,59,'x')
    cyl(black,267*s,0,0,85,30,'x')
    cyl(amber,288*s,0,0,56,22,'x')
cyl(coal,0,-150,0,241,72,'y')
save('Fork')
# Nested 1.24 m tubular slides with 200 mm engagement at maximum reach.
for i in range(6):
    r=178-23*i
    cyl(ivory if i==0 else alloy,0,620,0,r,1240,'y',r-13)
    for y,h,c in [(42,63,steel),(1120,108,steel),(1198,37,gold),(1230,19,black)]:
        cyl(c,0,y,0,r+8,h,'y',r-9)
    if not i:
        cyl(steel,0,0,0,137,398,'x')
        for s in [-1,1]:
            box(coal,0,605,s*177,117,878,27,10)
            box(amber,0,635,s*194,52,624,12,4)
            cyl(gold,116*s,581,152,14,963,'y')
            for y in [151,1014]:
                box(steel,116*s,y,139,45,54,77,9)
    save('Slide'+str(i))
# Wrist motor, heat sink, sprung chuck and hollow diamond crown cutter.
cyl(coal,0,0,0,109,332,'x')
for s in [-1,1]:
    cyl(amber,s*167,0,0,83,37,'x')
    box(alloy,s*147,-118,0,42,301,156,18)
cyl(steel,0,-253,0,151,195,'y')
for y in range(-343,-170,33):
    cyl(black,0,y,0,169,17,'y')
cyl(ivory,0,-373,0,162,71,'y')
cyl(amber,0,-433,0,121,50,'y')
save('Motor')
cyl(black,0,-497,0,108,115,'y',61)
cyl(alloy,0,-651,0,77,270,'y',58)
for i in range(12):
    a=i*pi/6
    put(blank(21,37,20,5),gold,68*cos(a),-791,68*sin(a),ry=-a)
    put(blank(18,64,18,4),bright,108*cos(a),-495,108*sin(a),ry=-a)
for i in range(3):
    box(amber,0,-577-58*i,75,26,33,12,4,rz=.28)
save('Crown')
scene.export(Path(__file__).resolve().parents[1]/'public/models/corer.glb')
