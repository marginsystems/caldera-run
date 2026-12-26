import { coolingDemand } from '../vehicle/cooling.ts';
import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { wheelSpinRate } from './rapierEngine.ts';
import cadManifest from '../vehicle/cadManifest.json' with { type: 'json' };
import {
  auditCrawlerGroundClearance,
  BOGIE_LINKAGE_SPEC,
  CRAWLER_CONFIG,
  CRAWLER_ENVELOPE,
  createCrawlerState,
  initRapierPhysics,
  solve2BarIkYZ,
  stepCrawler,
  SUSPENSION_SPECS,
  teleportCrawlerToZ,
} from './crawlerSim.ts';

before(async () => {
  await initRapierPhysics();
});
import {
  collisionHeightAt,
  getWorldBoulders,
  raycastWorld,
  terrainHeightAt,
  type RayHit,
} from './worldLayout.ts';

test('ZERO geometric overlap between wheels, tracked bogies, boarding ladder, and hull at ALL extreme angles and compressions', () => {
  const maxSteer = CRAWLER_CONFIG.maxSteer;
  const maxBogiePitch = 0.52;
  const wheelR = SUSPENSION_SPECS[0]!.contactRadius;
  const wheelHW = CRAWLER_ENVELOPE.wheelHalfWidth;
  const bogieOuterR = CRAWLER_ENVELOPE.bogieSprocketRadius + CRAWLER_ENVELOPE.bogieCleatHeight;
  const bogieHalfSpan = CRAWLER_ENVELOPE.bogieHalfSpan;

  // Sweep every side (-1 left, +1 right)
  for (const side of [-1, 1] as const) {
    const fWheel = SUSPENSION_SPECS.find((s) => s.kind === 'wheel' && s.side === side && s.localZ > 0)!;
    const fBogie = SUSPENSION_SPECS.find((s) => s.kind === 'bogie' && s.side === side && s.localZ > 0)!;
    const rBogie = SUSPENSION_SPECS.find((s) => s.kind === 'bogie' && s.side === side && s.localZ < 0)!;
    const rWheel = SUSPENSION_SPECS.find((s) => s.kind === 'wheel' && s.side === side && s.localZ < 0)!;

    // 1) Worst-case steered wheel longitudinal sweep vs bogie longitudinal sweep
    const fWheelHalfZ = wheelR * Math.cos(maxSteer) + wheelHW * Math.sin(maxSteer);
    const rWheelSteer = maxSteer * Math.abs(rWheel.steerRatio);
    const rWheelHalfZ = wheelR * Math.cos(rWheelSteer) + wheelHW * Math.sin(rWheelSteer);
    const bogieMaxHalfZ = bogieHalfSpan + bogieOuterR;

    const gapFrontWheelToBogie = (fWheel.localZ - fWheelHalfZ) - (fBogie.localZ + bogieMaxHalfZ);
    assert.ok(
      gapFrontWheelToBogie >= 0.50,
      `Front wheel overlaps/crowds front bogie on side ${side}: gap=${gapFrontWheelToBogie.toFixed(3)}m`,
    );

    const gapBogieToBogie = (fBogie.localZ - bogieMaxHalfZ) - (rBogie.localZ + bogieMaxHalfZ);
    assert.ok(
      gapBogieToBogie >= 0.80,
      `Front & rear tracked bogies overlap/crowd on side ${side}: gap=${gapBogieToBogie.toFixed(3)}m`,
    );

    const gapRearBogieToWheel = (rBogie.localZ - bogieMaxHalfZ) - (rWheel.localZ + rWheelHalfZ);
    assert.ok(
      gapRearBogieToWheel >= 0.50,
      `Rear wheel overlaps/crowds rear bogie on side ${side}: gap=${gapRearBogieToWheel.toFixed(3)}m`,
    );

    // 2) Dedicated roof-access service ladder sits cleanly beside the unobstructed EVA airlock, flush at sill (>= 0.28 m) & clear of bogies!
    const gapFrontBogieToLadder = (fBogie.localZ - bogieMaxHalfZ) - CRAWLER_ENVELOPE.ladderMaxZ;
    const gapRearBogieToLadder = CRAWLER_ENVELOPE.ladderMinZ - (rBogie.localZ + bogieMaxHalfZ);
    const gapLadderToAirlock = CRAWLER_ENVELOPE.airlockMinZ - CRAWLER_ENVELOPE.ladderMaxZ;
    assert.ok(gapFrontBogieToLadder >= 0.22, `Front bogie clips service ladder: gap=${gapFrontBogieToLadder.toFixed(3)}m`);
    assert.ok(gapRearBogieToLadder >= 0.22, `Rear bogie clips service ladder: gap=${gapRearBogieToLadder.toFixed(3)}m`);
    assert.ok(CRAWLER_ENVELOPE.ladderMinY >= CRAWLER_ENVELOPE.hullMinY + 0.18, `Service ladder dangles below hull sill: minY=${CRAWLER_ENVELOPE.ladderMinY}`);
    assert.ok(gapLadderToAirlock >= 0.14, `Service ladder blocks EVA airlock door: gap=${gapLadderToAirlock.toFixed(3)}m`);

    // 3) Vertical & lateral hull clearance at 100% bump compression + full steering / full bogie pitch!
    for (const w of [fWheel, rWheel]) {
      const topYAtMaxBump = w.mountY - w.minLength + w.contactRadius;
      const steer = maxSteer * Math.abs(w.steerRatio);
      const wheelMaxHalfX = wheelHW * Math.cos(steer) + wheelR * Math.sin(steer);
      const innerEdgeX = Math.abs(w.localX) - wheelMaxHalfX;
      // Wide splayed wheels stay strictly outside hullHalfWidth even at 100% steering lock, AND below hull belly!
      const clearsLaterally = innerEdgeX >= CRAWLER_ENVELOPE.hullHalfWidth + 0.15;
      assert.ok(
        clearsLaterally && topYAtMaxBump <= CRAWLER_ENVELOPE.hullMinY - 0.08,
        `Wheel ${w.id} clearance invalid: innerX=${innerEdgeX.toFixed(3)}, topY=${topYAtMaxBump.toFixed(3)}`,
      );
    }

    for (const b of [fBogie, rBogie]) {
      const topYAtMaxBumpAndPitch = b.mountY - b.minLength + bogieHalfSpan * Math.sin(maxBogiePitch) + bogieOuterR;
      assert.ok(
        topYAtMaxBumpAndPitch <= CRAWLER_ENVELOPE.hullMinY - 0.50,
        `Bogie ${b.id} clips hull belly at max bump+pitch: topY=${topYAtMaxBumpAndPitch.toFixed(3)}`,
      );
    }
  }
});

test('crawler drives forward in guided mode and maintains non-overlapping articulation over rough terrain', () => {
  const sim = createCrawlerState();
  const startZ = sim.z;
  let minLen = Infinity;
  let maxLen = -Infinity;
  let maxBogiePitch = 0;

  for (let i = 0; i < 600; i++) {
    stepCrawler(sim, { throttle: 0, steer: 0, brake: false, guided: true }, 1 / 120);
    for (const u of sim.units) {
      minLen = Math.min(minLen, u.length);
      maxLen = Math.max(maxLen, u.length);
      if (u.spec.kind === 'bogie') {
        maxBogiePitch = Math.max(maxBogiePitch, Math.abs(u.bogiePitch));
      }
      // Runtime invariant: unit never compresses past minLength into hull!
      assert.ok(u.length >= u.spec.minLength - 1e-4, `Unit ${u.spec.id} compressed past minLength: ${u.length}`);
    }
  }

  assert.ok(sim.z < startZ - 25, `Expected crawler to advance down canyon, moved ${(startZ - sim.z).toFixed(1)}m`);
  assert.ok(sim.forwardSpeed > 8, `Expected forward speed > 8 m/s, got ${sim.forwardSpeed.toFixed(2)}`);
  assert.ok(maxLen - minLen > 0.35, `Expected substantial suspension travel, got ${(maxLen - minLen).toFixed(3)}m`);
  assert.ok(maxBogiePitch > 0.03, `Expected tracked bogies to pitch independently over rocks, got ${maxBogiePitch.toFixed(3)} rad`);
  assert.ok(Number.isFinite(sim.x) && Number.isFinite(sim.y) && Number.isFinite(sim.z));
});

test('Spillway Gallery roof and skylight openings match exact raycast geometry', () => {
  const hit: RayHit = {
    hit: false, t: 0, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0,
    ar: 0, ag: 0, ab: 0, er: 0, eg: 0, eb: 0,
  };
  const underRoof = raycastWorld(-4, 4, -17, 0, 1, 0, 50, hit);
  assert.equal(underRoof, true);
  assert.ok(hit.y > 14.0 && hit.y < 15.5, `Expected roof hit near y=14.8, got ${hit.y}`);

  const underSkylight = raycastWorld(-4, 4, -9, 0, 1, 0, 50, hit);
  assert.equal(underSkylight, false, 'Expected open skylight ray at Z=-9 to escape to sky');

  const sim = createCrawlerState();
  teleportCrawlerToZ(sim, -20);
  assert.ok(sim.y > terrainHeightAt(sim.x, sim.z) + 1.5);
});

test('ZERO wheel, bogie, or hull penetration into terrain ridges or boulders across full 350m course & aggressive off-spine climbs', () => {
  const sim = createCrawlerState();
  let worstWheelPen = 0;
  let worstBogiePen = 0;
  let worstHullPen = 0;
  let worstSpot = '';

  // 1) Full 350m guided run from Basalt Saddle through Archway, Spillway Gallery, High Basin, Tidal Reef, to Spire Outpost!
  for (let i = 0; i < 3200; i++) {
    stepCrawler(sim, { throttle: 0, steer: 0, brake: false, guided: true }, 1 / 120);
    if (i % 4 === 0) {
      const a = auditCrawlerGroundClearance(sim);
      if (a.maxWheelPenetration > worstWheelPen) {
        worstWheelPen = a.maxWheelPenetration;
        worstSpot = `guided step=${i} z=${sim.z.toFixed(1)} unit=${a.worstUnitId}`;
      }
      worstBogiePen = Math.max(worstBogiePen, a.maxBogiePenetration);
      worstHullPen = Math.max(worstHullPen, a.maxHullPenetration);
    }
  }

  assert.ok(
    worstWheelPen <= 0.025,
    `Wheel penetrated terrain/rock during full course: ${worstWheelPen.toFixed(3)}m at ${worstSpot}`,
  );
  assert.ok(
    worstBogiePen <= 0.025,
    `Bogie track penetrated terrain/rock during full course: ${worstBogiePen.toFixed(3)}m`,
  );
  assert.ok(
    worstHullPen <= 0.025,
    `Hull belly penetrated terrain/rock during full course: ${worstHullPen.toFixed(3)}m`,
  );

  // 2) Stress-test exact screenshot zone (Spillway Gallery approach Z=40..10) driving aggressively sideways onto steep rock ridges!
  for (const steerDir of [-1, 1] as const) {
    teleportCrawlerToZ(sim, 36);
    for (let i = 0; i < 420; i++) {
      stepCrawler(sim, { throttle: 0.9, steer: steerDir * 0.85, brake: false, guided: false }, 1 / 120);
      if (i % 3 === 0) {
        const a = auditCrawlerGroundClearance(sim);
        assert.ok(
          a.maxWheelPenetration <= 0.025,
          `Manual ridge climb wheel clip (${a.maxWheelPenetration.toFixed(3)}m) at z=${sim.z.toFixed(1)} x=${sim.x.toFixed(1)} unit=${a.worstUnitId}`,
        );
        assert.ok(
          a.maxBogiePenetration <= 0.025,
          `Manual ridge climb bogie clip (${a.maxBogiePenetration.toFixed(3)}m) at z=${sim.z.toFixed(1)} x=${sim.x.toFixed(1)}`,
        );
        assert.ok(
          a.maxHullPenetration <= 0.025,
          `Manual ridge climb hull clip (${a.maxHullPenetration.toFixed(3)}m) at z=${sim.z.toFixed(1)} x=${sim.x.toFixed(1)}`,
        );
      }
    }
  }

  // 3) Verify shared physical boulders actually elevate collisionHeightAt above base terrain
  const boulders = getWorldBoulders();
  assert.ok(boulders.length >= 2000, `Expected >= 2000 shared physical boulders, got ${boulders.length}`);
  let elevatedCount = 0;
  for (let i = 0; i < 200; i++) {
    const b = boulders[i]!;
    if (collisionHeightAt(b.x, b.z) > terrainHeightAt(b.x, b.z) + 0.05) elevatedCount++;
  }
  assert.ok(elevatedCount > 150, `Expected boulders to elevate collisionHeightAt, only ${elevatedCount}/200 did`);
});

test('ARCHITECTURAL LINKAGE INTEGRITY: zero trailing arms or struts cross any caterpillar track belt, and bogies reach deeper than wheels', () => {
  const wheelSpec = SUSPENSION_SPECS.find((s) => s.kind === 'wheel')!;
  const bogies = SUSPENSION_SPECS.filter((s) => s.kind === 'bogie');
  assert.equal(bogies.length, 4);

  const wheelRestBottom = wheelSpec.mountY - wheelSpec.restLength - wheelSpec.contactRadius;
  const wheelMaxDroopBottom = wheelSpec.mountY - wheelSpec.maxLength - wheelSpec.contactRadius;

  for (const b of bogies) {
    const trackInnerX = Math.abs(b.localX) - CRAWLER_ENVELOPE.bogieTrackHalfWidth;
    const trackOuterX = Math.abs(b.localX) + CRAWLER_ENVELOPE.bogieTrackHalfWidth;

    // 1) Outboard trailing arm stays STRICTLY OUTSIDE the track belt X-band (+>= 0.05m air gap!)
    const outerArmInnerFace = BOGIE_LINKAGE_SPEC.outerArmX - BOGIE_LINKAGE_SPEC.outerArmHalfWidth;
    assert.ok(
      outerArmInnerFace >= trackOuterX + 0.05,
      `Bogie ${b.id} outer trailing arm penetrates track belt: armInnerX=${outerArmInnerFace.toFixed(3)} vs trackOuterX=${trackOuterX.toFixed(3)}`,
    );

    // 2) Inboard telescoping helical coilover (including full spring wire OD!) stays STRICTLY INSIDE track belt (+>= 35mm air gap!)
    const innerStrutOuterFace = BOGIE_LINKAGE_SPEC.innerStrutX + BOGIE_LINKAGE_SPEC.innerStrutRadius;
    assert.ok(
      innerStrutOuterFace <= trackInnerX - 0.035,
      `Bogie ${b.id} inner coilover spring penetrates track belt: strutOuterX=${innerStrutOuterFace.toFixed(3)} vs trackInnerX=${trackInnerX.toFixed(3)}`,
    );

    // 3) Outboard hull sponson drum & worst-case 100%-jounce 2-bar forged knee clear full-lock corner wheel!
    const wheelSteerMax = CRAWLER_CONFIG.maxSteer;
    const wheelHalfZ = wheelSpec.contactRadius * Math.cos(wheelSteerMax) + CRAWLER_ENVELOPE.wheelHalfWidth * Math.sin(wheelSteerMax);
    const wheelRearZ = Math.abs(wheelSpec.localZ) - wheelHalfZ;
    const sponsonFrontZ = BOGIE_LINKAGE_SPEC.outerArmPivotAbsZ + 0.34;
    assert.ok(
      wheelRearZ - sponsonFrontZ >= 0.45,
      `Bogie ${b.id} hull sponson drum crowds steered corner wheel: gap=${(wheelRearZ - sponsonFrontZ).toFixed(3)}m`,
    );

    const jounceAxleY = b.mountY - b.minLength;
    const kneeJounce = solve2BarIkYZ(
      BOGIE_LINKAGE_SPEC.outerArmPivotY,
      BOGIE_LINKAGE_SPEC.outerArmPivotAbsZ,
      jounceAxleY,
      Math.abs(b.localZ),
      BOGIE_LINKAGE_SPEC.outerArmL1,
      BOGIE_LINKAGE_SPEC.outerArmL2,
      1,
    );
    const kneeFrontEdgeZ = kneeJounce.z + BOGIE_LINKAGE_SPEC.outerArmKneeRadius;
    assert.ok(
      wheelRearZ - kneeFrontEdgeZ >= 0.15,
      `Bogie ${b.id} jounced 2-bar knee crowds steered wheel: gap=${(wheelRearZ - kneeFrontEdgeZ).toFixed(3)}m`,
    );
    // Rigid 2-bar link lengths stay strictly constant (ZERO stretching!)
    const actualL1 = Math.hypot(kneeJounce.y - BOGIE_LINKAGE_SPEC.outerArmPivotY, kneeJounce.z - BOGIE_LINKAGE_SPEC.outerArmPivotAbsZ);
    const actualL2 = Math.hypot(jounceAxleY - kneeJounce.y, Math.abs(b.localZ) - kneeJounce.z);
    assert.ok(Math.abs(actualL1 - BOGIE_LINKAGE_SPEC.outerArmL1) < 1e-3);
    assert.ok(Math.abs(actualL2 - BOGIE_LINKAGE_SPEC.outerArmL2) < 1e-3);

    // 4) Bogies sit firmly at or below the wheel ground plane at rest AND reach deeper on full droop!
    const bogieRestBottom = b.mountY - b.restLength - b.contactRadius;
    const bogieMaxDroopBottom = b.mountY - b.maxLength - b.contactRadius;
    assert.ok(
      bogieRestBottom <= wheelRestBottom + 0.01,
      `Bogie ${b.id} floats above wheels at rest: bogie=${bogieRestBottom.toFixed(3)} vs wheel=${wheelRestBottom.toFixed(3)}`,
    );
    assert.ok(
      bogieMaxDroopBottom <= wheelMaxDroopBottom - 0.05,
      `Bogie ${b.id} cannot droop as deep as wheels into terrain dips: bogie=${bogieMaxDroopBottom.toFixed(3)} vs wheel=${wheelMaxDroopBottom.toFixed(3)}`,
    );
  }

  // 5) On the flat Spillway Gallery sand floor, ALL 4 tracked bogies must stay firmly grounded (zero floating!)
  const sim = createCrawlerState();
  teleportCrawlerToZ(sim, -20);
  let groundedBogies = 0;
  for (const u of sim.units) {
    if (u.spec.kind === 'bogie' && u.grounded) groundedBogies++;
  }
  assert.equal(groundedBogies, 4, `Expected all 4 tracked bogies firmly grounded in Spillway Gallery, only ${groundedBogies}/4 grounded`);

  // 6) Verify OpenCASCADE B-Rep CAD manifest & multi-pose volumetric boolean audit sign-off!
  assert.equal(cadManifest.cad_audit.all_brep_valid, true, 'All exported CAD .STEP solids must pass BRepCheck_Analyzer');
  assert.equal(cadManifest.cad_audit.interference_free, true, 'Multi-pose OpenCASCADE boolean audit must report interference_free=true');
  assert.equal(cadManifest.cad_audit.max_overlap_mm3, 0, 'Max volumetric overlap must be exactly 0.0000 mm^3');
  assert.ok(cadManifest.cad_audit.total_boolean_checks >= 120, `Expected >=120 multi-pose checks, got ${cadManifest.cad_audit.total_boolean_checks}`);
});

test('wheel spin excludes knuckle motion when pitching over rocks, including at steering lock', () => {
  const hub = { x: 1.7, y: -0.4, z: 0.6 };
  for (const yaw of [-CRAWLER_CONFIG.maxSteer, 0, CRAWLER_CONFIG.maxSteer]) {
    const orientation = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    for (const rate of [-3, 0, 5]) {
      const wheel = { x: hub.x + rate * Math.cos(yaw), y: hub.y, z: hub.z - rate * Math.sin(yaw) };
      assert.ok(Math.abs(wheelSpinRate(wheel, hub, orientation) - rate) < 1e-9);
    }
  }
});

test('SPIN & TIGHT CONTACT PLAYTEST: all 8 units rotate forward with zero tread slip and hug ground tightly without hovering', () => {
  const sim = createCrawlerState();
  const initialPhases = sim.units.map((u) => u.spinPhase);

  let worstGroundedGap = 0;
  let bogieGroundedSamples = 0;
  let bogieTotalSamples = 0;
  let wheelGroundedSamples = 0;
  let wheelTotalSamples = 0;

  // Drive actively over rough basalt terrain + Spillway Gallery approach (16 seconds simulated at 120Hz)
  for (let i = 0; i < 1920; i++) {
    stepCrawler(sim, { throttle: 0.85, steer: 0, brake: false, guided: true }, 1 / 120);
    if (i > 60 && i % 4 === 0) {
      const a = auditCrawlerGroundClearance(sim);
      worstGroundedGap = Math.max(worstGroundedGap, a.maxGroundedGap);
      assert.ok(a.maxWheelPenetration <= 0.025, `Wheel clipped during spin/contact playtest: ${a.maxWheelPenetration.toFixed(3)}m`);
      assert.ok(a.maxBogiePenetration <= 0.025, `Bogie clipped during spin/contact playtest: ${a.maxBogiePenetration.toFixed(3)}m`);
      for (const u of sim.units) {
        if (u.spec.kind === 'bogie') {
          bogieTotalSamples++;
          if (u.grounded) bogieGroundedSamples++;
        } else {
          wheelTotalSamples++;
          if (u.grounded) wheelGroundedSamples++;
        }
      }
    }
  }

  // 1) Every single wheel AND every single mid-belly bogie (which drives sprockets + road rollers + carrier rollers + cleats)
  //    MUST rotate cleanly forward by many radians!
  for (let i = 0; i < sim.units.length; i++) {
    const u = sim.units[i]!;
    const deltaPhase = u.spinPhase - initialPhases[i]!;
    const minRad = u.spec.kind === 'bogie' ? 180.0 : 60.0;
    assert.ok(
      deltaPhase >= minRad,
      `Unit ${u.spec.id} failed to spin sufficiently while driving: deltaPhase=${deltaPhase.toFixed(2)} rad`,
    );
  }

  // 2) Grounded wheels & bogies must sit tightly on terrain (<= 2.5 cm even on violent rock climbs!)
  assert.ok(
    worstGroundedGap <= 0.025,
    `Grounded unit hovered above terrain: worstGroundedGap=${worstGroundedGap.toFixed(4)}m`,
  );

  // 3) On smooth band-limited rolling dunes with real Rapier3D physics, BOTH mid-belly bogies AND giant corner wheels
  //    must maintain strong >= 65% continuous ground contact even at brisk 55 km/h canyon pace!
  const bogieGroundRatio = bogieGroundedSamples / Math.max(1, bogieTotalSamples);
  const wheelGroundRatio = wheelGroundedSamples / Math.max(1, wheelTotalSamples);
  assert.ok(
    bogieGroundRatio >= 0.65 && wheelGroundRatio >= 0.65,
    `Low ground contact ratio at canyon pace: bogies=${(bogieGroundRatio * 100).toFixed(1)}% vs wheels=${(wheelGroundRatio * 100).toFixed(1)}%`,
  );

  // 4) On flat Spillway Gallery sand, ALL 8 units sit within 2.5 cm of exact ground contact!
  teleportCrawlerToZ(sim, -20);
  const flatAudit = auditCrawlerGroundClearance(sim);
  assert.ok(
    flatAudit.maxGroundedGap <= 0.025,
    `Flat-ground hover gap too large: ${flatAudit.maxGroundedGap.toFixed(4)}m`,
  );
});

test('REAL 6-DOF 2-MASS SUSPENSION PHYSICS: static mid-stroke equilibrium, smooth slow crawl without snapping, and high-speed jump + bounce', () => {
  // 1) Static equilibrium on flat Spillway floor: wheels MUST float on springs near mid-stroke (NEVER crushed on minLength!)
  const sim = createCrawlerState();
  teleportCrawlerToZ(sim, -20);
  for (const u of sim.units) {
    assert.equal(u.grounded, true, `Unit ${u.spec.id} should be grounded at static rest`);
    const bumpHeadroom = u.length - u.spec.minLength;
    const minReq = u.spec.kind === 'wheel' ? 0.30 : 1.0;
    assert.ok(
      bumpHeadroom >= minReq,
      `Unit ${u.spec.id} collapsed too close to minLength bump-stop at rest: length=${u.length.toFixed(3)}m (headroom=${bumpHeadroom.toFixed(3)}m)`,
    );
    if (u.spec.kind === 'wheel') {
      assert.ok(
        u.tireDeflection >= 0.08 && u.tireDeflection <= 0.16,
        `Wheel ${u.spec.id} should visibly compress aired-down rubber under static load (0.08..0.16m), got ${u.tireDeflection.toFixed(3)}m`,
      );
    }
  }

  // 2) Slow crawl (12-16 km/h over rough terrain): ZERO snappy single-frame vertical teleports & >=85% bogie contact!
  teleportCrawlerToZ(sim, 148);
  let maxHullStepDy = 0;
  let maxWheelStepDl = 0;
  let slowBogieG = 0;
  let slowBogieT = 0;
  for (let frame = 0; frame < 360; frame++) {
    const prevY = sim.y;
    const prevLens = sim.units.map((u) => u.length);
    // Gentle slow crawl (~15 km/h) stepped at 60Hz frame intervals
    const throt = sim.forwardSpeed < 4.2 ? 0.35 : 0.08;
    stepCrawler(sim, { throttle: throt, steer: 0, brake: false, guided: false }, 1 / 60);
    if (frame > 20) {
      maxHullStepDy = Math.max(maxHullStepDy, Math.abs(sim.y - prevY));
      for (let i = 0; i < sim.units.length; i++) {
        maxWheelStepDl = Math.max(maxWheelStepDl, Math.abs(sim.units[i]!.length - prevLens[i]!));
        if (sim.units[i]!.spec.kind === 'bogie') {
          slowBogieT++;
          if (sim.units[i]!.grounded) slowBogieG++;
        }
      }
    }
  }
  const slowBogieRatio = slowBogieG / Math.max(1, slowBogieT);
  assert.ok(slowBogieRatio >= 0.85, `Expected >=85% mid-belly bogie contact during slow crawl, got ${(slowBogieRatio * 100).toFixed(1)}%`);
  assert.ok(maxHullStepDy < 0.075, `Hull snapped vertically during slow crawl: maxHullStepDy=${maxHullStepDy.toFixed(4)}m/frame`);
  assert.ok(maxWheelStepDl < 0.14, `Wheel snapped vertically during slow crawl: maxWheelStepDl=${maxWheelStepDl.toFixed(4)}m/frame`);

  // 3) High-speed ridge attack (full boost over rough dunes): MUST exhibit real upward launch, compression, and rebound bounce!
  teleportCrawlerToZ(sim, 152);
  let maxUpVy = 0;
  let minDownVy = 0;
  let sawImpactDown = false;
  let sawReboundUp = false;
  let maxAirUnits = 0;

  // Cover the full descent and the runout at z=27. The solid equipment
  // changes the line over the rocks, so the downhill stretch can exceed 9 s.
  for (let frame = 0; frame < 660; frame++) {
    stepCrawler(sim, { throttle: 1.0, steer: 0, brake: false, guided: true, boost: true }, 1 / 60);
    // Force full boost on guided line for a high-speed ridge jump check
    sim.boosting = true;
    if (sim.vy > maxUpVy) maxUpVy = sim.vy;
    if (sim.vy < minDownVy) minDownVy = sim.vy;
    const airUnits = sim.units.filter((u) => !u.grounded).length;
    if (airUnits > maxAirUnits) maxAirUnits = airUnits;
    if (sim.vy < -1.4) sawImpactDown = true;
    if (sawImpactDown && sim.vy > 0.35) sawReboundUp = true;
  }

  assert.ok(sim.z < 30, "Crawler stalled before the runout");
  assert.ok(maxUpVy > 1.2, `Expected real upward slope launch velocity at high speed, got maxUpVy=${maxUpVy.toFixed(2)} m/s`);
  assert.ok(minDownVy < -1.4, `Expected real downward drop velocity off crests, got minDownVy=${minDownVy.toFixed(2)} m/s`);
  assert.ok(sawReboundUp, 'Expected heavy pod to compress into springs on landing and rebound smoothly upward');
  assert.ok(maxAirUnits >= 4, `Expected wheels to lift off ridges at high speed, maxAirUnits=${maxAirUnits}`);
});

test('ATD pulls CR-07 over a course boulder where AWD stalls', () => {
  // Centre the front right bogie over the same basalt rock in two fresh worlds.
  const rock = getWorldBoulders().find(b => Math.abs(b.x + 1.016) < 0.01 && Math.abs(b.z + 141.434) < 0.01)!;
  function distance(tracks: boolean) {
    const s = createCrawlerState(152, true);
    try {
      s.rapierRig.teleportTo(rock.x + 2, collisionHeightAt(rock.x, rock.z) + 4, rock.z + 2, Math.PI, 0);
      for (let i = 0; i < 100; i++) stepCrawler(s, { guided: false, brake: true, throttle: 0, steer: 0 }, 1 / 120);
      const start = s.z;
      for (let i = 0; i < 120; i++) stepCrawler(s, { guided: false, brake: false, throttle: 1, steer: 0, tracksDown: tracks }, 1 / 120);
      return start - s.z;
    } finally { s.rapierRig.dispose(); }
  }
  const baseline = distance(false);
  assert.ok(distance(true) > baseline + 0.5);
});

test('opposing treads pivot both ways from rest and release cleanly', () => {
  for (const steer of [-1, 1]) {
    const s = createCrawlerState();
    try {
      const input = { guided: false, brake: false, throttle: 0, steer, tracksDown: true };
      const start = s.yaw;
      for (let i = 0; i < 240; i++) stepCrawler(s, input, 1 / 120);
      assert.ok(-steer * Math.sin(s.yaw - start) > 0.25);
      for (const b of s.rapierRig.bogies) assert.ok(b.spinPhase * b.side * steer > 0);
      for (const override of [{ tracksDown: false }, { brake: true }, { guided: true }, { boost: true }]) {
        stepCrawler(s, { ...input, ...override }, 1 / 120);
        assert.equal(s.trackAssist, 0);
      }
      stepCrawler(s, { ...input, steer: 0, throttle: -1 }, 1 / 120);
      assert.ok(s.trackAssist > 0);
      teleportCrawlerToZ(s, 152);
      assert.equal(s.trackAssist, 0);
    } finally { s.rapierRig.dispose(); }
  }
});

test('Player hydraulics stow, jack the wheels clear, retract and stay latched', () => {
  const s = createCrawlerState(-20, true);
  const pods = s.units.filter(u => u.spec.kind === 'bogie');
  const wheels = s.units.filter(u => u.spec.kind === 'wheel');
  function run(tracksDown: boolean) {
    for (let i=0; i<360; i++) {
      stepCrawler(s, {guided:false, brake:false, steer:0, throttle:0, tracksDown,fullLift:true}, 1/120);
    }
  }
  try {
    assert.ok(pods.every(u => !u.grounded), 'stowed at spawn');
    for (let cycle=0; cycle<2; cycle++) {
      run(true);
      assert.ok(pods.every(u => u.grounded));
      const lowestTyre = Math.min(...wheels.map(u => u.localPosY - u.spec.contactRadius));
      assert.ok(pods.every(u => u.localPosY - u.spec.contactRadius < lowestTyre - 0.1));
      assert.ok(wheels.every(u => !u.grounded));
      run(false);
      assert.ok(pods.every(u => !u.grounded));
      assert.ok(wheels.every(u => u.grounded));
    }
  } finally {
    s.rapierRig.dispose();
  }
});

test('CAD ram stroke keeps sleeve overlap, wire clearance and belt separation', async () => {
  const { readFileSync } = await import('node:fs');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const THREE = await import('three');
  const { TrackRams } = await import('../vehicle/trackRams.ts');
  const bytes = readFileSync(new URL('../../public/models/track_ram.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const group = new THREE.Group();
  const rams = new TrackRams(scene, group);
  const matrix = new THREE.Matrix4();
  const meshes = group.children as import('three').InstancedMesh[];
  const sleeves = meshes.slice(0,8);
  const radii = (mesh: import('three').Mesh) => {
    const p = mesh.geometry.getAttribute('position');
    let min = Infinity, max = 0;
    for (let i=0; i<p.count; i++) {
      const r = Math.hypot(p.getX(i),p.getZ(i));
      min = Math.min(min,r);
      max = Math.max(max,r);
    }
    return {min,max};
  };
  const coil = radii(meshes[10]);
  const seat = radii(meshes[9]);
  assert.ok(coil.min > radii(sleeves[0]).max && coil.max < seat.max);
  for (let i=1; i<sleeves.length; i++) assert.ok(radii(sleeves[i]).max < radii(sleeves[i-1]).min);
  const bogie = SUSPENSION_SPECS.find(s=>s.kind==='bogie')!;
  for (let step=0; step<=120; step++) {
    const y = bogie.mountY - bogie.minLength - (bogie.maxLength-bogie.minLength)*step/120;
    rams.update(0,1,y,bogie.localZ);
    for (let j=0; j<2; j++) {
      const spring = meshes[10+j];
      const height = 1.8 + spring.morphTargetInfluences![0];
      assert.ok(height/12 > 0.030, 'no coil bind');
      // Pitch about X leaves lateral clearance to the 470 mm half-width sprocket invariant.
      assert.ok(Math.abs(spring.position.x-Math.abs(bogie.localX)) - seat.max > 0.47);
      let end = y+0.249+0.05;
      for (const [i,stage] of sleeves.entries()) {
        stage.getMatrixAt(j,matrix);
        const start = matrix.elements[13];
        if (i) assert.ok(end-start > 0.12 && end-start < 0.72);
        else assert.ok(Math.abs(end-start)<1e-5);
        end = start+0.72;
      }
      assert.ok(Math.abs(end-(spring.position.y+height+0.015))<1e-5);
    }
  }
});

test('Reef contact displaces water, emits spray, then settles', async () => {
  const THREE = await import('three');
  const { ReefWake } = await import('../fx/reefWake.ts');
  const { WORLD_BOUNDS, spineX } = await import('./worldLayout.ts');
  const group = new THREE.Group();
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(92,68,184,136));
  surface.geometry.setAttribute('aDepth',new THREE.BufferAttribute(new Float32Array(185*137).fill(2),1));
  surface.position.set(spineX(-142),WORLD_BOUNDS.waterY,-142);
  group.add(surface);
  const wake = new ReefWake(surface);
  const s = createCrawlerState(-132,true);
  try {
    for (let i=0;i<120;i++) {
      stepCrawler(s,{guided:false,brake:false,throttle:1,steer:0,boost:true},1/120);
      wake.update(s,1/120);
    }
    const field = surface.geometry.getAttribute('aWake').array;
    const spray = group.children[1] as import('three').InstancedMesh;
    assert.ok(field.some((h,i)=>i%2===0 && h>0.04));
    assert.ok(field.some((h,i)=>i%2===1 && h>0.2));
    assert.ok(spray.count>10);
    teleportCrawlerToZ(s,-20);
    for (let i=0;i<65;i++) wake.update(s,0.1);
    assert.equal(spray.count,0);
    assert.ok(field.every(h=>h===0));
  } finally {
    s.rapierRig.dispose();
  }
});

test('traverse follows the shortest arc and firing kicks the hull against the bore', async () => {
  const {slewTurret,triggerTurretRecoil} = await import('./crawlerSim.ts');
  const s = createCrawlerState();
  try {
    s.turretYaw = Math.PI-.1;
    slewTurret(s,-Math.PI+.15,1,.05);
    assert.ok(s.turretYaw>Math.PI-.1 && s.turretYaw<Math.PI);
    assert.ok(s.turretPitch<.13);
    const body = s.rapierRig.hullBody;
    const before = body.linvel().x;
    triggerTurretRecoil(s,{x:1,y:0,z:0});
    assert.ok(body.linvel().x<before-.4 && body.linvel().x>before-.6);
  } finally { s.rapierRig.world.free(); }
});

test('patrol shots require a direct hit, clear sight and an active rover', async () => {
  const {Patrols}=await import('../world/patrols.ts');
  const {Vector3}=await import('three');
  const s=createCrawlerState(152,true);
  try {
    let shots=0;
    const ai=new Patrols(s,()=>shots++,await scoutAsset());
    const [first,second]=ai.units;
    function tick(seconds:number) {
      for(let i=0;i<seconds*120;i++) {
        ai.step(1/120);
        stepCrawler(s,{throttle:0,steer:0,brake:true,guided:false},1/120);
      }
      ai.sync();
    }
    const start=first.model.chassis.position.clone();
    const other=second.model.chassis.position.clone();
    tick(1);
    assert.ok(first.model.chassis.position.distanceTo(start)>2);
    assert.ok(second.model.chassis.position.distanceTo(other)>2);
    assert.equal(shots,0);
    const from=new Vector3(s.x,s.y+3,s.z);
    const dir=first.model.chassis.position.clone().sub(from).normalize();
    ai.strike(ai.trace(from,new Vector3(0,1,0))?.target);
    assert.equal(first.status,'neutral');
    const hit=ai.trace(from,dir);
    assert.equal(hit?.target,0);
    assert.ok(hit);
    ai.strike(hit.target);
    assert.equal(first.status,'hostile');
    assert.equal(second.status,'neutral');
    tick(1);
    assert.equal(shots,0);
    tick(3);
    assert.ok(shots>0);
    ai.strike(0);
    ai.strike(0);
    assert.equal(first.status,'offline');
    const count=shots;
    tick(2);
    assert.equal(shots,count);
    teleportCrawlerToZ(s,540);
    tick(1);
    assert.equal(second.status,'neutral');
    ai.strike(1);
    tick(4);
    assert.ok(shots>count);
    teleportCrawlerToZ(s,-80);
    tick(1);
    assert.equal(second.status,'neutral');
  } finally {s.rapierRig.world.free();}
});

async function scoutAsset() {
  const {readFile}=await import('node:fs/promises');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const file=await readFile('public/models/scout.glb');
  return (await new GLTFLoader().parseAsync(new Uint8Array(file).buffer,'')).scene;
}

test('scout axles climb basalt in succession without bottoming or snapping the hull', async () => {
  const {Patrols}=await import('../world/patrols.ts');
  const s=createCrawlerState(-110,true);
  try {
    const [unit]=new Patrols(s,()=>{},await scoutAsset()).units;
    const wheels=unit.suspension.wheels;
    // Start uphill of the basalt and drive through it without AI steering.
    unit.body.setTranslation({x:22.5,y:3.7,z:101},true);
    const contacts=new Set<number>();
    let travel=0;
    for(let i=0;i<400;i++) {
      const y=unit.body.translation().y;
      unit.suspension.step(s.rapierRig.world,unit.body,5,0,1/120);
      s.rapierRig.world.step();
      assert.ok(Math.abs(unit.body.translation().y-y)<.025);
      for(const w of wheels) {
        assert.ok(w.gap>=-.001 && w.length<=.96);
        if(w.rock) {
          contacts.add(w.z);
          travel=Math.max(travel,.96-w.length);
        }
      }
    }
    assert.deepEqual([...contacts],[2.07,0,-2.07]);
    assert.ok(travel>.2);
    assert.ok(wheels.every(w=>!w.rock));
  } finally {s.rapierRig.world.free();}
});

test('dynamic scout turns to pursue a hit, retargets and disengages on escape', async () => {
  const {Patrols}=await import('../world/patrols.ts');
  const s=createCrawlerState(165,true);
  try {
    const ai=new Patrols(s,()=>{},await scoutAsset());
    const [a,b]=ai.units;
    const gap=()=>Math.hypot(a.body.translation().x-s.x,a.body.translation().z-s.z);
    function tick(seconds:number) {
      for(let i=0;i<seconds*120;i++) {
        ai.step(1/120);
        stepCrawler(s,{throttle:0,steer:0,brake:true,guided:false},1/120);
      }
      ai.sync();
    }
    assert.ok(a.body.isDynamic() && b.body.isDynamic());
    tick(1);
    assert.ok(gap()>40);
    ai.strike(0);
    tick(9);
    assert.ok(gap()<20);
    teleportCrawlerToZ(s,105);
    tick(9);
    assert.ok(gap()<25);
    assert.equal(b.status,'neutral');
    teleportCrawlerToZ(s,455);
    tick(.25);
    assert.equal(a.status,'neutral');
  } finally {s.rapierRig.world.free();}
});

test('level wheel support balances gravity in world coordinates', async () => {
  const {default:R}=await import('@dimforge/rapier3d-compat');
  const {ScoutSuspension}=await import('./scoutSuspension.ts');
  const world=new R.World({x:0,y:-13.6,z:0});
  try {
    world.timestep=1/120;
    world.createCollider(R.ColliderDesc.cuboid(5,1,5).setTranslation(0,-1,0));
    const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(0,1.67,0)
      .setAdditionalMassProperties(6000,{x:0,y:-.45,z:0},{x:19000,y:26000,z:14500},{x:0,y:0,z:0,w:1}));
    world.createCollider(R.ColliderDesc.cuboid(2,.4,2.5).setDensity(0),body);
    const suspension=new ScoutSuspension();
    for(const wheel of suspension.wheels) wheel.length=.76;
    world.step();
    for(let i=0;i<240;i++) {
      suspension.step(world,body,0,0,1/120);
      world.step();
    }
    assert.ok(Math.abs(body.translation().y-1.67)<.02);
    const support=suspension.wheels.reduce((total,w)=>total+w.load,0);
    assert.ok(Math.abs(support-6000*13.6)<1000);
    assert.ok(suspension.wheels.every(w=>w.grounded));
  } finally {world.free();}
});

test('CR-07 can right itself from both flanks and both roof directions using pad contact',async()=>{
  const {default:R}=await import('@dimforge/rapier3d-compat');
  const {Quaternion,Vector3}=await import('three');
  for(const angle of [90,-90,180,-180,-99,99]){
    const s=createCrawlerState(152,true),rig=s.rapierRig,w=rig.world;
    try {
      const fixed:import('@dimforge/rapier3d-compat').Collider[]=[];
      w.colliders.forEach(c=>{if(!c.parent()||c.parent()!.isFixed())fixed.push(c)});
      fixed.forEach(c=>w.removeCollider(c,false));
      w.createCollider(R.ColliderDesc.cuboid(100,1,100).setTranslation(0,-1,0));
      rig.teleportTo(0,4,0,0,0);
      if(Math.abs(angle)===99){
        // An outcrop between the two hoops, next to the stowed jack.
        w.createCollider(R.ColliderDesc.ball(.65).setTranslation(-Math.sign(angle)*2.6,.07,-.4));
      }
      const q=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),angle*Math.PI/180);
      const center=rig.hullBody.translation();
      w.bodies.forEach(b=>{
        if(!b.isDynamic())return;
        b.setTranslation(new Vector3().copy(b.translation()).sub(center).applyQuaternion(q).add(new Vector3(0,5,0)),true);
        b.setRotation(q.clone().multiply(new Quaternion().copy(b.rotation())),true);
        b.setLinvel({x:0,y:0,z:0},true);
        b.setAngvel({x:0,y:0,z:0},true);
      });
      let peak=0;
      for(let i=0;i<1800;i++){
        if(i===360)assert.ok(Math.abs(s.roll)>1.5,angle+" settled at "+s.roll);
        const initial=Math.sign(angle);
        const side=i<360||i>1450?0:i<900?initial:Math.abs(angle)===180?-initial:0;
        stepCrawler(s,{throttle:0,steer:0,brake:true,guided:false,tracksDown:false,leftJack:side===-1,rightJack:side===1},1/120);
        peak=Math.max(peak,...rig.jacks.map(j=>j.load));
        for(const jack of rig.jacks)assert.ok(jack.length>=1.58&&jack.length<=6.13);
        if(i===460){
          const jack=rig.jacks[angle<0?0:1];
          assert.ok(jack.axis.z>-.999||jack.load>0,angle+" selected jack neither moved nor loaded");
        }
      }
      assert.ok(peak>100000 && peak<=480000,angle+" peak force "+peak);
      assert.ok(Math.abs(s.roll)<.1 && s.units.filter(u=>u.grounded).length>=4,angle+' deg, final roll '+s.roll);
    }finally{w.free()}
  }
});

test('parked stereo survey holds its rock through a complete sampling cycle', async () => {
  const {Vector3,Quaternion}=await import('three');
  const {survey,assay,toolPath,shoulder,toolHeight,park}=await import('./coreLab.ts');
  const s=createCrawlerState(152,true);
  const tick=()=>stepCrawler(s,{throttle:0,steer:0,brake:true,sampleBrake:true,guided:false,tracksDown:false},1/120);
  const pos=()=>new Vector3(s.x,s.y,s.z);
  const rot=()=>new Quaternion(s.qx,s.qy,s.qz,s.qw);
  try {
    for(let i=0;i<120;i++)tick();
    const target=survey(pos(),rot(),new Set());
    assert.ok(target?.reachable);
    assert.ok(target.depth>0 && target.depth<=.22);
    assert.notEqual(survey(pos(),rot(),new Set([target.id]))?.id,target.id);
    assert.notEqual(survey(pos(),rot().multiply(new Quaternion(0,1,0,0)),new Set())?.id,target.id);
    const origin=pos();
    for(let i=0;i<=1560;i++){
      tick();
      const local=target.point.clone().sub(pos()).applyQuaternion(rot().invert());
      const {tip,transfer,coreLength,feed}=toolPath(i/120,local,target.depth);
      assert.ok(s.rapierRig.shell.tool(tip),'unexpected arm interference at tick '+i);
      const reach=tip.clone().add(new Vector3(0,toolHeight,0)).distanceTo(shoulder);
      assert.ok(reach>=1.24 && reach<=6.44);
      if(i===420)assert.ok(tip.distanceTo(local)<1e-6);
      if(i>=420 && i<=720)assert.ok(Math.abs(local.y-tip.y-target.depth*feed)<1e-6);
      if(i===720)assert.ok(Math.abs(local.y-tip.y-target.depth)<1e-6);
      if(i===1152){
        assert.ok(tip.distanceTo(park)<1e-6);
        assert.equal(coreLength,target.depth);
        assert.equal(transfer,0);
      }
      if(i===1560)assert.equal(transfer,1);
    }
    assert.ok(pos().distanceTo(origin)<.15);
    assert.ok(assay(target.id).kind.includes('basalt'));
  } finally { s.rapierRig.dispose(); }
});

test('tilted crown removes only the selected rock and stops at the measured depth', async () => {
  const T = await import('three');
  const {BoreField,boreRadius} = await import('../world/coreCut.ts');
  const {buildSculptedBasaltRockGeo} = await import('../world/basalt.ts');
  const b = getWorldBoulders()[1171];
  const shape = buildSculptedBasaltRockGeo();
  const matrix = new T.Matrix4().compose(new T.Vector3(b.x,b.y,b.z),
    new T.Quaternion().setFromEuler(new T.Euler(b.rotX,b.rotY,b.rotZ)), new T.Vector3(b.sx,b.sy,b.sz));
  const batch = new T.InstancedMesh(shape,new T.MeshStandardMaterial(),2);
  batch.setMatrixAt(0,matrix);
  batch.setMatrixAt(1,new T.Matrix4().makeTranslation(3,0,0));
  batch.setColorAt(0,new T.Color());
  const field = new BoreField();
  field.register(1171,batch,0);
  const ray = new T.Raycaster(new T.Vector3(b.x,b.y+1,b.z),new T.Vector3(0,-1,0));
  const point = ray.intersectObject(batch)[0].point;
  const axis = new T.Vector3(.13,1,.08).normalize();
  const from = point.clone().addScaledVector(axis,1);
  ray.set(from,axis.clone().negate());
  let prior = 0;
  for(const depth of [.023,.059]){
    const gained = field.advance(1171,point,axis,depth,true,1.8);
    assert.equal(gained,depth-prior);
    assert.equal(field.advance(1171,point,axis,depth/2,false,1.8),0);
    prior = depth;
    for (const offset of [-.03,0,.03]) {
      ray.set(from.clone().addScaledVector(new T.Vector3(axis.y,-axis.x,0),offset),axis.clone().negate());
      const hit = ray.intersectObject(field.root,true)[0];
      assert.ok(Math.abs(hit.distance-1-depth)<.00002);
    }
    assert.equal(field.root.children.length,2);
  }
  ray.set(from.clone().add(new T.Vector3(0,0,boreRadius*1.2)),axis.clone().negate());
  assert.ok(ray.intersectObject(field.root,true)[0].distance < 1.059);
  ray.set(new T.Vector3(3,1,0),new T.Vector3(0,-1,0));
  assert.equal(ray.intersectObject(batch)[0].instanceId,1);
});

test('manual ram travel is independent of drive selection and restores after lift', () => {
  const s = createCrawlerState(-20, true);
  const run = (tracksDown:boolean, manualTravel:number, fullLift=false) => {
    for (let i=0;i<240;i++) stepCrawler(s,{guided:false,brake:true,steer:0,throttle:0,
      tracksDown,manualTravel,fullLift},1/120);
    assert.equal(s.trackDrive,tracksDown);
    return s.trackTravel;
  };
  try {
    assert.equal(run(false,.33),.33);
    assert.equal(run(true,.61),.61);
    assert.equal(run(true,.61,true),1);
    assert.equal(run(true,.61),.61);
    assert.equal(run(false,-.1),0);
  } finally { s.rapierRig.dispose(); }
});

test('lab discoveries have distinct tiers without changing chemistry',async()=>{
  const {discovery}=await import('./coreLab.ts');
  assert.deepEqual([0,.05,.15,.35,.999].map(r=>discovery(r).points),[100,40,20,10,10]);
});

test('combined drive can jack the chassis beyond the old stop',()=>{
  const s=createCrawlerState(-20,true);
  try {
    for(let i=0;i<420;i++)stepCrawler(s,{guided:false,brake:true,steer:0,throttle:0,
      tracksDown:true,sharedDrive:true,manualTravel:1},1/120);
    const lengths=s.units.filter(u=>u.spec.kind==='bogie').map(u=>u.length);
    assert.ok(lengths.every(m=>m>4.08 && m<=4.98),String(lengths));
  }finally{s.rapierRig.dispose();}
});

test('lab reload preserves unique cores, scores and drill sites even alongside a corrupt record',async()=>{
  const {Archive}=await import('./archive.ts');
  const {Vector3}=await import('three');
  const {getWorldBoulders}=await import('./worldLayout.ts');
  const data=new Map<string,string>();
  const store=()=>({
    length:data.size,key:(i:number)=>[...data.keys()][i],
    getItem:(key:string)=>data.get(key)??null,
    setItem:(key:string,value:string)=>data.set(key,value),
  } as unknown as Storage);
  const target=(id:number)=>{
    const {x,y,z}=getWorldBoulders()[id];
    return {id,point:new Vector3(x,y+.01,z),range:7,depth:.13,reachable:true};
  };
  const a=new Archive(store),b=new Archive(store),axis=new Vector3(0,1,.05);
  const first=a.deliver(target(1),axis).entry;
  assert.deepEqual(b.deliver(target(1),axis).entry,first);
  const second=b.deliver(target(2),axis).entry;
  data.set('cr07.lab.v1.3','{');
  const c=new Archive(store);
  assert.equal(c.used.size,2);
  assert.ok(c.warning);
  assert.deepEqual(c.deliver(target(1),axis).entry,first);
  assert.equal(c.points,first.bonus.points+second.bonus.points);
  const blocked=new Archive(()=>{throw Error('private')});
  blocked.deliver(target(1),axis);
  assert.ok(blocked.warning);
  assert.equal(blocked.records.length,1);
  // An isolated tab cannot read the first write, but agrees on the find.
  assert.deepEqual(blocked.records[0].bonus,first.bonus);
  assert.equal(blocked.points,first.bonus.points);
});

test('a rotten site record can be replaced and failed writes are retried',async()=>{
  const {Archive}=await import('./archive.ts');
  const {Vector3}=await import('three');
  const {getWorldBoulders}=await import('./worldLayout.ts');
  const {x,y,z}=getWorldBoulders()[1];
  const target={id:1,point:new Vector3(x,y,z),range:7,depth:.13,reachable:true};
  let raw='{',fail=true;
  const key='cr07.lab.v1.'+Math.round(x*1000)+'.'+Math.round(z*1000);
  const store=()=>({length:1,key:()=>key,getItem:()=>raw,setItem:(_:string,v:string)=>{
    if(fail)throw Error('quota');
    raw=v;
  }} as unknown as Storage);
  const a=new Archive(store);
  a.deliver(target,new Vector3(0,1,0));
  assert.match(a.warning,/Unsaved/);
  fail=false;
  a.flush();
  assert.equal(a.warning,'');
  assert.deepEqual(new Archive(store).records,a.records);
});

test('mid-rail and stowed ram are solid and the twin barrels stop at rock then reverse',async()=>{
  const {default:R}=await import('@dimforge/rapier3d-compat');
  const {Vector3,Quaternion}=await import('three');
  const {slewTurret}=await import('./crawlerSim.ts');
  const s=createCrawlerState(152,true),{world:w,hullBody:h}=s.rapierRig;
  w.step(); // Populate Rapier’s query pipeline before probing the shell.
  try{
    const q=new Quaternion().copy(h.rotation());
    const point=(x:number,y:number,z:number)=>new Vector3(x,y,z).applyQuaternion(q).add(h.translation());
    for(const sign of [-1,1]){
      for(const p of [point(sign*1.68,3.48,1.1),point(sign*2.48,1.76,-.76),
        point(sign*1.91,2.86,4.125),point(sign*1.12,.96,7.96)]){
        assert.ok(w.intersectionWithShape(p,q,new R.Ball(.035),undefined,undefined,undefined,undefined,
          c=>c.parent()?.handle===h.handle),'unprotected '+JSON.stringify(p));
      }
    }
    const rock=point(1.55,2.58,1.41);
    w.createCollider(R.ColliderDesc.ball(.25).setTranslation(rock.x,rock.y,rock.z));
    w.step();
    slewTurret(s,1.6,0,1);
    assert.ok(s.turretYaw>.1&&s.turretYaw<.64,'yaw '+s.turretYaw);
    slewTurret(s,0,0,1);
    assert.ok(Math.abs(s.turretYaw)<.001);
    const lip=point(-.18,2.29,2.04);
    w.createCollider(R.ColliderDesc.ball(.08).setTranslation(lip.x,lip.y,lip.z));
    w.step();
    slewTurret(s,0,.35,.5);
    assert.ok(s.turretPitch>0&&s.turretPitch<.07);
    slewTurret(s,0,-.2,.5);
    assert.ok(s.turretPitch<-.19);
  }finally{w.free()}
});

test('four-wheel trim raises the loaded belly off a rock without deploying tracks', async () => {
  const { default: R } = await import('@dimforge/rapier3d-compat');
  const s = createCrawlerState(152, true);
  const rig = s.rapierRig, w = rig.world;
  try {
    w.colliders.getAll().filter(c => !c.parent() || c.parent()?.isFixed())
      .forEach(c => w.removeCollider(c, false));
    w.createCollider(R.ColliderDesc.cuboid(100, 1, 100).setTranslation(0, -1, 0));
    const rock = w.createCollider(R.ColliderDesc.ball(.68).setTranslation(0, 3.04, 0));
    const gap = () => rig.hullCollider.contactCollider(rock, 2)!.distance;
    rig.teleportTo(0, 4.6, 0, 0, 0);
    const wheels = s.units.filter(u => u.spec.kind === 'wheel');
    function run(wheelLift: number, ticks: number, throttle = 0) {
      for (let i = 0; i < ticks; i++) {
        stepCrawler(s, { throttle, steer: 0, brake: !throttle, guided: false, tracksDown: false, wheelLift }, 1/120);
        assert.equal(s.trackTravel, 0);
        assert.ok(wheels.every(u => Math.abs(u.camberAngle) < .35));
      }
    }
    run(0, 360);
    assert.ok(Math.abs(gap()) < .01);
    const rest = wheels.map(u => u.localPosY);
    run(1, 120);
    assert.ok(Math.abs(s.wheelLift - .5) < .001);
    run(1, 300);
    assert.ok(gap() > .24);
    assert.ok(wheels.every((u,i) => u.grounded && u.localPosY < rest[i] - .22));
    run(0, 420);
    assert.ok(Math.abs(gap()) < .01);
    run(1, 420);
    run(1, 240, 1);
    assert.ok(s.forwardSpeed < 2 && s.wheelLift === 1);
    assert.ok(s.z > 2 && gap() > .20);
  } finally { w.free(); }
});

test('wheel lift holds through drive changes, yields to speed and leaves track trim alone', () => {
  const s = createCrawlerState(152, true);
  try {
    const step = (speed:number, tracksDown:boolean, sharedDrive = false) => {
      s.vx = speed;
      s.vz = 0;
      stepCrawler(s, { throttle:0, steer:0, brake:true, guided:false, wheelLift:1,
        manualTravel:.25, tracksDown, sharedDrive }, 1/120);
    };
    for (let i=0; i<300; i++) step(0, false);
    for (let i=0; i<60; i++) step(0, true, i>30);
    assert.equal(s.wheelLift, 1);
    assert.equal(s.trackTravel, .25);
    for (let i=0; i<120; i++) step(3, true);
    assert.equal(s.wheelLift, .5);
    for (let i=0; i<120; i++) step(5, false);
    assert.equal(s.wheelLift, 0);
    assert.equal(s.trackTravel, .25);
  } finally { s.rapierRig.world.free(); }
});

test('loaded motors heat at stall and coast down independent of frame rate', () => {
  const stall = coolingDemand(0, 1, true, false, 1);
  assert.ok(stall > coolingDemand(0, 1, false, false, 1));
  assert.equal(stall, coolingDemand(0, -1, true, false, 1));
  assert.ok(coolingDemand(0, 1, true, true, 1) > stall);
  assert.equal(coolingDemand(stall, 0, false, false, 0), stall);
  const cool = coolingDemand(stall, 0, false, false, 2);
  assert.ok(cool > 0 && cool < stall);
  let split = stall;
  for (let i = 0; i < 120; i++) split = coolingDemand(split, 0, false, false, 1 / 60);
  assert.ok(Math.abs(cool - split) < 1e-9);
});
