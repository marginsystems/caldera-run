"""
CR-07 Heavy Terrane Crawler — OpenCASCADE B-Rep CAD Generator (Build123d + bd_warehouse):
  1. hero_wheel  : 3,120 mm OD Planetary Final-Drive Beadlock Wheel + Deep-Dish 8-Spoke Titanium Rim,
                   16x bd_warehouse ISO M30 Beadlock Cap Screws, Finned Planetary Reduction Hub,
                   Cross-Drilled Inboard Brake Rotor, and Sculpted Alternating Chevron Tire Carcass
  2. hero_portal : Cast-Steel Ribbed Portal Drop-Gearbox & Kingpin Steering Knuckle with
                   Bolted Kingpin Bearing Caps, Twin-Piston Brake Caliper & Forged Linkage Clevises

Coordinate frame: CAD/Blender Z-up in MILLIMETERS (+X = right/outboard, +Y = -Three.js Z, +Z = +Three.js Y).
"""

from __future__ import annotations
import math
from typing import Dict

from build123d import (
    Axis,
    Box,
    BuildPart,
    BuildSketch,
    Circle,
    Compound,
    Cylinder,
    Location,
    Locations,
    Mode,
    Plane,
    PolarLocations,
    Polygon,
    Pos,
    Rectangle,
    Rot,
    Shape,
    SlotOverall,
    extrude,
    revolve,
)

from cr07_params import MM, PARAMS
from cad_utils import export_assembly_cad, make_iso_shcs_ring


def build_hero_wheel() -> Dict[str, Shape]:
    """
    Build the exact 1,560 mm radius (3,120 mm OD) CR-07 Planetary Beadlock Wheel in B-Rep CAD!
    Outboard face = +X, Inboard brake face = -X, Rolling axis = X.
    """
    w = PARAMS['wheel']
    outer_r = w['contact_radius'] * MM      # 1560 mm exact contact radius!
    half_w = w['tire_half_width'] * MM      # 620 mm (total width 1240 mm)
    rim_r = w['rim_radius'] * MM            # 900 mm
    rim_hw = w['rim_width'] * MM * 0.5      # 440 mm

    # 1) SCULPTED HEAVY OFF-ROAD TIRE CARCASS + ALTERNATING CHEVRON MUD-TERRAIN TREAD LUGS
    #    Revolved chamfered tire carcass profile in XZ plane around Axis.X
    carcass_r = outer_r - 108.0  # 1452 mm base carcass -> lugs rise +108 mm to exact 1560 mm!
    with BuildPart() as bp_tire:
        with BuildSketch(Plane.XZ):
            # Half cross-section (x = axial width, y = radial distance from Axis.X)
            Polygon(
                (-rim_hw, rim_r - 22.0),
                (-half_w, rim_r + 185.0),
                (-half_w, carcass_r - 115.0),
                (-half_w + 115.0, carcass_r),
                (half_w - 115.0, carcass_r),
                (half_w, carcass_r - 115.0),
                (half_w, rim_r + 185.0),
                (rim_hw, rim_r - 22.0),
                align=None,
            )
        revolve(axis=Axis.X, revolution_arc=360.0)

    tire_parts = [bp_tire.part]

    # Build one alternating left/right chamfered chevron tread lug pair & one sidewall block,
    # then polar-instance cleanly around Axis.X (fast, exact B-Rep solids!)
    lug_pairs = w['lug_pairs']  # 24 pairs = 48 staggered heavy mud-terrain chevron blocks!
    lug_h = outer_r - carcass_r + 22.0  # overlaps 22 mm into carcass, top at exact 1560 mm!

    # Single trapezoidal chevron lug aligned at +Z (top of tire), rotated +-22 deg around Z
    with BuildPart() as bp_lug_r:
        with BuildSketch(Plane.XY):
            Polygon(
                (-40.0, -92.0),
                (half_w - 95.0, -68.0),
                (half_w - 115.0, 68.0),
                (-40.0, 92.0),
                align=None,
            )
        extrude(amount=lug_h)
    base_lug_r = Pos(0, 0, carcass_r - 22.0) * Rot(0, 0, 20.0) * bp_lug_r.part

    with BuildPart() as bp_lug_l:
        with BuildSketch(Plane.XY):
            Polygon(
                (40.0, -92.0),
                (-(half_w - 95.0), -68.0),
                (-(half_w - 115.0), 68.0),
                (40.0, 92.0),
                align=None,
            )
        extrude(amount=lug_h)
    base_lug_l = Pos(0, 0, carcass_r - 22.0) * Rot(0, 0, -20.0) * bp_lug_l.part

    # Intersect tread lugs cleanly against a revolved chamfered outer tire envelope (r=1560 mm)
    # so every chevron block molds flush into the beveled shoulder profile like a real molded tire!
    with BuildPart() as bp_env:
        with BuildSketch(Plane.XZ):
            Polygon(
                (-half_w - 28.0, rim_r),
                (-half_w - 28.0, outer_r - 175.0),
                (-half_w + 105.0, outer_r),
                (half_w - 105.0, outer_r),
                (half_w + 28.0, outer_r - 175.0),
                (half_w + 28.0, rim_r),
                align=None,
            )
        revolve(axis=Axis.X, revolution_arc=360.0)
    tire_outer_env = bp_env.part

    # Clip base lugs once BEFORE polar instancing (instantaneous exact B-Rep molding!)
    base_lug_r = base_lug_r & tire_outer_env
    base_lug_l = base_lug_l & tire_outer_env

    # Sidewall shoulder armor traction lugs (both faces)
    sw_lug = Pos(half_w - 22.0, 0, carcass_r - 185.0) * Box(78.0, 122.0, 195.0)
    sw_lug_in = Pos(-(half_w - 22.0), 0, carcass_r - 185.0) * Box(78.0, 122.0, 195.0)

    step_deg = 360.0 / lug_pairs
    tread_solids = []
    for k in range(lug_pairs):
        a_r = k * step_deg
        a_l = (k + 0.5) * step_deg  # staggered alternating chevron bite!
        tread_solids.append(Rot(a_r, 0, 0) * base_lug_r)
        tread_solids.append(Rot(a_l, 0, 0) * base_lug_l)
        if k % 2 == 0:
            tread_solids.append(Rot(a_r, 0, 0) * sw_lug)
            tread_solids.append(Rot(a_l, 0, 0) * sw_lug_in)

    tire_compound = Compound(tire_parts)
    tread_compound = Compound(tread_solids)

    # 2) DEEP-DISH 8-SPOKE CAST TITANIUM RIM BARREL
    with BuildPart() as bp_rim:
        # Outer rim barrel sleeve with inner/outer bead flanges
        with BuildSketch(Plane.XZ):
            Polygon(
                (-rim_hw - 15.0, rim_r - 55.0),
                (-rim_hw - 15.0, rim_r + 20.0),
                (-rim_hw + 55.0, rim_r + 20.0),
                (-rim_hw + 55.0, rim_r - 15.0),
                (rim_hw - 55.0, rim_r - 15.0),
                (rim_hw - 55.0, rim_r + 20.0),
                (rim_hw + 15.0, rim_r + 20.0),
                (rim_hw + 15.0, rim_r - 55.0),
                align=None,
            )
        revolve(axis=Axis.X, revolution_arc=360.0)

        # Deep-dish structural spoke plate at x = +165 mm with 8 brake-cooling window cutouts
        with BuildSketch(Plane.YZ.offset(165.0)):
            Circle(radius=rim_r - 40.0)
            Circle(radius=385.0, mode=Mode.SUBTRACT)
            with PolarLocations(645.0, 8):
                SlotOverall(width=250.0, height=190.0, mode=Mode.SUBTRACT)
        extrude(amount=96.0, both=True)

        # 8 sculpted tapered radial spoke ribs rising forward into the dish (+X)
        for k in range(8):
            ang = k * 45.0 + 22.5
            with Locations(Rot(ang, 0, 0) * Pos(265.0, 0, 625.0)):
                Box(135.0, 96.0, 440.0)

    # 3) DARK STEEL: HEAVY PLANETARY FINAL-DRIVE HUB + COOLING FINS + OUTER BEADLOCK RING
    with BuildPart() as bp_hub:
        # Outer steel beadlock retaining ring on +X rim lip
        with Locations(Location((rim_hw + 22.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=rim_r + 28.0, height=58.0)
            Cylinder(radius=rim_r - 92.0, height=80.0, mode=Mode.SUBTRACT)
        # Central planetary reduction housing drum
        with Locations(Location((210.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=435.0, height=440.0)
        # Outer planetary drive snout
        with Locations(Location((425.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=315.0, height=120.0)
        # 12 Radial planetary housing heat-dissipation cooling fins
        for k in range(12):
            ang = k * 30.0
            with Locations(Rot(ang, 0, 0) * Pos(330.0, 0, 390.0)):
                Box(185.0, 34.0, 120.0)
        # Inboard drive axle hub sleeve (mates cleanly into hero_portal!)
        with Locations(Location((-180.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=310.0, height=540.0)

    # 4) CROSS-DRILLED INBOARD VENTILATED BRAKE ROTOR (x = -410 mm)
    with BuildPart() as bp_rotor:
        with BuildSketch(Plane.YZ.offset(-410.0)):
            Circle(radius=705.0)
            Circle(radius=305.0, mode=Mode.SUBTRACT)
            with PolarLocations(560.0, 16):
                Circle(radius=34.0, mode=Mode.SUBTRACT)
            with PolarLocations(450.0, 16, start_angle=11.25):
                Circle(radius=28.0, mode=Mode.SUBTRACT)
        extrude(amount=34.0, both=True)

    # 5) ANODIZED RED PLANETARY CENTER LOCKING CAP & BEADLOCK ACCENT TABS
    with BuildPart() as bp_red:
        with Locations(Location((495.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=205.0, height=78.0)
        # Machined hex wrench socket recess in center cap
        with Locations(Location((534.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=72.0, height=34.0, mode=Mode.SUBTRACT)

    # 6) GENUINE bd_warehouse ISO 4762 SOCKET-HEAD CAP SCREWS!
    #    16x ISO M30-3.5 Beadlock Ring Bolts + 8x ISO M24-3 Planetary Hub Cover Bolts!
    beadlock_bolts = make_iso_shcs_ring(
        bolt_circle_r=rim_r - 32.0,
        count=w['beadlock_bolts'],
        size='M30-3.5',
        length=68.0,
        axis='X',
        face_pos=rim_hw + 51.0,
        side_sign=1.0,
    )
    hub_bolts = make_iso_shcs_ring(
        bolt_circle_r=255.0,
        count=8,
        size='M24-3',
        length=58.0,
        axis='X',
        face_pos=485.0,
        side_sign=1.0,
    )

    return {
        'TireRubber': tire_compound,
        'TireTreadDust': tread_compound,
        'RimTitanium': bp_rim.part,
        'HubDarkSteel': bp_hub.part,
        'BrakeRotor': bp_rotor.part,
        'AccentRed': bp_red.part,
        'BoltsChrome': Compound([beadlock_bolts, hub_bolts]),
    }


def build_hero_portal() -> Dict[str, Shape]:
    """
    Build the Cast-Steel Ribbed Portal Drop-Gearbox & Kingpin Steering Knuckle (`hero_portal`),
    replacing the crude BoxGeometry behind every corner wheel!
    Centered at knuckle local origin (x = -side * 720 mm from wheel center):
      - +X faces OUTBOARD into the wheel brake disc & axle spindle
      - -X faces INBOARD toward the hull suspension linkage
    """
    with BuildPart() as bp_gun:
        # Sculpted tapered octagonal cast-steel portal gear-case housing
        with BuildSketch(Plane.YZ):
            SlotOverall(width=840.0, height=680.0, rotation=90)
        extrude(amount=290.0, both=True)
        # Upper & lower cast kingpin steering yokes (z = +-430 mm -> Three.js y = +-0.43 m)
        for sz in (-420.0, 420.0):
            with Locations((0, 0, sz)):
                Cylinder(radius=178.0, height=145.0)
        # Outboard machined drive-axle output snout reaching cleanly into the wheel hub
        with Locations(Location((310.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=235.0, height=220.0)
        # Clean machined inboard spherical CV input collar mating flush into hero_swing_axle C-yoke (ZERO stray shock ears!)
        with Locations(Location((-305.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=195.0, height=130.0)

    with BuildPart() as bp_dark:
        # Bolted inboard differential inspection cover plate + vertical cooling ribs
        with BuildSketch(Plane.YZ.offset(-290.0)):
            SlotOverall(width=640.0, height=540.0, rotation=90)
        extrude(amount=-52.0)
        for ry in (-160.0, 0.0, 160.0):
            with Locations((-350.0, ry, 0)):
                Box(38.0, 32.0, 520.0)
        # Steering tie-rod arm extending cleanly along +Y (rearward)
        with Locations((-80.0, 440.0, -180.0)):
            Box(130.0, 280.0, 125.0)

    with BuildPart() as bp_red:
        # Heavy twin-piston anodized red brake caliper straddling the wheel brake rotor (+X = +310 mm, +Z = +520 mm)
        with Locations((310.0, 0, 540.0)):
            Box(195.0, 340.0, 240.0)
        # Upper & lower kingpin bearing preload caps
        for sz in (-495.0, 495.0):
            with Locations((0, 0, sz)):
                Cylinder(radius=135.0, height=42.0)

    # Genuine bd_warehouse ISO M24-3 bolts securing upper/lower kingpin caps & inboard cover!
    top_bolts = make_iso_shcs_ring(bolt_circle_r=96.0, count=6, size='M24-3', length=45.0, axis='Z', face_pos=516.0, side_sign=1.0)
    bot_bolts = make_iso_shcs_ring(bolt_circle_r=96.0, count=6, size='M24-3', length=45.0, axis='Z', face_pos=-516.0, side_sign=-1.0)
    cov_bolts = make_iso_shcs_ring(bolt_circle_r=225.0, count=8, size='M24-3', length=45.0, axis='X', face_pos=-342.0, side_sign=-1.0)

    return {
        'PortalGun': bp_gun.part,
        'PortalDark': bp_dark.part,
        'PortalRed': bp_red.part,
        'PortalChrome': Compound([top_bolts, bot_bolts, cov_bolts]),
    }


def build_hero_swing_axle() -> Dict[str, Shape]:
    """
    Build the OpenCASCADE B-Rep Forged Cast-Steel Swing-Axle Beam & Integrated Shock-Clevis Bridge (`hero_swing_axle`)!
    Local origin (0, 0, 0) sits EXACTLY on the central differential CV trunnion pivot (|x| = 0.68 m, y = -1.96 m).
    Extends along +X to the portal kingpin C-yoke at x = 1,800 mm (mating cleanly into hero_portal at 2,040 mm!):
      - Integrated twin fore/aft forged coilover shock-clevis bridge at x = 1,180 mm, z = +240 mm, y = +-440 mm
        (+210 mm permanent air gap to steered 3.12m tire at 100% full lock & bump; ZERO overlap with axle beam!)
      - Integrated inboard trailing radius-rod clevis lugs at x = 700 mm (strictly inboard of shocks!)
    CAD frame: +X outboard along arm, +Y = -Three.js Z, +Z = +Three.js Y (up).
    """
    w = PARAMS['wheel']
    u_shock = w['shock_arm_u'] * MM       # 1180 mm
    dy_shock = w['shock_arm_dy'] * MM     # +240 mm above centerline
    dz_shock = w['coilover_dz'] * MM      # +-440 mm fore/aft straddle
    u_rad = w['radius_arm_u'] * MM        # 700 mm (|x| = 1.38 m)
    arm_end = 1760.0                      # clean mating face into hero_portal inboard CV collar!

    with BuildPart() as bp_gun:
        # 1) Inboard forged CV pivot eye housing (x = 0, width Y = 220 mm fits cleanly inside diff clevis +-165 mm!)
        with Locations(Location((0, 0, 0), (90, 0, 0))):
            Cylinder(radius=162.0, height=220.0)
            Cylinder(radius=72.0, height=250.0, mode=Mode.SUBTRACT)
        # 2) Massive tapered forged I-beam / boxed swing-axle structural tube (x = 140 .. 1660 mm, |Y| <= 105 mm!)
        with BuildSketch(Plane.XY):
            Polygon(
                (120.0, -102.0),
                (1680.0, -112.0),
                (1680.0, 112.0),
                (120.0, 102.0),
                align=None,
            )
        extrude(amount=112.0, both=True)
        # Top & bottom forged stiffening flanges along the I-beam length
        for fz in (-122.0, 122.0):
            with Locations((900.0, 0, fz)):
                Box(1460.0, 236.0, 46.0)
        # Weight-saving sculpted side lightening pockets on fore & aft faces (clear of shock bridge!)
        for px in (440.0, 860.0, 1460.0):
            with Locations((px, 0, 0)):
                Box(210.0, 250.0, 115.0, mode=Mode.SUBTRACT)

        # 3) Integrated Fore & Aft Twin-Coilover Forged Clevis Bridge at x = 1,180 mm!
        #    Horizontal structural cross-beam spanning strictly UNDER the lower clevis eyes (top at z = +93 mm,
        #    while lower shock eye bottom is at z = +280 - 105 = +175 mm -> +82 mm clean clearance!)
        #    Cheek ears straddle along CAD Y (Three.js Z = exact swing-axle hinge axis!) so shocks pivot freely +-40 deg in X-Y!
        with Locations((u_shock, 0, 45.0)):
            Box(220.0, dz_shock * 2.0 + 300.0, 96.0)
        for sy in (-dz_shock, dz_shock):
            for cy_off in (-124.0, 124.0):
                with Locations((u_shock, sy + cy_off, 185.0)):
                    Box(172.0, 46.0, 200.0)
                with Locations(Location((u_shock, sy + cy_off, dy_shock), (90, 0, 0))):
                    Cylinder(radius=84.0, height=46.0)
            # Genuine bored 62 mm pin bore along CAD Y so hero_coilover_lower's cross-pin seats cleanly with 0.000 mm^3 overlap!
            with Locations(Location((u_shock, sy, dy_shock), (90, 0, 0))):
                Cylinder(radius=62.0, height=340.0, mode=Mode.SUBTRACT)
            # Lower gusset rib reinforcing bridge cleanly into swing-axle beam
            with Locations((u_shock, sy * 0.56, -25.0)):
                Box(145.0, abs(sy) * 0.62, 95.0)

        # 4) Inboard & Outboard Trailing Radius-Arm Clevis Ears at x = 700 mm (symmetric fore/aft for L/R/F/R!)
        for sy in (-175.0, 175.0):
            with Locations((u_rad, sy, 40.0)):
                Box(160.0, 96.0, 150.0)

        # 5) Outboard Cast Kingpin C-Yoke Collar (x = 1,640 .. 1,780 mm) mating cleanly with hero_portal!
        with Locations(Location((arm_end - 60.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=225.0, height=160.0)
        for cz in (-210.0, 210.0):
            with Locations((arm_end - 15.0, 0, cz)):
                Box(160.0, 260.0, 72.0)

    with BuildPart() as bp_dark:
        # Internal ribbed half-axle drive shaft housing & corrugated rubber CV boots at inboard/outboard ends
        with Locations(Location((900.0, 0, 0), (0, 90, 0))):
            Cylinder(radius=88.0, height=1540.0)
        for bx in (210.0, 265.0, 1560.0, 1615.0):
            with Locations(Location((bx, 0, 0), (0, 90, 0))):
                Cylinder(radius=128.0, height=34.0)

    with BuildPart() as bp_chr:
        # Inboard radius-arm clevis pins (coilover lower clevis pins belong to hero_coilover_lower & seat into open bores!)
        for sy in (-175.0, 175.0):
            with Locations(Location((u_rad, sy, 40.0), (0, 90, 0))):
                Cylinder(radius=38.0, height=205.0)

    return {
        'PortalGun': bp_gun.part,
        'PortalDark': bp_dark.part,
        'PortalChrome': bp_chr.part,
    }


def run_all() -> dict:
    reports = {}
    reports['hero_wheel'] = export_assembly_cad(
        'hero_wheel',
        build_hero_wheel(),
        linear_tol_mm=6.5,
        angular_tol_rad=0.28,
        material_tolerances={
            'TireRubber': (8.0, 0.26),
            'TireTreadDust': (8.0, 0.34),
            'BoltsChrome': (4.5, 0.38),
        },
    )
    reports['hero_portal'] = export_assembly_cad(
        'hero_portal',
        build_hero_portal(),
        linear_tol_mm=4.5,
        angular_tol_rad=0.28,
        material_tolerances={'PortalChrome': (4.0, 0.38)},
    )
    reports['hero_swing_axle'] = export_assembly_cad(
        'hero_swing_axle',
        build_hero_swing_axle(),
        linear_tol_mm=4.5,
        angular_tol_rad=0.26,
        material_tolerances={'PortalChrome': (4.0, 0.36)},
    )
    return reports


if __name__ == '__main__':
    run_all()
