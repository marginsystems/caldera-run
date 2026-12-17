"""
CR-07 Heavy Terrane Crawler — OpenCASCADE B-Rep CAD Generator (Build123d + bd_warehouse):
  1. hero_bogie           : Cast ribbed tracked bogie chassis, involute 14-tooth drive sprockets,
                            flanged road wheels, hydraulic tensioner, hollow-center stepped
                            walking-beam axle, revolved ball bearings & ISO 4762 cap screws
  2. hero_cleat           : Forged armored dual-grouser track shoe with drive guide horn & pin ears
  3. hero_arm_link        : 2,100 mm FIXED-LENGTH forged I-beam outboard bogie trailing arm
  4. hero_wheel_arm_link  : 1,720 mm FIXED-LENGTH forged I-beam corner wheel trailing arm
  5. hero_coilover_upper  : Piggyback nitrogen-reservoir hydraulic damper body + billet clamps + preload collar
  6. hero_coilover_lower  : Hard-chrome piston rod + lower spring perch + jounce cushion + forged clevis
  7. hero_coilover_spring : Genuine OpenCASCADE Helix-swept heavy steel coil spring (1,000 mm unit length)

Coordinate frame: CAD/Blender Z-up in MILLIMETERS (+X = right, +Y = -Three.js Z, +Z = +Three.js Y).
"""

from __future__ import annotations
import math
from typing import Dict

import build123d as bd
from build123d import (
    Align,
    Axis,
    Box,
    BuildLine,
    BuildPart,
    BuildSketch,
    Circle,
    Compound,
    Cylinder,
    Helix,
    Line,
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
    Torus,
    chamfer,
    extrude,
    fillet,
    make_face,
    sweep,
)

from cr07_params import MM, PARAMS
from cad_utils import (
    export_assembly_cad,
    make_heavy_roller_bearing,
    make_iso_shcs_ring,
)


def _make_involute_sprocket(
    pitch_r: float,
    teeth: int,
    thickness: float,
    bore_r: float,
    relief_holes: int = 6,
) -> Shape:
    """
    Build a genuine machined drive sprocket solid (centered at origin, axis along X)
    with chamfered tooth flanks, circular mud-relief cutouts, and recessed hub shoulder.
    """
    tooth_h = 46.0
    root_r = pitch_r - 36.0
    tip_r = pitch_r + tooth_h * 0.55
    step = math.tau / teeth

    # Build closed gear tooth polygon in YZ plane (normal = X)
    pts = []
    for k in range(teeth):
        a0 = k * step
        pts.append((root_r * math.cos(a0 - step * 0.28), root_r * math.sin(a0 - step * 0.28)))
        pts.append((pitch_r * math.cos(a0 - step * 0.16), pitch_r * math.sin(a0 - step * 0.16)))
        pts.append((tip_r * math.cos(a0 - step * 0.08), tip_r * math.sin(a0 - step * 0.08)))
        pts.append((tip_r * math.cos(a0 + step * 0.08), tip_r * math.sin(a0 + step * 0.08)))
        pts.append((pitch_r * math.cos(a0 + step * 0.16), pitch_r * math.sin(a0 + step * 0.16)))
        pts.append((root_r * math.cos(a0 + step * 0.28), root_r * math.sin(a0 + step * 0.28)))

    with BuildPart() as bp:
        with BuildSketch(Plane.YZ):
            Polygon(*pts, align=None)
            Circle(radius=bore_r, mode=Mode.SUBTRACT)
            # Circular mud-relief weight cutouts
            relief_circle_r = 0.54 * (bore_r + root_r)
            relief_r = min(58.0, (root_r - bore_r) * 0.24)
            with PolarLocations(relief_circle_r, relief_holes):
                Circle(radius=relief_r, mode=Mode.SUBTRACT)
        extrude(amount=thickness * 0.5, both=True)
        # Raised machined hub collar on both sides
        with BuildSketch(Plane.YZ):
            Circle(radius=bore_r + 74.0)
            Circle(radius=bore_r, mode=Mode.SUBTRACT)
        extrude(amount=thickness * 0.5 + 32.0, both=True)
    return bp.part


def build_hero_bogie() -> Dict[str, Shape]:
    """
    Build the complete CR-07 Tracked Bogie Pod in OpenCASCADE B-Rep CAD:
      - Track belt spans |x| <= 450 mm, y in [-860..+860 mm] (between sprockets), z in [-440..+440 mm]
      - Forged stepped horizontal central walking-beam axle at (y=0, z=0) passes through
        the hollow track center out to x = +-750 mm with machined bronze bushings, revolved
        heavy bearings, and bolted anodized red trunnion end-caps!
    """
    b = PARAMS['bogie']
    half_span = b['half_span'] * MM           # 860 mm
    spr_r = b['sprocket_radius'] * MM         # 440 mm
    axle_r = b['axle_radius'] * MM            # 165 mm
    axle_half_l = b['axle_half_length'] * MM  # 750 mm

    # 1) GUNMETAL CAST-STEEL RIBBED BOGIE SIDE-FRAMES + TENSIONER HOUSING
    #    Two symmetrical structural side-beams at x = +-295 mm (strictly inside track width +-450 mm)
    #    connected by 3 heavy internal cross-bulkheads and a central walking-beam bearing cradle!
    gun_parts = []
    frame_len = half_span * 2.0 + 360.0  # 2080 mm
    frame_h = 440.0                      # z in [-220..+220 mm], leaves 220 mm clear to upper/lower belt!
    for sx in (-295.0, 295.0):
        with BuildPart() as bp_side:
            # Main cast side-frame beam with chamfered octagonal nose/tail ends
            with BuildSketch(Plane.YZ.offset(sx)):
                SlotOverall(width=frame_len, height=frame_h)
                # 2 machined oblong weight-relief pockets fore & aft of central trunnion
                for py in (-450.0, 450.0):
                    with Locations((py, 0)):
                        SlotOverall(width=380.0, height=160.0, mode=Mode.SUBTRACT)
                # Central walking-beam axle bore
                Circle(radius=axle_r + 6.0, mode=Mode.SUBTRACT)
                # Fore/aft sprocket axle bores
                for sy in (-half_span, half_span):
                    with Locations((sy, 0)):
                        Circle(radius=115.0, mode=Mode.SUBTRACT)
            extrude(amount=46.0, both=True)

            # Raised perimeter I-beam structural stiffening lip on outboard face
            with BuildSketch(Plane.YZ.offset(sx + (46.0 if sx > 0 else -46.0))):
                SlotOverall(width=frame_len - 40.0, height=frame_h - 30.0)
                SlotOverall(width=frame_len - 130.0, height=frame_h - 120.0, mode=Mode.SUBTRACT)
            extrude(amount=22.0 if sx > 0 else -22.0)

            # Heavy circular cast walking-beam bearing boss around center (y=0, z=0)
            with Locations(Location((sx, 0, 0), (0, 90, 0))):
                Cylinder(radius=250.0, height=130.0)
                Cylinder(radius=axle_r + 6.0, height=150.0, mode=Mode.SUBTRACT)
        gun_parts.append(bp_side.part)

    # Central horizontal structural torque tube + fore/aft cross-members joining left & right frames
    with BuildPart() as bp_cross:
        # Central walking-beam axle sleeve housing between side-frames (x in [-260..+260])
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=225.0, height=520.0)
            Cylinder(radius=axle_r + 4.0, height=540.0, mode=Mode.SUBTRACT)
        # Fore & aft hydraulic track-tensioner cylinder housings
        for sy in (-470.0, 470.0):
            with Locations((0, sy, 45.0)):
                Box(540.0, 145.0, 130.0)
            with Locations((0, sy, -105.0)):
                Box(540.0, 110.0, 95.0)
        # 3 lower road-wheel bogie drop-arms & axle bosses
        for ry in (-420.0, 0.0, 420.0):
            with Locations((0, ry, -245.0)):
                Box(590.0, 140.0, 135.0)
    gun_parts.append(bp_cross.part)

    # 2) DARK STEEL: STATIONARY SPROCKET/ROLLER BEARING BOSSES (rotating sprockets & rollers exported separately!)
    dark_parts = []
    # Stationary inner axle dust-seal collars inside the side-frames (sprockets & rollers spin independently!)
    for sy in (-half_span, half_span):
        dark_parts.append(Location((0, sy, 0), (0, 90, 0)) * Cylinder(radius=134.0, height=620.0))

    # 3) TITANIUM: STEPPED FORGED WALKING-BEAM CENTRAL AXLE + REVOLVED BEARING RACES
    ti_parts = []
    chrome_parts = []
    red_parts = []
    bronze_parts = []

    with BuildPart() as bp_axle:
        # Main forged central shaft through hollow center of track loop (x in [-750..+750])
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=axle_r, height=axle_half_l * 2.0)
            # Stepped central load shoulder
            Cylinder(radius=axle_r + 18.0, height=620.0)
            # Stepped protruding outer & inner bearing clamping flanges (x = +-515 mm)
            for sx in (-515.0, 515.0):
                with Locations((0, 0, sx)):
                    Cylinder(radius=axle_r + 48.0, height=56.0)
    ti_parts.append(bp_axle.part)

    # Machined bronze thrust bearing sleeves right where the outboard trailing arm (x=+-620)
    # and inboard coilover clevis (x=+-680) clamp onto the protruding walking-beam axle!
    for sx in (-640.0, 640.0):
        with BuildPart() as bp_brz:
            with Locations(Location((sx, 0, 0), (0, 90, 0))):
                Cylinder(radius=axle_r + 28.0, height=175.0)
                Cylinder(radius=axle_r + 1.0, height=185.0, mode=Mode.SUBTRACT)
        bronze_parts.append(bp_brz.part)

    # Genuine revolved heavy deep-groove ball bearings at both central trunnion cheeks (x = +-385 mm)
    trunnion_races, trunnion_balls = make_heavy_roller_bearing(bore_r=170.0, outer_r=248.0, width=54.0, ball_count=12)
    for sx in (-385.0, 385.0):
        loc = Location((sx, 0, 0), (0, 90, 0))
        ti_parts.append(loc * trunnion_races)
        chrome_parts.append(loc * trunnion_balls)

    # Hydraulic track-tensioner chrome piston rods spanning between fore & aft housings
    for sx in (-125.0, 125.0):
        chrome_parts.append(Location((sx, 0, 45.0), (90, 0, 0)) * Cylinder(radius=38.0, height=1480.0))

    # 4) ANODIZED RED CAPS & GENUINE bd_warehouse ISO 4762 SOCKET-HEAD CAP SCREWS ON CENTRAL WALKING-BEAM AXLE!
    for sx in (-1.0, 1.0):
        with BuildPart() as bp_cap:
            with Locations(Location((sx * (axle_half_l + 24.0), 0, 0), (0, 90, 0))):
                Cylinder(radius=axle_r + 14.0, height=56.0)
        red_parts.append(bp_cap.part)
        chrome_parts.append(
            make_iso_shcs_ring(
                bolt_circle_r=axle_r - 36.0,
                count=6,
                size='M24-3',
                length=55.0,
                axis='X',
                face_pos=sx * (axle_half_l + 50.0),
                side_sign=sx,
            )
        )

    return {
        'BogieGun': Compound(gun_parts),
        'BogieDark': Compound(dark_parts),
        'BogieTi': Compound(ti_parts),
        'BogieBronze': Compound(bronze_parts),
        'BogieChrome': Compound(chrome_parts),
        'BogieRed': Compound(red_parts),
    }


def build_hero_bogie_sprocket() -> Dict[str, Shape]:
    """
    Independent SPINNING Fore/Aft 14-Tooth Involute Drive Sprocket Assembly (`hero_bogie_sprocket`),
    centered on its own rotation axle at (0, 0, 0), spinning around X in 1:1 sync with the track cleats!
    """
    b = PARAMS['bogie']
    spr_r = b['sprocket_radius'] * MM  # 440 mm

    sprocket_template = _make_involute_sprocket(
        pitch_r=spr_r - 28.0,
        teeth=b['sprocket_teeth'],
        thickness=96.0,
        bore_r=112.0,
        relief_holes=6,
    )
    dark_parts = [
        Pos(-175.0, 0, 0) * sprocket_template,
        Pos(175.0, 0, 0) * sprocket_template,
        Location((0, 0, 0), (0, 90, 0)) * Cylinder(radius=110.0, height=840.0),
    ]
    red_parts = []
    ti_parts = []
    chrome_parts = []

    for sx in (-1.0, 1.0):
        # Anodized red drive-hub cap + high-contrast machined titanium index bar so rotation reads crisply!
        red_parts.append(Location((sx * 425.0, 0, 0), (0, 90, 0)) * Cylinder(radius=128.0, height=44.0))
        ti_parts.append(Pos(sx * 448.0, 0, 0) * Box(14.0, 210.0, 42.0))
        chrome_parts.append(
            make_iso_shcs_ring(
                bolt_circle_r=86.0,
                count=6,
                size='M24-3',
                length=45.0,
                axis='X',
                face_pos=sx * 446.0,
                side_sign=sx,
            )
        )

    return {
        'BogieDark': Compound(dark_parts),
        'BogieRed': Compound(red_parts),
        'BogieTi': Compound(ti_parts),
        'BogieChrome': Compound(chrome_parts),
    }


def build_hero_bogie_roller() -> Dict[str, Shape]:
    """
    Independent SPINNING Lower Road-Wheel Bogie Roller Assembly (`hero_bogie_roller`),
    centered at (0, 0, 0), spinning around X at exact rolling ratio (0.50 / 0.152) against bottom track!
    """
    with BuildPart() as bp_wheel:
        for rx in (-195.0, 195.0):
            with BuildSketch(Plane.YZ.offset(rx)):
                Circle(radius=152.0)
                with PolarLocations(98.0, 5):
                    Circle(radius=28.0, mode=Mode.SUBTRACT)
            extrude(amount=70.0, both=True)
            # Outer guiding flange rim
            with Locations(Location((rx, 0, 0), (0, 90, 0))):
                Cylinder(radius=170.0, height=26.0)
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=62.0, height=760.0)

    red_parts = []
    ti_parts = []
    for sx in (-1.0, 1.0):
        red_parts.append(Location((sx * 392.0, 0, 0), (0, 90, 0)) * Cylinder(radius=56.0, height=28.0))
        # High-contrast machined cross-slot bar on road-wheel cap so fast spin reads clearly!
        ti_parts.append(Pos(sx * 408.0, 0, 0) * Box(12.0, 92.0, 22.0))

    return {
        'BogieDark': bp_wheel.part,
        'BogieRed': Compound(red_parts),
        'BogieTi': Compound(ti_parts),
    }


def build_hero_bogie_carrier() -> Dict[str, Shape]:
    """
    Independent SPINNING Upper Track-Return Carrier Roller (`hero_bogie_carrier`),
    centered at (0, 0, 0), spinning around X at exact rolling ratio (0.50 / 0.098)!
    """
    with BuildPart() as bp_car:
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=98.0, height=580.0)
        for rx in (-265.0, 265.0):
            with Locations(Location((rx, 0, 0), (0, 90, 0))):
                Cylinder(radius=116.0, height=24.0)
    ti_parts = [
        Pos(-294.0, 0, 0) * Box(12.0, 140.0, 24.0),
        Pos(294.0, 0, 0) * Box(12.0, 140.0, 24.0),
    ]
    return {
        'BogieDark': bp_car.part,
        'BogieTi': Compound(ti_parts),
    }


def build_hero_cleat() -> Dict[str, Shape]:
    """
    Build a genuine cast-steel dual-grouser caterpillar track shoe (hero_cleat)
    centered on contact surface: width 900 mm (X), pitch 205 mm (Y), height 60 mm (Z).
    """
    with BuildPart() as bp:
        # Beveled forged track base plate
        with Locations((0, 0, 14.0)):
            Box(900.0, 198.0, 28.0)
        # Twin aggressive trapezoidal mud-biting grouser bars
        for gy in (-54.0, 54.0):
            with BuildSketch(Plane.YZ):
                Polygon(
                    (gy - 22.0, 26.0),
                    (gy + 22.0, 26.0),
                    (gy + 12.0, 62.0),
                    (gy - 12.0, 62.0),
                    align=None,
                )
            extrude(amount=442.0, both=True)
        # Central inward-pointing sprocket drive guide horn (engages cleanly between twin sprockets!)
        with BuildSketch(Plane.XZ):
            Polygon((-48.0, 2.0), (48.0, 2.0), (26.0, -52.0), (-26.0, -52.0), align=None)
        extrude(amount=62.0, both=True)
        # Side hinge pin knuckles
        for kx in (-375.0, 375.0):
            with Locations(Location((kx, 96.0, 12.0), (0, 90, 0))):
                Cylinder(radius=18.0, height=96.0)
    return {'CleatSteel': bp.part}


def build_forged_arm_link(length_mm: float, width_mm: float = 200.0, depth_root_mm: float = 290.0) -> Dict[str, Shape]:
    """
    Build a FIXED-LENGTH forged I-beam trailing arm link in OpenCASCADE B-Rep CAD!
      - Start pivot bore centered at (0, 0, 0), bore axis along X
      - End pivot bore centered at (0, 0, +length_mm), bore axis along X
      - Tapered forged I-beam cross-section with recessed central web, 4 milled elliptical
        weight-relief pockets, reinforced bearing bosses, bronze bushings, revolved heavy
        bearings, anodized red retaining caps, and genuine bd_warehouse ISO M24-3 bolts!
      - ZERO mesh scaling needed in Three.js! Every eye and bolt stays 100% circular!
    """
    depth_tip_mm = depth_root_mm * 0.84
    eye_r = max(172.0, depth_root_mm * 0.62)
    bore_r = 96.0
    half_w = width_mm * 0.5
    web_t = width_mm * 0.36  # recessed central I-beam web thickness

    # 1) FORGED GUNMETAL I-BEAM STRUCTURAL BODY
    with BuildPart() as bp_arm:
        # Outer tapered structural outline in YZ plane (normal = X), extruded full width
        with BuildSketch(Plane.YZ):
            Polygon(
                (-depth_root_mm * 0.5, 0.0),
                (depth_root_mm * 0.5, 0.0),
                (depth_tip_mm * 0.5, length_mm),
                (-depth_tip_mm * 0.5, length_mm),
                align=None,
            )
            # Forged circular end clevis bosses
            Circle(radius=eye_r)
            with Locations((0, length_mm)):
                Circle(radius=eye_r * 0.94)
        extrude(amount=half_w, both=True)

        # Mill deep I-beam flange pockets on BOTH left and right faces (-X and +X)!
        pocket_depth = (width_mm - web_t) * 0.5
        for side in (-1.0, 1.0):
            with BuildSketch(Plane.YZ.offset(side * (half_w + 1.0))):
                # Tapered recessed I-beam web pocket between the two bearing eyes
                Polygon(
                    (-depth_root_mm * 0.30, eye_r + 65.0),
                    (depth_root_mm * 0.30, eye_r + 65.0),
                    (depth_tip_mm * 0.28, length_mm - eye_r - 65.0),
                    (-depth_tip_mm * 0.28, length_mm - eye_r - 65.0),
                    align=None,
                )
            extrude(amount=-side * (pocket_depth + 1.0), mode=Mode.SUBTRACT)

        # Mill 4 clean through-web elliptical lightening pockets along the recessed I-beam web!
        pocket_count = 4
        span_start = eye_r + 170.0
        span_end = length_mm - eye_r - 170.0
        if span_end > span_start + 120.0:
            step = (span_end - span_start) / pocket_count
            with BuildSketch(Plane.YZ):
                for idx in range(pocket_count):
                    cz = span_start + (idx + 0.5) * step
                    with Locations((0, cz)):
                        slot_l = max(step * 0.62, 140.0)
                        slot_w = min(115.0, depth_tip_mm * 0.42, slot_l * 0.72)
                        SlotOverall(width=slot_l, height=slot_w, rotation=90)
            extrude(amount=half_w + 20.0, both=True, mode=Mode.SUBTRACT)

        # Bore clean coaxial bearing seats through both pivot eyes!
        for pz in (0.0, length_mm):
            with Locations(Location((0, 0, pz), (0, 90, 0))):
                Cylinder(radius=bore_r + 22.0, height=width_mm + 40.0, mode=Mode.SUBTRACT)
    arm_body = bp_arm.part

    # 2) DARK STEEL BEARING HOUSINGS & STRUCTURAL COLLARS
    dark_parts = []
    bronze_parts = []
    ti_parts = []
    chrome_parts = []
    red_parts = []

    brg_races, brg_balls = make_heavy_roller_bearing(bore_r=76.0, outer_r=bore_r + 20.0, width=42.0, ball_count=10)
    for pz in (0.0, length_mm):
        # Heavy bronze pivot bushing sleeve protruding slightly for clean cheek seating
        with BuildPart() as bp_bush:
            with Locations(Location((0, 0, pz), (0, 90, 0))):
                Cylinder(radius=bore_r + 20.0, height=width_mm + 26.0)
                Cylinder(radius=76.0, height=width_mm + 40.0, mode=Mode.SUBTRACT)
        bronze_parts.append(bp_bush.part)

        # Forged pivot cross-pin + revolved bearings + flush-counterbored red end-caps!
        dark_parts.append(Location((0, 0, pz), (0, 90, 0)) * Cylinder(radius=75.0, height=width_mm + 24.0))
        for side in (-1.0, 1.0):
            # Revolved bearing seated cleanly inside eye cheek
            loc_b = Location((side * (half_w - 22.0), 0, pz), (0, 90, 0))
            ti_parts.append(loc_b * brg_races)
            chrome_parts.append(loc_b * brg_balls)
            # Counterbored anodized red pivot cap + 6x ISO M24-3 cap screws (flush-seated for +42mm track clearance!)
            red_parts.append(
                Location((side * (half_w + 6.0), 0, pz), (0, 90, 0)) * Cylinder(radius=116.0, height=28.0)
            )
            chrome_parts.append(
                Pos(0, 0, pz) * make_iso_shcs_ring(
                    bolt_circle_r=82.0,
                    count=6,
                    size='M24-3',
                    length=40.0,
                    axis='X',
                    face_pos=side * (half_w + 14.0),
                    side_sign=side,
                )
            )

    return {
        'ArmGun': arm_body,
        'ArmDark': Compound(dark_parts),
        'ArmBronze': Compound(bronze_parts),
        'ArmTi': Compound(ti_parts),
        'ArmChrome': Compound(chrome_parts),
        'ArmRed': Compound(red_parts),
    }


def build_coilover_assembly() -> tuple[Dict[str, Shape], Dict[str, Shape], Dict[str, Shape]]:
    """
    Build the 3-piece real telescoping piggyback hydraulic coilover damper in OpenCASCADE B-Rep:
      1. hero_coilover_upper  : z=0 upper spherical clevis -> z=+1180 mm damper barrel + piggyback N2 tank
      2. hero_coilover_lower  : z=0 lower spherical clevis -> z=+2900 mm hard-chrome piston rod + spring seat
      3. hero_coilover_spring : genuine OpenCASCADE Helix-swept heavy steel coil spring (z=0..+1000 mm)
    """
    b = PARAMS['bogie']
    outer_r = b['inner_strut_outer_radius'] * MM  # 135 mm
    rod_r = b['inner_strut_rod_radius'] * MM      # 75 mm
    spr_R = b['inner_strut_spring_major_r'] * MM  # 155 mm
    spr_r = b['inner_strut_spring_wire_r'] * MM   # 34 mm

    # --- 1) UPPER HYDRAULIC RESERVOIR BODY & PIGGYBACK NITROGEN CANISTER ---
    barrel_len = 1140.0
    with BuildPart() as bp_up_dark:
        # Main machined hydraulic damper cylinder (z = 110..1140 mm)
        with Locations((0, 0, 110.0 + (barrel_len - 110.0) * 0.5)):
            Cylinder(radius=outer_r, height=barrel_len - 110.0)
        # Upper forged spherical rod-end eye at z = 0 (bore along X)
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=118.0, height=160.0)
            Cylinder(radius=54.0, height=190.0, mode=Mode.SUBTRACT)
        # Neck transition into damper cap
        with Locations((0, 0, 95.0)):
            Cylinder(radius=96.0, height=110.0)
        # External piggyback nitrogen reservoir cylinder offset at +Y = 235 mm
        with Locations((0, 235.0, 560.0)):
            Cylinder(radius=74.0, height=680.0)
        # Twin CNC billet bridge clamps binding main body to piggyback N2 reservoir
        for cz in (320.0, 780.0):
            with Locations((0, 118.0, cz)):
                Box(152.0, 265.0, 68.0)

    with BuildPart() as bp_up_red:
        # Anodized red upper threaded spring preload collar & lock nut (seated around z = 420..530 mm)
        with Locations((0, 0, 440.0)):
            Cylinder(radius=spr_R + 42.0, height=68.0)
        with Locations((0, 0, 505.0)):
            Cylinder(radius=spr_R + 30.0, height=44.0)
        # Piggyback N2 Schrader valve cap & end dome
        with Locations((0, 235.0, 215.0)):
            Cylinder(radius=78.0, height=42.0)
        with Locations((0, 235.0, 905.0)):
            Cylinder(radius=78.0, height=42.0)

    with BuildPart() as bp_up_chr:
        # Lower machined chrome wiper-seal gland nut at z = 1140 mm
        with Locations((0, 0, barrel_len + 20.0)):
            Cylinder(radius=outer_r * 0.92, height=76.0)
        # Upper clevis cross-pin
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=52.0, height=225.0)
        # Billet clamp pinch bolts
        for cz in (320.0, 780.0):
            for sx in (-46.0, 46.0):
                with Locations(Location((sx, 118.0, cz), (90, 0, 0))):
                    Cylinder(radius=14.0, height=180.0)

    upper_mats = {
        'StrutDark': bp_up_dark.part,
        'StrutRed': bp_up_red.part,
        'StrutChrome': bp_up_chr.part,
    }

    # --- 2) LOWER FORGED CLEVIS + SPRING PERCH + JOUNCE BUMPER + PISTON STUB ---
    # Rigid lower hardware stays strictly 0..470 mm from target clevis (never pokes through hull at jounce!),
    # while the coaxial hard-chrome piston shaft telescopes strictly inside the upper hydraulic barrel!
    rod_len = 360.0
    with BuildPart() as bp_lo_chr:
        with Locations((0, 0, 110.0 + rod_len * 0.5)):
            Cylinder(radius=rod_r, height=rod_len)
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=52.0, height=225.0)

    with BuildPart() as bp_lo_dark:
        # Forged lower clevis eye at z = 0
        with Locations(Location((0, 0, 0), (0, 90, 0))):
            Cylinder(radius=116.0, height=160.0)
            Cylinder(radius=54.0, height=190.0, mode=Mode.SUBTRACT)
        with Locations((0, 0, 95.0)):
            Cylinder(radius=98.0, height=110.0)
        # Rubber jounce bumper cushion seated above lower perch
        with Locations((0, 0, 315.0)):
            Cylinder(radius=rod_r + 36.0, height=140.0)

    with BuildPart() as bp_lo_red:
        # Anodized red machined lower spring perch dish at z = 215 mm
        with Locations((0, 0, 215.0)):
            Cylinder(radius=spr_R + 44.0, height=58.0)

    lower_mats = {
        'StrutChrome': bp_lo_chr.part,
        'StrutDark': bp_lo_dark.part,
        'StrutRed': bp_lo_red.part,
    }

    # --- 3) GENUINE OPENCASCADE HELIX-SWEPT STEEL COIL SPRING (z = 0..1000 mm) ---
    turns = 8.0
    free_h = 1000.0
    pitch = free_h / turns
    helix_wire = Helix(pitch=pitch, height=free_h, radius=spr_R)
    start_plane = Plane(origin=helix_wire.position_at(0), z_dir=helix_wire.tangent_at(0))
    with BuildPart() as bp_spr:
        with BuildSketch(start_plane):
            Circle(radius=spr_r)
        sweep(path=helix_wire, is_frenet=True)

    spring_mats = {
        'SpringSteel': bp_spr.part,
    }
    return upper_mats, lower_mats, spring_mats


def run_all() -> dict:
    b = PARAMS['bogie']
    w = PARAMS['wheel']
    reports = {}

    reports['hero_bogie'] = export_assembly_cad(
        'hero_bogie',
        build_hero_bogie(),
        linear_tol_mm=4.5,
        angular_tol_rad=0.26,
        material_tolerances={'BogieChrome': (3.5, 0.34), 'BogieTi': (4.0, 0.28)},
    )
    reports['hero_bogie_sprocket'] = export_assembly_cad(
        'hero_bogie_sprocket',
        build_hero_bogie_sprocket(),
        linear_tol_mm=4.0,
        angular_tol_rad=0.26,
        material_tolerances={'BogieChrome': (3.5, 0.36)},
    )
    reports['hero_bogie_roller'] = export_assembly_cad(
        'hero_bogie_roller',
        build_hero_bogie_roller(),
        linear_tol_mm=3.5,
        angular_tol_rad=0.26,
    )
    reports['hero_bogie_carrier'] = export_assembly_cad(
        'hero_bogie_carrier',
        build_hero_bogie_carrier(),
        linear_tol_mm=3.5,
        angular_tol_rad=0.26,
    )
    reports['hero_cleat'] = export_assembly_cad(
        'hero_cleat',
        build_hero_cleat(),
        linear_tol_mm=3.0,
        angular_tol_rad=0.24,
    )
    reports['hero_arm_link'] = export_assembly_cad(
        'hero_arm_link',
        build_forged_arm_link(length_mm=b['outer_arm_l1'] * MM, width_mm=176.0, depth_root_mm=285.0),
        linear_tol_mm=4.0,
        angular_tol_rad=0.28,
        material_tolerances={'ArmChrome': (3.5, 0.36)},
    )
    reports['hero_wheel_arm_link'] = export_assembly_cad(
        'hero_wheel_arm_link',
        build_forged_arm_link(length_mm=w['arm_l1'] * MM, width_mm=196.0, depth_root_mm=310.0),
        linear_tol_mm=4.0,
        angular_tol_rad=0.28,
        material_tolerances={'ArmChrome': (3.5, 0.36)},
    )

    up_m, lo_m, sp_m = build_coilover_assembly()
    reports['hero_coilover_upper'] = export_assembly_cad('hero_coilover_upper', up_m, linear_tol_mm=3.5, angular_tol_rad=0.26)
    reports['hero_coilover_lower'] = export_assembly_cad('hero_coilover_lower', lo_m, linear_tol_mm=3.5, angular_tol_rad=0.26)
    reports['hero_coilover_spring'] = export_assembly_cad('hero_coilover_spring', sp_m, linear_tol_mm=4.5, angular_tol_rad=0.34)
    return reports


if __name__ == '__main__':
    run_all()
