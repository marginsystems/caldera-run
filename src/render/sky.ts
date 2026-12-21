import {Vector3} from 'three';

// Brightest mean RGB pixel from the 4K HDR, measured from the top left.
// TextureLoader flips the source rows. The shader adds .5 on both axes.
const yaw = ((2382.5 / 4096) - .5) * Math.PI * 2;
const elevation = (.5 - (760.5 / 2048)) * Math.PI;
export const bright = new Vector3(Math.cos(yaw)*Math.cos(elevation),Math.sin(elevation),Math.sin(yaw)*Math.cos(elevation));

export const photoShader = `
      uniform sampler2D uPhoto;
      uniform vec4 uRotation;
      uniform vec3 uGrade;
      vec3 samplePhoto(vec3 d) {
        vec3 q = uRotation.xyz;
        d += 2. * cross(q, cross(q,d)+uRotation.w*d);
        vec2 uv = vec2(atan(d.z,d.x)*.159154943, asin(clamp(d.y,-1.,1.))*.318309886)+.5;
        // Avoid a coarse mip down the longitude seam.
        vec2 dx = dFdx(uv), dy = dFdy(uv);
        dx.x -= round(dx.x);
        dy.x -= round(dy.x);
        vec3 hdr = textureGrad(uPhoto,uv,dx,dy).rgb;
        return hdr*hdr*uGrade;
      }
`;
