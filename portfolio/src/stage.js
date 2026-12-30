// One WebGL renderer for the whole page. Each stage has its own plain canvas
// that the finished frame is copied into, so the pictures scroll with the page
// instead of chasing it, and any number of builds costs one graphics context.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const PHONE = matchMedia("(max-width: 760px)");
let renderer;
let environment;

export function start() {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
  pmrem.dispose();
}

function toolhead() {
  const g = new THREE.Group();
  const brass = new THREE.MeshStandardMaterial({ color: "#d9a441", metalness: 0.85, roughness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: "#d5d9e2", metalness: 0.7, roughness: 0.35 });
  const shell = new THREE.MeshStandardMaterial({ color: "#20232d", roughness: 0.5 });
  const add = (geometry, material, y) => {
    const m = new THREE.Mesh(geometry, material);
    m.position.y = y;
    m.castShadow = true;
    g.add(m);
    return m;
  };
  add(new THREE.CylinderGeometry(0.95, 0.24, 1.3, 24), brass, 0.65);
  add(new THREE.CylinderGeometry(1.25, 1.25, 0.8, 6), brass, 1.7);
  add(new RoundedBoxGeometry(3.6, 1.7, 3, 3, 0.3), steel, 2.95);
  add(new RoundedBoxGeometry(5.4, 6.4, 4.8, 4, 0.9), shell, 7);
  const fan = add(new THREE.CylinderGeometry(1.75, 1.75, 0.2, 40), steel, 7.2);
  fan.rotation.x = Math.PI / 2;
  fan.position.z = 2.4;
  const hub = add(new THREE.CylinderGeometry(1.45, 1.45, 0.24, 40), shell, 7.2);
  hub.rotation.x = Math.PI / 2;
  hub.position.z = 2.42;
  return g;
}

function plate(w, d, colour) {
  const g = new THREE.Group();
  const base = new THREE.Color(colour);
  const body = new THREE.Mesh(
    new RoundedBoxGeometry(w, 1.2, d, 4, 0.55),
    new THREE.MeshStandardMaterial({ color: base, roughness: 0.75 }),
  );
  body.position.y = -0.62;
  body.receiveShadow = true;
  g.add(body);
  // the measuring grid that every build plate has
  const lines = [];
  const step = 10;
  for (let x = -Math.floor((w / 2 - 2) / step) * step; x < w / 2 - 1; x += step)
    lines.push(x, 0, -d / 2 + 1.6, x, 0, d / 2 - 1.6);
  for (let z = -Math.floor((d / 2 - 2) / step) * step; z < d / 2 - 1; z += step)
    lines.push(-w / 2 + 1.6, 0, z, w / 2 - 1.6, 0, z);
  const grid = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(lines, 3)),
    new THREE.LineBasicMaterial({
      color: base.clone().lerp(new THREE.Color("#ffffff"), 0.3),
      transparent: true,
      opacity: 0.55,
    }),
  );
  grid.position.y = 0.012;
  g.add(grid);
  return g;
}

export class Stage {
  constructor(canvas, { plate: colour, view, flat = false, small = false }) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.view = { turn: 0, tilt: 25, zoom: 1, ...view };
    if (flat && PHONE.matches) this.view.turn *= 0.5;
    this.colour = colour;
    this.flat = flat;
    this.scene = new THREE.Scene();
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.5;
    this.camera = new THREE.PerspectiveCamera(24, 1, 1, 2000);
    this.table = new THREE.Group();
    this.scene.add(this.table);
    this.sun = new THREE.DirectionalLight("#fff6ea", 2.05);
    this.sun.castShadow = true;
    const detail = small ? 512 : PHONE.matches ? 1024 : 2048;
    this.sun.shadow.mapSize.set(detail, detail);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.12;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    this.head = toolhead();
    this.table.add(this.head);
    this.spin = 0;
    this.lift = 0;
    this.resize();
  }

  // Put a print on the plate and frame it.
  load(print) {
    if (this.print) {
      this.table.remove(this.print);
      this.print.dispose();
    }
    this.print = print;
    const box = print.geometry.boundingBox;
    this.size = box.getSize(new THREE.Vector3());
    const mid = box.getCenter(new THREE.Vector3());
    print.position.set(-mid.x, 0, -mid.z);
    this.table.add(print);
    this.radius = Math.hypot(this.size.x, this.size.z) / 2;
    if (this.bed) this.table.remove(this.bed);
    const pad = 7;
    const side = Math.max(this.size.x, this.size.z);
    // Under lettering the plate grows to fill a tall canvas.
    const deep =
      (this.size.x * 0.84 * this.canvas.height) /
      this.canvas.width /
      Math.sin(THREE.MathUtils.degToRad(this.view.tilt));
    this.deep = Math.max(this.size.z + 16, deep);
    this.bed = this.flat
      ? plate(this.size.x + 14, this.deep, this.colour)
      : plate(side + pad * 2, side + pad * 2, this.colour);
    this.table.add(this.bed);
    this.reach = this.flat ? this.radius : (side / 2 + pad) * 1.36;
    const s = Math.max(this.radius, this.size.y) * 1.25;
    const cam = this.sun.shadow.camera;
    Object.assign(cam, { left: -s, right: s, top: s, bottom: -s, near: 1, far: s * 6 });
    cam.updateProjectionMatrix();
    this.sun.position.set(-s * 0.9, s * 2.1, s * 1.15);
    this.head.scale.setScalar(Math.max(0.8, this.radius / 26) * (this.flat ? 0.8 : 1));
    this.frame();
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const scale = Math.min(devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(w * scale));
    const H = Math.max(1, Math.round(h * scale));
    if (W === this.canvas.width && H === this.canvas.height) return false;
    this.canvas.width = W;
    this.canvas.height = H;
    if (this.print) this.frame();
    return true;
  }

  // Stand back just far enough that the plate and the print fit however the
  // plate is turned, and aim so that they sit in the middle of the canvas.
  frame() {
    const { camera, view, size } = this;
    camera.aspect = this.canvas.width / this.canvas.height;
    const tilt = THREE.MathUtils.degToRad(view.tilt);
    const outline = [];
    if (this.flat) {
      const turn = THREE.MathUtils.degToRad(view.turn);
      // the plate may run off the edge of the screen, but not off a narrower stage
      const bleed = this.canvas.clientWidth > innerWidth * 0.95;
      for (const [x, z] of [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ])
        for (const y of [-1.2, size.y])
          outline.push(
            new THREE.Vector3(x * (size.x / 2 + 7), y, z * (bleed ? size.z / 2 + 8 : this.deep / 2)).applyAxisAngle(
              THREE.Object3D.DEFAULT_UP,
              turn,
            ),
          );
    } else
      for (let a = 0; a < 24; a++) {
        const c = Math.cos((a / 12) * Math.PI);
        const s = Math.sin((a / 12) * Math.PI);
        outline.push(
          new THREE.Vector3(c * this.reach, -1.2, s * this.reach),
          new THREE.Vector3(c * this.radius, size.y, s * this.radius),
        );
      }
    const p = new THREE.Vector3();
    let d = this.reach * 5;
    let mid = size.y / 2;
    for (let i = 0; i < 14; i++) {
      camera.position.set(0, mid + Math.sin(tilt) * d, Math.cos(tilt) * d);
      camera.lookAt(0, mid, 0);
      camera.far = d * 4;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      let wide = 0;
      let low = 9;
      let high = -9;
      for (const o of outline) {
        p.copy(o).project(camera);
        wide = Math.max(wide, Math.abs(p.x));
        low = Math.min(low, p.y);
        high = Math.max(high, p.y);
      }
      mid += ((high + low) / 2) * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.9;
      d *= 1 + ((Math.max(wide, (high - low) / 2) * 1.04) / view.zoom - 1) * 0.85;
    }
  }

  draw() {
    const { width, height } = this.canvas;
    this.table.rotation.y = THREE.MathUtils.degToRad(this.view.turn) + this.spin;
    // renderer.setSize is only ever raised, so stages of different sizes do not
    // make it reallocate on every frame
    const have = renderer.domElement;
    if (have.width < width || have.height < height)
      renderer.setSize(Math.max(have.width, width), Math.max(have.height, height), false);
    renderer.setViewport(0, 0, width, height);
    renderer.setScissor(0, 0, width, height);
    renderer.setScissorTest(true);
    renderer.render(this.scene, this.camera);
    this.context.clearRect(0, 0, width, height);
    this.context.drawImage(have, 0, have.height - height, width, height, 0, 0, width, height);
  }
}
