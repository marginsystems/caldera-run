import { tireVertex } from './tireContact.ts';
import * as THREE from 'three';
import { REMIX } from '../remix.config.ts';
import { toolHeight } from '../sim/coreLab.ts';
import { WORLD_BOUNDS, spineX } from '../sim/worldLayout.ts';
import { coating, coatStrength, steelRelief } from './steel.ts';
import { sidewallStamp } from './sidewall.ts';

type Finish = 'paint' | 'tire' | 'metal' | 'cleat' | 'glass' | 'scoutWheel' | 'textile';
const accent = { value: new THREE.Color(REMIX.colors.hullAccent) };
const patched = new WeakSet<THREE.MeshStandardMaterial>();
const reef = { value: new THREE.Vector3(spineX(-142), WORLD_BOUNDS.waterY, -142) };

// Masks are in metres on the original CAD parts. Painting those surfaces
// directly keeps the markings attached through suspension travel and avoids
// coplanar decal meshes in both the camera and the planar reflection.
const marks: Record<string, string> = {
  Crown: `
    // Depth bands at 50 mm intervals measured from the cutter teeth.
    // Only mark the 77 mm outer tube, leaving the chuck and bore bare.
    float depthMark = p.y + ${toolHeight.toFixed(4)};
    float tube = step(.024,depthMark)*step(depthMark,.255)
               * (1.-smoothstep(.001,.003,abs(length(p.xz)-.077)))
               * (1.-smoothstep(.004,.017,fwidth(depthMark)));
    float interval = mod(depthMark+.025,.05)-.025;
    float major = 1.-step(.025,abs(mod(depthMark+.05,.10)-.05));
    float aa = max(.0005,.5*fwidth(depthMark));
    float line = 1.-smoothstep(.003-aa,.003+aa,abs(interval));
    float edge = 1.-smoothstep(.006-aa,.006+aa,abs(interval));
    finishColor = mix(finishColor,vec3(.016,.022,.027),tube*edge);
    paint = tube * line * major;
    finishColor = mix(finishColor,uAccent,paint);
  `,
  HullArmorMid: `
    // Continue the angled appliqués up the shoulder over each fan bay.
    float shoulder = abs(p.z) + .48*(p.y-.99);
    float panel = step(3.27,abs(p.z))*step(abs(p.z),5.23);
    float sash = band(shoulder-4.65,.25);
    float pin = band(shoulder-4.26,.052);
    float keyline = band(shoulder-4.955,.033);
    finishColor = mix(finishColor,uAccent,panel*max(sash,pin));
    finishColor = mix(finishColor,ivory,panel*keyline);
    paint = panel*max(max(sash,pin),keyline);
  `,
  HullArmorSlate: `
    // Safety orange on the two sides of the hot radiator and nose fairing.
    float rail = band(abs(p.x)-1.064,.16)*step(5.41,abs(p.z))*step(1.37,p.y);
    finishColor = mix(finishColor,uAccent,rail);
    paint = rail;
  `,
  HullGunmetal: `
    // A split reflective chevron along the stern step, clear of the tow eyes.
    float stepFace = step(7.80,-p.z)*step(abs(p.x),.75)*band(p.y-.52,.077);
    float stripe = abs(p.x)+.83*(p.y-.52);
    float aa = clamp(fwidth(stripe)*2.,.008,.245);
    float lightBand = smoothstep(.25-aa,.25+aa,abs(fract(stripe*3.5)-.5));
    finishColor = mix(finishColor,mix(uAccent,ivory,lightBand),stepFace);
    // Match the outer bumper inserts. Paint the brow and heat-exchanger
    // edges with light ceramic enamel, retaining dark gaps between fins.
    float transom = step(7.595,-p.z)*step(abs(p.x),1.49);
    float brow = transom*band(p.y-1.4,.065);
    float fins = transom*step(abs(p.x),.75)*band(p.y-.962,.217);
    finishColor = mix(finishColor,ivory,brow);
    finishColor = mix(finishColor,vec3(.36,.43,.46),fins);
    paint = max(stepFace,brow);
  `,
  HubDarkSteel: `
    float ring = band(length(p.yz)-.868,.052)*step(.44,p.x);
    finishColor = mix(finishColor,uAccent,ring);
    paint = ring;
  `,
  Cage: `
    // Rescue markings on both arches. Stop below the bolted rail splices.
    float arch = step(4.64,abs(p.z));
    float cuff = arch*band(p.y-2.86,.338);
    float pin = arch*band(p.y-2.426,.04);
    finishColor = mix(finishColor,uAccent,cuff);
    finishColor = mix(finishColor,ivory,pin);
    paint = max(cuff,pin);
  `,
};

const tread = `
  float radius = length(p.yz);
  float crown = dot(coatNormal.yz,p.yz)/max(radius,.001);
  polish = smoothstep(1.47,1.54,radius)*smoothstep(.52,.93,crown);
  float groove = smoothstep(1.22,1.39,radius)*(1.-polish);
  float dust = (.012 + .265*groove)*(.35+.65*coat.r);
  finishColor = mix(finishColor*mix(.74,1.1,coat.r),vec3(.43,.31,.21),dust);
  // A scuffed shoulder catches light at grazing angles on the rear lugs.
  float shoulder = smoothstep(.36,.47,abs(p.x))*smoothstep(1.42,1.51,radius);
  finishColor += shoulder * vec3(.048,.042,.032) * coat.r;
  // Moulded lateral sipes on the broad lug tops. Fade the pattern before
  // it gets narrower than a pixel so it cannot strobe under wheelspin.
  float across = abs(p.x);
  float sipes = band(across-.165,.012) + band(across-.341,.012);
  float cut = polish*sipes*(1.-smoothstep(.015,.055,fwidth(across)));
  finishColor *= 1.-.71*cut;
  polish *= 1.-cut;
  // Printing occupies just the outer sidewall, below the shoulder lugs.
  vec3 mark = texture2D(uSidewall,vec2(-p.z,p.y)/3.2+.5).rgb;
  float ink = step(.43,p.x)*.68*coat.g;
  finishColor += (mark - finishColor*max(mark.r,max(mark.g,mark.b))) * ink;
  coatRelief = .64;
`;

const cleat = `
  // Only the raised grouser lands face out on the endless belt.
  polish = smoothstep(.45,.93,coatNormal.y)*smoothstep(.005,.042,p.y);
  finishColor = mix(vec3(.122,.095,.074),vec3(.49,.50,.51),polish)*(.54+.57*coat.rgb);
`;

function surface(kind: Finish, detail: string): string {
  if (kind === 'tire') return tread;
  if (kind === 'cleat') return cleat;
  if (kind === 'scoutWheel') return `
    // The scout's smaller .845 m tyre, hub and rim share one CAD primitive.
    float radius = length(p.yz);
    float dust = smoothstep(.68,.845,radius)*(1.-smoothstep(.86,.90,radius));
    finishColor *= .64+.39*coat.rgb;
    finishColor = mix(finishColor,vec3(.42,.31,.22),.18*dust*coat.r);
    polish = smoothstep(.85,.90,radius);
    coatRelief = .62;
  `;
  if (kind === 'textile') return `
    // A softer relief with no exposed metal along the suit seams.
    finishColor *= .71+.32*coat.rgb;
    coatRelief = .28;
  `;
  if (kind === 'glass') return `
    finishColor *= mix(vec3(1.),coat.rgb,.18);
    coatRelief = .09;
  `;
  return `
    ${detail}
    // High spots lose paint first. Preserve the darker primer underneath
    // instead of washing the entire lower assembly in a single dust colour.
    vec3 n = abs(coatNormal);
    float bevel = smoothstep(.14,.48,n.x*n.y+n.z*n.y+n.x*n.z);
    float chip = bevel*(1.-smoothstep(.24,.64,coat.b));
    finishColor *= mix(vec3(1.),coat.rgb,.67);
    finishColor = mix(finishColor,vec3(.44,.46,.49),chip*.65);
    polish = chip;
    float skirt = 1.-smoothstep(.08,1.35,p.y);
    float grit = skirt*(.11+.48*(1.-coat.g))*${kind === 'paint' ? '.4' : '.21'};
    finishColor = mix(finishColor,vec3(.51,.364,.226),grit);
  `;
}

export function fieldFinish(
  material: THREE.MeshStandardMaterial, kind: Finish,
  brakeLight?: THREE.IUniform<number>,
): void {
  if (patched.has(material)) return;
  patched.add(material);
  const prevCompile = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  const detail = marks[material.name];
  const takesWater = kind === 'tire' || kind === 'cleat' || kind === 'scoutWheel';
  material.customProgramCacheKey = () =>
    [key, 'field', kind, detail ? material.name : '', brakeLight ? 'tail' : ''].join('|');

  material.onBeforeCompile = (shader, renderer) => {
    prevCompile(shader,renderer);
    shader.uniforms.uCoat = coating;
    shader.uniforms.uCoatStrength = coatStrength;
    shader.uniforms.uAccent = accent;
    if (kind === 'tire') shader.uniforms.uSidewall = { value: sidewallStamp() };
    if (brakeLight) shader.uniforms.uTail = brakeLight;
    if (takesWater) shader.uniforms.uReef = reef;

    if (kind === 'tire') shader.vertexShader = tireVertex(shader.vertexShader, true);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vArmorLocalPos;
varying vec3 vArmorLocalNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vArmorLocalPos = position;
vArmorLocalNorm = normalize(objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vArmorLocalPos;
varying vec3 vArmorLocalNorm;
uniform sampler2D uCoat;
uniform float uCoatStrength;
uniform vec3 uAccent;
${kind === 'tire' ? 'uniform sampler2D uSidewall;' : ''}
${brakeLight ? 'uniform float uTail;' : ''}
${takesWater ? 'uniform vec3 uReef;' : ''}
float band(float d, float halfWidth) {
  float aa = max(fwidth(d)*.5,.0005);
  return 1. - smoothstep(halfWidth-aa,halfWidth+aa,abs(d));
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 coatNormal = normalize(vArmorLocalNorm);
vec3 coatWeights = coatNormal*coatNormal;
coatWeights *= coatWeights;
coatWeights /= max(dot(coatWeights,vec3(1.)),1e-6);
float coatRelief = 1.;
float paint = 0.;
float polish = 0.;
float coatRoughness = .68;
{
  vec3 p = vArmorLocalPos;
  vec3 ivory = vec3(.90,.88,.76);
  vec3 finishColor = diffuseColor.rgb;
  // Colour and roughness share three samples. sRGB decoding leaves alpha linear.
  vec4 texel = texture2D(uCoat,vec2(p.z,-p.y))*coatWeights.x
             + texture2D(uCoat,p.xz)*coatWeights.y
             + texture2D(uCoat,vec2(p.x,-p.y))*coatWeights.z;
  vec4 coat = mix(vec4(.86,.84,.80,.68),texel,uCoatStrength);
  coatRoughness = coat.a;
  ${surface(kind, detail ?? '')}
  diffuseColor.rgb = finishColor;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  ${kind === 'scoutWheel' ? 'roughnessFactor = mix(.39,roughnessFactor,smoothstep(.49,.52,length(vArmorLocalPos.yz)));' : ''}
  roughnessFactor = clamp(mix(roughnessFactor,.44,paint)*(.45+.80*coatRoughness)
                          - .15*polish,${kind === 'glass' ? '.10' : '.22'},.96);
  ${takesWater ? `
  // Use the same 92 x 68 m water plane in the main and reflected views.
  // A broken wet edge travels up the treads as each one dips into the reef.
  vec3 shore = cameraPosition - vViewPosition*mat3(viewMatrix) - uReef;
  float film = step(abs(shore.x),46.)*step(abs(shore.z),34.)
             * (1.-smoothstep(-.06,.53,shore.y+.33*(coatRoughness-.68)));
  roughnessFactor = mix(roughnessFactor,.18+.16*coatRoughness,film);
  diffuseColor.rgb *= 1.-.38*film;
  ` : ''}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
  ${kind === 'scoutWheel' ? 'metalnessFactor = .55*(1.-smoothstep(.49,.52,length(vArmorLocalPos.yz)));' : ''}
  metalnessFactor *= 1.-paint;`);
    if (brakeLight) {
      // Only the adjacent transom metal catches the two tail lamps. The
      // same drive signal extinguishes this local bounce during ignition.
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        vec3 deltaLamp = vec3(abs(vArmorLocalPos.x),vArmorLocalPos.yz)-vec3(1.24,1.12,-7.73);
        float spill = 1.-smoothstep(.15,.49,length(deltaLamp));
        // uTail is normalized to full brake. The lamps emit at 4.5 × 2.4 there.
        totalEmissiveRadiance += uTail * spill * spill * diffuseColor.rgb * (10.8 * vec3(.45,.031,.006));
      `);
    }
  };
  steelRelief(material);
}
