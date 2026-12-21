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
