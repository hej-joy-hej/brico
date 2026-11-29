import * as THREE from 'three';

// Find straight through-holes that run along a part's local y axis (the rail tubes lie in their
// local x–z plane, so the cross tube bolt holes are drilled along y).
// positions: non-indexed triangle positions straight from the STL.
// Returns [{ x, z, r, tangent }] in the part's own coordinates, where tangent is the angle
// (atan2(z, x), radians) of the tube's centreline at the hole.
export function findHoles(positions, { rMin = 4, rMax = 6.5, halfWidth } = {}) {
  const tri = (i) => [0, 1, 2].map((k) => new THREE.Vector3().fromArray(positions, (i * 3 + k) * 3));
  const count = positions.length / 9;
  let w = halfWidth;
  if (w === undefined) {
    w = 0;
    for (let i = 1; i < positions.length; i += 3) w = Math.max(w, Math.abs(positions[i]));
  }

  // 1. hole walls: faces whose normal is perpendicular to y, sitting inside the tube wall
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3();
  const clusters = [];
  for (let i = 0; i < count; i++) {
    const [a, b, c] = tri(i);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();
    const cy = (a.y + b.y + c.y) / 3;
    if (Math.abs(n.y) > 0.15 || Math.abs(cy) < 0.3 * w || Math.abs(cy) > w + 0.1) continue;
    const cx = (a.x + b.x + c.x) / 3, cz = (a.z + b.z + c.z) / 3;
    let k = clusters.find((k) => Math.hypot(k.x - cx, k.z - cz) < 8);
    if (!k) clusters.push((k = { x: cx, z: cz, pts: [] }));
    k.pts.push([cx, cy, cz]);
    k.x = k.pts.reduce((s, p) => s + p[0], 0) / k.pts.length;
    k.z = k.pts.reduce((s, p) => s + p[2], 0) / k.pts.length;
  }
  const holes = [];
  for (const k of clusters) {
    const r = k.pts.reduce((s, p) => s + Math.hypot(p[0] - k.x, p[2] - k.z), 0) / k.pts.length;
    const ys = k.pts.map((p) => p[1]);
    const through = Math.min(...ys) < -0.5 * w && Math.max(...ys) > 0.5 * w;
    if (k.pts.length >= 8 && r >= rMin && r <= rMax && through) holes.push({ x: k.x, z: k.z, r });
  }

  // 2. centreline direction at each hole: the tube's outer-surface normals are all perpendicular
  // to it, so it is the direction (in x–z) that minimises the sum of (n · t)² over nearby faces.
  const t = new THREE.Triangle(), q = new THREE.Vector3(), p = new THREE.Vector3();
  const nearAHole = (v) => holes.some((h) => Math.hypot(v.x - h.x, v.z - h.z) < h.r + 2.5);
  for (const h of holes) {
    p.set(h.x, 0, h.z);
    let sxx = 0, sxz = 0, szz = 0;
    for (let i = 0; i < count; i++) {
      const [a, b, c] = tri(i);
      t.set(a, b, c);
      if (t.closestPointToPoint(p, q).distanceTo(p) > 35) continue;
      if (nearAHole(a) && nearAHole(b) && nearAHole(c)) continue; // hole wall or rim
      t.getNormal(n);
      const area = t.getArea();
      sxx += area * n.x * n.x;
      sxz += area * n.x * n.z;
      szz += area * n.z * n.z;
    }
    // minor axis of the 2×2 scatter matrix
    h.tangent = 0.5 * Math.atan2(2 * sxz, sxx - szz) + Math.PI / 2;
  }
  return holes;
}

// Is a point inside a closed mesh? (ray parity test, in the geometry's own coordinates)
const insideMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
export function pointInside(geometry, point) {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  if (!geometry.boundingBox.containsPoint(point)) return false;
  const mesh = new THREE.Mesh(geometry, insideMat);
  const ray = new THREE.Raycaster(point, new THREE.Vector3(0.577, 0.577, 0.577).normalize());
  const hits = ray.intersectObject(mesh, false);
  let n = 0, last = -1;
  for (const h of hits) {
    if (h.distance - last > 1e-4) n++;
    last = h.distance;
  }
  return n % 2 === 1;
}
