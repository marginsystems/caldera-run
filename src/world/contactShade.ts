import { Quaternion, Vector3, Vector4 } from 'three';
import type { CrawlerState } from '../sim/crawlerSim.ts';

/** Follow the displayed hub. Contact manifolds jump from lug to lug on
 * rough ground, and a raised bogie has no manifold at all. */
export class ContactShade {
  private readonly q = new Quaternion();
  private readonly p = new Vector3();
  readonly uniforms = {
    uUndercarriage: { value: new Vector4() },
    uClearance: { value: Array.from({ length: 8 }, () => new Vector4()) },
  };

  update(s: CrawlerState) {
    this.q.set(s.qx, s.qy, s.qz, s.qw);
    this.uniforms.uUndercarriage.value.set(s.x, s.z, Math.sin(s.yaw), Math.cos(s.yaw));
    for (let i = 0; i < s.units.length; ++i) {
      const u = s.units[i];
      this.p.set(u.localPosX, u.localPosY, u.localPosZ).applyQuaternion(this.q);
      const bottom = this.p.y + s.y - u.spec.contactRadius + u.tireDeflection;
      this.uniforms.uClearance.value[i].set(
        this.p.x + s.x, bottom, this.p.z + s.z, 1 / (1 + u.spec.trackHalfSpan));
    }
  }
}

export const shadeHeader = /* glsl */ `
uniform vec4 uUndercarriage;
uniform vec4 uClearance[8];
float ambientVisibility(vec3 p) {
  vec2 offset = p.xz - uUndercarriage.xy;
  if (dot(offset,offset) > 121.) return 1.;
  float nearest = 1.;
  for (int i=0; i<8; ++i) {
    vec4 pad = uClearance[i];
    vec3 d = p - pad.xyz;
    float across = dot(d.xz, vec2(uUndercarriage.w,-uUndercarriage.z));
    float along = dot(d.xz, uUndercarriage.zw) * pad.w;
    nearest = min(nearest, across*across + along*along + d.y*d.y*2.5);
  }
  return mix(.54,1.,smoothstep(.04,1.,nearest));
}
`;

// Sun and lamp shadows are handled separately. Only attenuate ambient light,
// including the irradiance map carried in the terrain's emissive term.
export const applyShade = /* glsl */ `
float visibilityBelowHull = ambientVisibility(vBounceWorld);
reflectedLight.indirectDiffuse *= visibilityBelowHull;
totalEmissiveRadiance *= visibilityBelowHull;
`;
