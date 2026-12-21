import {tileMetres} from './stone.ts';
import * as T from 'three';

// The 68 mm pitch circle carries 20 mm diamond teeth. Allow 2 mm runout.
export const boreRadius = .080;
function cutter(seed:number) { return Array.from({length: 32}, (_, i) => {
  const a = i * Math.PI / 16;
  return new T.Plane(new T.Vector3(Math.cos(a), 0, Math.sin(a)), -boreRadius
    - .013 * Math.pow(.5+.5*Math.sin(i*1.25+seed),2));
}); }
const vertical = new T.Vector3(0, 1, 0);

function fan(out: number[], poly: T.Vector3[]) {
  for (let i = 2; i < poly.length; i++) {
    for (const v of [poly[0], poly[i-1], poly[i]]) out.push(v.x, v.y, v.z);
  }
}

// Subtract a convex cutter from the exposed rock surface. Work in metres
// about the contact, before undoing the original nonuniform instance scale.
export function cutBasalt(source: T.BufferGeometry, instance: T.Matrix4, point: T.Vector3,
  axis: T.Vector3, depth: number, approach: number) {
  // Uneven breakouts outside the crown envelope. Same outline on every feed step.
  const sides = cutter(point.x*13+point.z*7);
  const orientation = new T.Quaternion().setFromUnitVectors(vertical, axis);
  const frame = new T.Matrix4().makeRotationFromQuaternion(orientation).setPosition(point);
  const local = frame.clone().invert().multiply(instance);
  const pos = source.getAttribute('position');
  const shell: number[] = [], cut: number[] = [], tint: number[] = [];
  // The contact is the centre ray hit, not the highest part of the rim.
  // Include the crown's descent from the raised position so the uphill
  // half of a sloping face cannot form a lid across the finished bore.
  const planes = [new T.Plane(new T.Vector3(0,-1,0), -depth), new T.Plane(new T.Vector3(0,1,0), -approach), ...sides];
  const floor = (p: T.Vector3) => new T.Vector3(p.x, -depth, p.z);
  for (let i = 0; i < pos.count; i += 3) {
    let poly = [0,1,2].map(k => new T.Vector3().fromBufferAttribute(pos,i+k).applyMatrix4(local));
    // Keep faces wholly outside the tool intact, including the buried skirt.
    if (planes.some(p => poly.every(v => p.distanceToPoint(v) >= 0))) {
      fan(shell, poly);
      continue;
    }
    for (const plane of planes) {
      const inside: T.Vector3[] = [], outside: T.Vector3[] = [];
      let a = poly[poly.length-1];
      let da = plane.distanceToPoint(a);
      for (const b of poly) {
        const db = plane.distanceToPoint(b);
        if ((da > 0) !== (db > 0)) {
          const crossing = a.clone().lerp(b, da/(da-db));
          inside.push(crossing);
          outside.push(crossing);
        }
        (db > 0 ? outside : inside).push(b);
        a = b;
        da = db;
      }
      fan(shell, outside);
      poly = inside;
      if (poly.length < 3) break;
    }
    if (poly.length < 3) continue;
    // Project the removed patch onto the bottom. Only prism-boundary edges
    // need inward-facing walls. Adjacent triangles share the internal seams.
    fan(cut, poly.map(floor));
    poly.forEach((a,j) => {
      const b = poly[(j+1)%poly.length];
      if (sides.some(p => Math.abs(p.distanceToPoint(a)) < 1e-7 && Math.abs(p.distanceToPoint(b)) < 1e-7))
        fan(cut, [a,b,floor(b),floor(a)]);
    });
  }
  for (let i=0; i<cut.length; i+=3) {
    const y = cut[i+1];
    const light = .22 + .78 * T.MathUtils.smoothstep(y, -depth, .004);
    const grain = .86 + .14 * Math.sin(418*y + 94*cut[i]);
    const v = light * grain;
    tint.push(.86*v, .69*v, .54*v);
  }
  const geometry = (values: number[], matrix: T.Matrix4) => {
    const g = new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(values,3));
    g.applyMatrix4(matrix);
    g.computeVertexNormals();
    return g;
  };
  const lining = geometry(cut,frame);
  const uv:number[]=[];
  for(let i=0;i<cut.length;i+=9){
    const wall=cut[i+1]!==cut[i+4] || cut[i+1]!==cut[i+7];
    const alongX=Math.abs(cut[i]-cut[i+3]) + Math.abs(cut[i]-cut[i+6]) >
      Math.abs(cut[i+2]-cut[i+5]) + Math.abs(cut[i+2]-cut[i+8]);
    for(let j=i;j<i+9;j+=3) uv.push(.5+cut[j+(wall&&!alongX?2:0)]/tileMetres,
      .5+cut[j+(wall?1:2)]/tileMetres);
  }
  lining.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  lining.setAttribute('color',new T.Float32BufferAttribute(tint,3));
  return { exterior: geometry(shell,local.invert()), lining };
}

type Batch = T.InstancedMesh<T.BufferGeometry,T.MeshStandardMaterial>;
export class BoreField {
  readonly root = new T.Group();
  private readonly slots = new Map<number,{ batch: Batch, index: number }>();
  readonly stone = new T.MeshStandardMaterial({vertexColors:true,roughness:.95});
  private readonly holes = new Map<number,{
    outside: Batch, inside: T.Mesh, matrix: T.Matrix4, point: T.Vector3, axis: T.Vector3, depth: number, approach: number
  }>();

  register(id: number, batch: Batch, index: number) {
    this.slots.set(id,{batch,index});
  }

  // Returns the depth newly cut by this call (0 when the bore is unchanged).
  advance(id: number, point: T.Vector3, axis: T.Vector3, depth: number, final: boolean, approach: number): number {
    const slot = this.slots.get(id);
    if (!slot || depth <= 0) return 0;
    const {batch,index} = slot;
    let hole = this.holes.get(id);
    if (hole && (depth <= hole.depth || (!final && depth-hole.depth < .002))) return 0;
    if (!hole) {
      const matrix = new T.Matrix4(), color = new T.Color();
      batch.getMatrixAt(index,matrix);
      batch.getColorAt(index,color);
      const outside = new T.InstancedMesh(new T.BufferGeometry(),batch.material,1);
      outside.setMatrixAt(0,matrix);
      outside.setColorAt(0,color);
      const inside = new T.Mesh(new T.BufferGeometry(),this.stone);
      outside.receiveShadow = inside.receiveShadow = true;
      outside.castShadow = inside.castShadow = batch.castShadow;
      hole = {outside,inside,matrix,point:point.clone(),axis:axis.clone(),depth:0,approach};
      this.holes.set(id,hole);
      this.root.add(outside,inside);
      batch.setMatrixAt(index,new T.Matrix4().makeTranslation(0,-1000,0));
      batch.instanceMatrix.needsUpdate = true;
    }
    const {exterior,lining} = cutBasalt(batch.geometry,hole.matrix,hole.point,hole.axis,depth,hole.approach);
    hole.outside.geometry.dispose();
    hole.inside.geometry.dispose();
    hole.outside.geometry = exterior;
    hole.outside.boundingSphere = null;
    hole.inside.geometry = lining;
    const gained = depth - hole.depth;
    hole.depth = depth;
    return gained;
  }
}
