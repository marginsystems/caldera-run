import { MeshDepthMaterial } from 'three';

// Wheel instances are rigid. Move the contact normal into wheel space once so
// the sun and the two colour views flatten the very same vertices.
const contact = `
#ifdef USE_INSTANCING
attribute vec4 aWheelContact;
vec3 wheelNormal() {
  vec3 n = transpose(mat3(instanceMatrix)) * aWheelContact.xyz;
  return dot(n,n) > 1e-8 ? normalize(n) : vec3(0.,1.,0.);
}
vec3 loadedTire(vec3 p, vec3 up) {
  float h = dot(p, up);
  float r = length(p.yz);
  if (h >= -.34 || r <= .92) return p;
  // Leave at least the 1.43 m collision radius inside the 1.56 m tread.
  float loadM = clamp(aWheelContact.w, 0., .122);
  float squash = loadM / .105;
  float bias = (1. - smoothstep(1.44, 1.47, r)) * .014;
  float gap = h - (-1.56 + loadM + bias);
  float pen = max(0., -gap);
  float shoulder = .012 * squash * (1. - smoothstep(-1.36, -.98, h))
                 * (1. - smoothstep(0., .22, gap)) * (1. - smoothstep(0., .04, pen));
  float lift = (pen + shoulder) * smoothstep(.92, 1.22, r);
  float bell = sin(clamp((r - .92) / .60, 0., 1.) * 3.14159265);
  float width = .140 * bell + .0084 * smoothstep(1.24, 1.56, r);
  float spread = clamp(p.x / .48, -1., 1.) * (1. - smoothstep(-1.34, -.34, h)) * width * squash;
  return p + up * lift + vec3(spread, 0., 0.);
}
#endif`;

const normal = `
#ifdef USE_INSTANCING
vec3 tireNormal(vec3 p, vec3 n, vec3 up) {
  if (dot(p,up) >= -.338 || length(p.yz) <= .918) return n;
  // Differentiate along the original tangent plane, including the belly
  // of the sidewall. Keep a finite normal where lug edges collapse.
  vec3 axis = abs(n.x) < .85 ? vec3(1.,0.,0.) : vec3(0.,1.,0.);
  vec3 a = .002 * normalize(cross(n, axis));
  vec3 b = cross(n, a);
  vec3 u = (loadedTire(p+a, up) - loadedTire(p-a, up)) * 250.;
  vec3 v = (loadedTire(p+b, up) - loadedTire(p-b, up)) * 250.;
  vec3 deformed = cross(u,v);
  return dot(deformed,deformed) > 1e-6 ? normalize(deformed) : n;
}
#endif`;

/** Keep the texture coordinates in undeformed CAD space. Apply normals before
 * Three derives its lighting varyings, and positions before projection. */
export function tireVertex(source: string, lit: boolean) {
  const vertex = source
    .replace('#include <common>', '#include <common>\n' + contact + (lit ? normal : ''))
    .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  transformed = loadedTire(transformed, wheelNormal());
#endif`);
  if (!lit) return vertex;
  return vertex.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
#ifdef USE_INSTANCING
  objectNormal = tireNormal(position, normalize(objectNormal), wheelNormal());
#endif`);
}

export const tireDepth = new MeshDepthMaterial();
tireDepth.customProgramCacheKey = () => 'cr07-tire-depth';
tireDepth.onBeforeCompile = shader => {
  shader.vertexShader = tireVertex(shader.vertexShader, false);
};
