// Turns toolpaths into a print: one tube of plastic per path, in the order a
// printer would lay them, revealed along its length.
import * as THREE from "three";

// Cross-section of a bead, as [across, up, normal across, normal up]. Beads
// overlap a touch so that no light shows between them.
const SECTION = [
  [-0.53, -0.1, -1, -0.1],
  [-0.36, 0.52, -0.55, 0.84],
  [0.36, 0.52, 0.55, 0.84],
  [0.53, -0.1, 1, -0.1],
  [0, -0.55, 0, -1],
];
const S = SECTION.length;

// paths: [{ pts: Float32Array x,y…, closed, layer, colour }]
export function beads(paths, ratio, colours) {
  let points = 0;
  let quads = 0;
  for (const p of paths) {
    const n = p.pts.length / 2;
    p.n = p.closed ? n + 1 : n;
    points += p.n;
    quads += (p.n - 1) * S;
  }
  const position = new Float32Array(points * S * 3);
  const normal = new Int8Array(points * S * 4);
  const colour = new Uint8Array(points * S * 4);
  const along = new Float32Array(points * S);
  const index = new Uint32Array(quads * 6);
  const palette = colours.map((c) => {
    const { r, g, b } = new THREE.Color(c);
    return [r, g, b].map((v) => Math.round(v * 255));
  });
  // for the toolhead: where each point is, and how far along
  const head = new Float32Array(points * 4);
  const layers = [];
  let v = 0;
  let q = 0;
  let h = 0;
  let length = 0;

  for (const p of paths) {
    const { pts, closed, layer } = p;
    const m = pts.length / 2;
    const y = (layer + 0.5) * ratio;
    const [r, g, b] = palette[p.colour];
    layers[layer] ??= { from: length, start: h };
    for (let i = 0; i < p.n; i++) {
      const k = i % m;
      const x = pts[k * 2];
      const z = -pts[k * 2 + 1];
      const a = closed ? (k + m - 1) % m : Math.max(0, k - 1);
      const c = closed ? (k + 1) % m : Math.min(m - 1, k + 1);
      let ax = x - pts[a * 2];
      let az = z + pts[a * 2 + 1];
      let cx = pts[c * 2] - x;
      let cz = -pts[c * 2 + 1] - z;
      const la = Math.hypot(ax, az);
      const lc = Math.hypot(cx, cz);
      if (i > 0) length += la;
      if (la) ((ax /= la), (az /= la));
      if (lc) ((cx /= lc), (cz /= lc));
      let tx = ax + cx;
      let tz = az + cz;
      const lt = Math.hypot(tx, tz);
      if (lt < 1e-4) ((tx = cx || ax), (tz = cz || az));
      else ((tx /= lt), (tz /= lt));
      // widen at corners so that the bead keeps its width round the bend
      const miter = Math.min(1.7, 1 / Math.max(0.3, lt / 2 || 1));
      const sx = -tz;
      const sz = tx;
      for (let s = 0; s < S; s++) {
        const [across, up, na, nu] = SECTION[s];
        const o = v + s;
        position[o * 3] = x + sx * across * miter;
        position[o * 3 + 1] = y + up * ratio * 1.08;
        position[o * 3 + 2] = z + sz * across * miter;
        const nl = 126 / Math.hypot(na, nu);
        normal[o * 4] = sx * na * nl;
        normal[o * 4 + 1] = nu * nl;
        normal[o * 4 + 2] = sz * na * nl;
        colour[o * 4] = r;
        colour[o * 4 + 1] = g;
        colour[o * 4 + 2] = b;
        colour[o * 4 + 3] = 255;
        along[o] = length;
        if (i < p.n - 1) {
          const t = v + ((s + 1) % S);
          index[q++] = o;
          index[q++] = t;
          index[q++] = o + S;
          index[q++] = t;
          index[q++] = t + S;
          index[q++] = o + S;
        }
      }
      head.set([x, y, z, length], h * 4);
      h++;
      v += S;
    }
    layers[layer].to = length;
    layers[layer].end = h;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 4, true));
  geometry.setAttribute("color", new THREE.BufferAttribute(colour, 4, true));
  geometry.setAttribute("along", new THREE.BufferAttribute(along, 1));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingBox();
  // a point's index range starts at the number of segments laid before it
  const segments = new Uint32Array(points);
  let laid = 0;
  h = 0;
  for (const p of paths) for (let i = 0; i < p.n; i++) segments[h++] = i < p.n - 1 ? ++laid : laid;

  return { geometry, head, segments, strata: layers, length, stride: S * 6 };
}

function material(shared, ghost) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.46,
    metalness: 0,
    transparent: ghost,
    opacity: ghost ? 0.13 : 1,
    depthWrite: !ghost,
  });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float along;\nvarying float vAlong;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAlong = along;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uHead;\nuniform float uWarm;\nvarying float vAlong;",
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>\nif (vAlong ${ghost ? "<" : ">"} uHead) discard;`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        // plastic is brighter for a moment after it leaves the nozzle
        ghost
          ? ""
          : "totalEmissiveRadiance += (diffuseColor.rgb * 0.5 + vec3(0.18, 0.07, 0.0)) * uWarm * exp((vAlong - uHead) / 26.0);",
      );
  };
  m.customProgramCacheKey = () => (ghost ? "ghost" : "bead");
  return m;
}

export class Print extends THREE.Group {
  constructor(paths, ratio, colours, { ghost = false } = {}) {
    super();
    Object.assign(this, beads(paths, ratio, colours));
    this.shared = { uHead: { value: 0 }, uWarm: { value: 1 } };
    this.mesh = new THREE.Mesh(this.geometry, material(this.shared, false));
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.add(this.mesh);
    if (ghost) {
      this.ghost = new THREE.Mesh(this.geometry.clone(), material(this.shared, true));
      this.ghost.frustumCulled = false;
      this.add(this.ghost);
    }
    this.at = -1;
    this.tip = new THREE.Vector3();
    this.set(0);
  }

  find(length) {
    let lo = 0;
    let hi = this.segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.head[mid * 4 + 3] < length) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // progress 0…1 → how much is laid, and where the nozzle is
  set(progress) {
    const length = Math.min(1, Math.max(0, progress)) * this.length;
    if (length === this.at) return;
    this.at = length;
    const i = this.find(length);
    this.shared.uHead.value = progress >= 1 ? this.length + 1 : length;
    this.geometry.setDrawRange(0, progress <= 0 ? 0 : this.segments[i] * this.stride);
    this.pointAt(i, length, this.tip);
  }

  pointAt(i, length, out) {
    const { head } = this;
    const b = i * 4;
    const a = Math.max(0, b - 4);
    const span = head[b + 3] - head[a + 3];
    const t = span > 0 ? Math.min(1, Math.max(0, (length - head[a + 3]) / span)) : 1;
    return out.set(
      head[a] + (head[b] - head[a]) * t,
      head[a + 1] + (head[b + 1] - head[a + 1]) * t,
      head[a + 2] + (head[b + 2] - head[a + 2]) * t,
    );
  }

  // The true nozzle is a blur when a whole layer goes by in one frame. This is
  // a point on the layer being printed that goes round at a speed you can see.
  calm(progress, turn, out) {
    const length = progress * this.length;
    const layer = this.strata.find((l) => l && l.to >= length) ?? this.strata.at(-1);
    const at = layer.from + (turn % 1) * (layer.to - layer.from);
    return this.pointAt(this.find(at), at, out);
  }

  dispose() {
    this.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export function decode(buffer) {
  const d = new Int16Array(buffer);
  const paths = [];
  for (let i = 0; i < d.length;) {
    const n = d[i];
    const pts = new Float32Array(n * 2);
    for (let k = 0; k < n * 2; k++) pts[k] = d[i + 4 + k] / 100;
    paths.push({ pts, layer: d[i + 1], colour: d[i + 2], closed: d[i + 3] === 0 });
    i += 4 + n * 2;
  }
  return paths;
}

// Lines of text → paths. Every letter gets two walls, a sparse infill and a
// solid top, repeated layer by layer.
export function type(font, lines, { leading = 1.24, align = "left" } = {}) {
  const { glyphs, cap, layers } = font;
  const placed = [];
  const width = (line) => [...line].reduce((w, c) => w + (c === " " ? cap * 0.42 : (glyphs[c]?.a ?? 0)), 0);
  const widest = Math.max(...lines.map(width));
  const tall = cap + (lines.length - 1) * cap * leading;
  lines.forEach((line, row) => {
    let x = align === "center" ? -width(line) / 2 : -widest / 2;
    const y = tall / 2 - cap - row * cap * leading;
    for (const c of line) {
      if (c === " ") x += cap * 0.42;
      else if (glyphs[c]) {
        placed.push([glyphs[c], x, y]);
        x += glyphs[c].a;
      }
    }
  });
  const paths = [];
  for (let layer = 0; layer < layers; layer++) {
    const top = layer === layers - 1;
    for (const [g, x, y] of placed) {
      const add = (flat, closed) => {
        const pts = new Float32Array(flat.length);
        for (let k = 0; k < flat.length; k += 2) {
          pts[k] = (flat[k] + x) / 100;
          pts[k + 1] = (flat[k + 1] + y) / 100;
        }
        paths.push({ pts, layer, colour: 0, closed });
      };
      g.w.forEach((w) => add(w, true));
      (top || layer === 0 ? g.s : g.i[layer % 2]).forEach((f) => add(f, false));
    }
  }
  return paths;
}
