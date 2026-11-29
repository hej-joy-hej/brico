import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { findHoles, pointInside } from './holes.js';

const MODELS = `${import.meta.env.BASE_URL}models/`;
const GLOW_LAYER = 1; // selected parts are also put on this layer so the outline pass can draw them alone
const HOVER_LAYER = 3; // likewise for the part under the pointer, which gets a lighter outline
const SOLID_LAYER = 2; // every solid part, for the depth pass that hides the outline behind other parts

// Viewer for the whole rollator, one subassembly, or one part.
// Fusion is Z-up and in mm; the scene keeps both so the manifest matrices apply directly.
export class Viewer {
  constructor(container, manifest, { groupOf, isMetal, mechanism, onPick, onHover, onMove }) {
    this.onMove = onMove;
    this.mechanism = mechanism;
    this.manifest = manifest;
    this.groupOf = groupOf;
    this.isMetal = isMetal ?? (() => false);
    this.onPick = onPick;
    this.onHover = onHover;
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels';
    container.appendChild(this.labels.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    sun.position.set(600, -900, 1400);
    this.scene.add(sun, new THREE.AmbientLight(0xffffff, 0.15));

    this.camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;

    this.#setupGlow();

    this.root = new THREE.Group();
    this.overlay = new THREE.Group();
    this.scene.add(this.root, this.overlay);

    this.groupMaterials = {};
    this.fixedMaterials = new Map();
    this.ghostMaterial = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, transparent: true, opacity: 0.12, depthWrite: false });
    this.highlight = null;
    this.hoverSet = [];
    this.selected = null;
    this.variants = new Map();
    this.foldAngle = 0;
    this.handleOffset = 0;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.#bindPointer();

    new ResizeObserver(() => this.#resize()).observe(container);
    this.#resize();
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      this.#placePin();
      this.renderer.render(this.scene, this.camera);
      if (this.glowTargets?.length || this.hoverTargets?.length) this.#renderGlow();
      this.labels.render(this.scene, this.camera);
    });
  }

  async load(onProgress) {
    const loader = new STLLoader();
    this.geometries = {};
    const keys = this.manifest.parts.map((p) => p.key);
    const rails = this.mechanism?.crossTubes?.rails ?? [];
    this.railHoles = {};
    let done = 0;
    await Promise.all(
      keys.map(async (key) => {
        const geo = await loader.loadAsync(`${MODELS}${key}.stl`);
        if (rails.includes(key)) this.railHoles[key] = findHoles(geo.attributes.position.array, this.mechanism.crossTubes.hole);
        geo.deleteAttribute('normal');
        const welded = mergeVertices(geo, 1e-3);
        this.geometries[key] = toCreasedNormals(welded, THREE.MathUtils.degToRad(35));
        onProgress?.(++done / keys.length);
      }),
    );

    this.meshes = this.manifest.occurrences
      .filter((o) => o.visible !== false)
      .map((occ) => {
        const mesh = new THREE.Mesh(this.geometries[occ.part], this.#materialFor(occ));
        mesh.userData.mat = mesh.material;
        mesh.layers.enable(SOLID_LAYER);
        mesh.matrixAutoUpdate = false;
        mesh.userData.occ = occ;
        mesh.userData.base = new THREE.Matrix4().set(...occ.matrix);
        mesh.matrix.copy(mesh.userData.base);
        this.root.add(mesh);
        return mesh;
      });
    this.root.matrixAutoUpdate = false;
    this.#setupMechanism();
    this.#setupCrossTubes();
    this.setPose(0, 0);

    this.single = new THREE.Mesh(undefined, undefined);
    this.single.visible = false;
    this.scene.add(this.single);
  }

  #materialFor(occ) {
    const group = this.groupOf(occ.part);
    if (group !== 'fixed') {
      this.groupMaterials[group] ??= new THREE.MeshStandardMaterial({ roughness: group === 'tubes' ? 0.45 : 0.7, metalness: group === 'tubes' ? 0.25 : 0 });
      return this.groupMaterials[group];
    }
    const metal = /bolt|nut|washer/.test(occ.part) || this.isMetal(occ.part);
    const colour = occ.colour || '#8a8d91';
    const id = `${colour}:${metal}`;
    if (!this.fixedMaterials.has(id)) {
      this.fixedMaterials.set(id, new THREE.MeshStandardMaterial({ color: colour, roughness: metal ? 0.35 : 0.6, metalness: metal ? 0.8 : 0.1 }));
    }
    return this.fixedMaterials.get(id);
  }

  setGroupColour(group, hex) {
    this.groupMaterials[group]?.color.set(hex);
    const base = this.groupMaterials[group];
    if (base && this.variants.has(base)) this.#tintVariants(base);
    if (this.single.userData.group === group) this.single.material.color.set(hex);
  }

  // ---- mechanism: fold + handle height + levelling ---------------------------
  // The fold is a planar four-bar in the frame's side plane (Fusion x–z):
  //   front frame (fixed) – hinge bolt H – rear frame – bracket B – centre pivot P – bracket A – front frame.
  // The slider sets the bracket joint angle θ (A relative to B, as in Fusion); the rear frame angle
  // and the pivot position follow from the link lengths. After posing, the whole rollator is
  // rotated so the front and rear wheels touch the floor (z = 0).
  #setupMechanism() {
    const fold = this.mechanism?.fold;
    const xz = (m) => {
      const v = new THREE.Vector3().setFromMatrixPosition(m.userData.base);
      return new THREE.Vector2(v.x, v.z);
    };
    const byPath = (paths) => this.meshes.filter((m) => paths.includes(m.userData.occ.path));
    const rev = this.manifest.revolutes ?? [];
    const bracketPaths = (letter) => rev.flatMap((r) => [r.one, r.two]).filter((p) => p.includes(`+Bracket ${letter}`));
    if (fold && rev.length) {
      const P0 = new THREE.Vector2(rev[0].origin[0], rev[0].origin[2]);
      const aHw = byPath(fold.bracketAHardware);
      const bHw = byPath(fold.bracketBHardware);
      const far = (ms) => ms.map(xz).sort((u, v) => v.distanceTo(P0) - u.distanceTo(P0))[0];
      this.fold = {
        H: new THREE.Vector2(...fold.hinge),
        P0,
        PA: far(aHw),
        PB0: far(bHw),
        knee: fold.knee ?? 1,
        max: fold.max ?? 120,
        rear: new Set(this.meshes.filter((m) => fold.rear.includes(m.userData.occ.top))),
        A: [...byPath(bracketPaths('A')), ...aHw],
        B: [...byPath(bracketPaths('B')), ...bHw],
      };
    }
    const handle = this.mechanism?.handle;
    if (handle) {
      this.handle = {
        ...handle,
        axis: new THREE.Vector3(...handle.axis).normalize(),
        meshes: this.meshes.filter((m) => handle.parts.includes(m.userData.occ.part)),
      };
    }
    this.casters = (this.mechanism?.casters ?? []).map((c) => ({
      pivot: new THREE.Vector2(...c.pivot),
      angle: 0,
      meshes: this.meshes.filter((m) => c.members.includes(m.userData.occ.path)),
    }));
    for (const c of this.casters) for (const m of c.meshes) m.userData.caster = c;
    const wheelKey = this.mechanism?.wheels ?? 'configuration-1';
    const wheelPart = this.manifest.parts.find((p) => p.key === wheelKey);
    if (wheelPart) {
      const c = new THREE.Vector3(...wheelPart.boxMin).add(new THREE.Vector3(...wheelPart.boxMax)).multiplyScalar(0.5);
      this.wheels = {
        radius: Math.max(...wheelPart.size) / 2,
        meshes: this.meshes.filter((m) => m.userData.occ.part === wheelKey),
        localCentre: c,
      };
    }
  }

  get hasFold() {
    return !!this.fold;
  }

  get hasHandle() {
    return !!this.handle;
  }

  // 2D (x–z) rotation about a point, as a Matrix4 about the y axis. Positive angle turns x towards z.
  #rotXZ(angle, about) {
    const t = new THREE.Matrix4().makeTranslation(about.x, 0, about.y);
    const r = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0, -1, 0), angle);
    return t.multiply(r).multiply(new THREE.Matrix4().makeTranslation(-about.x, 0, -about.y));
  }

  #solveFold(deg) {
    const { H, P0, PA, PB0, knee } = this.fold;
    const a = P0.distanceTo(PA);
    const b = PB0.distanceTo(P0);
    const th = THREE.MathUtils.degToRad(deg);
    const d = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(th));
    const pb = (phi) => PB0.clone().rotateAround(H, phi);
    const f = (phi) => pb(phi).distanceTo(PA) - d;
    // walk away from φ = 0 in both directions; take the nearest root (the rear frame swings forward)
    let phi = 0;
    if (Math.abs(f(0)) > 1e-6) {
      const step = THREE.MathUtils.degToRad(0.25);
      let best = null;
      for (const dir of [1, -1]) {
        let prev = f(0);
        for (let k = 1; k <= 720; k++) {
          const cur = f(dir * k * step);
          if (Math.sign(cur) !== Math.sign(prev)) {
            let lo = dir * (k - 1) * step, hi = dir * k * step;
            for (let i = 0; i < 40; i++) {
              const mid = (lo + hi) / 2;
              if (Math.sign(f(mid)) === Math.sign(f(lo))) lo = mid;
              else hi = mid;
            }
            if (!best || Math.abs(lo) < Math.abs(best)) best = lo;
            break;
          }
          prev = cur;
        }
      }
      phi = best ?? 0;
    }
    const PB = pb(phi);
    // centre pivot: intersection of circles (PA, a) and (PB, b) on the knee side
    const D = PB.clone().sub(PA);
    const L = D.length();
    const x = (a * a - b * b + L * L) / (2 * L);
    const h = Math.sqrt(Math.max(0, a * a - x * x));
    const u = D.clone().divideScalar(L);
    const n = new THREE.Vector2(-u.y, u.x).multiplyScalar(knee);
    const P = PA.clone().add(u.clone().multiplyScalar(x)).add(n.multiplyScalar(h));
    return { phi, P, PB };
  }

  // foldDeg: bracket joint angle 0..max; handleMM: handle travel along the front tube
  setPose(foldDeg = 0, handleMM = 0) {
    const pose = new Map();
    if (this.fold) {
      const { H, P0, PA, PB0 } = this.fold;
      const { phi, P, PB } = this.#solveFold(foldDeg);
      const ang = (v) => Math.atan2(v.y, v.x);
      const rear = this.#rotXZ(phi, H);
      const A = this.#rotXZ(ang(P.clone().sub(PA)) - ang(P0.clone().sub(PA)), PA);
      const B = new THREE.Matrix4()
        .makeTranslation(P.x - P0.x, 0, P.y - P0.y)
        .multiply(this.#rotXZ(ang(PB.clone().sub(P)) - ang(PB0.clone().sub(P0)), P0));
      for (const m of this.fold.rear) pose.set(m, rear);
      for (const m of this.fold.A) pose.set(m, A);
      for (const m of this.fold.B) pose.set(m, B);
    }
    if (this.handle) {
      const v = this.handle.axis.clone().multiplyScalar(handleMM);
      const t = new THREE.Matrix4().makeTranslation(v.x, v.y, v.z);
      for (const m of this.handle.meshes) pose.set(m, t);
    }
    for (const c of this.casters ?? []) {
      const r = new THREE.Matrix4()
        .makeTranslation(c.pivot.x, c.pivot.y, 0)
        .multiply(new THREE.Matrix4().makeRotationZ(c.angle))
        .multiply(new THREE.Matrix4().makeTranslation(-c.pivot.x, -c.pivot.y, 0));
      for (const m of c.meshes) pose.set(m, r);
    }
    for (const m of this.meshes) {
      const t = pose.get(m);
      if (t) m.matrix.multiplyMatrices(t, m.userData.base);
      else m.matrix.copy(m.userData.base);
    }
    this.#updateMarkers();
    this.#level();
    this.foldAngle = foldDeg;
    this.handleOffset = handleMM;
  }

  // Tilt the whole rollator about the y axis so the front and rear wheel centres are level,
  // then drop it so the wheels rest on z = 0.
  #level() {
    if (!this.wheels) return this.root.matrix.identity();
    const centres = this.wheels.meshes.map((m) => this.wheels.localCentre.clone().applyMatrix4(m.matrix));
    const minX = Math.min(...centres.map((c) => c.x));
    const maxX = Math.max(...centres.map((c) => c.x));
    const mid = (minX + maxX) / 2;
    const avg = (cs) => cs.reduce((s, c) => s.add(new THREE.Vector2(c.x, c.z)), new THREE.Vector2()).divideScalar(cs.length);
    const front = avg(centres.filter((c) => c.x < mid));
    const back = avg(centres.filter((c) => c.x >= mid));
    const tilt = Math.atan2(back.y - front.y, back.x - front.x);
    const m = this.#rotXZ(-tilt, front);
    m.premultiply(new THREE.Matrix4().makeTranslation(0, 0, this.wheels.radius - front.y));
    this.root.matrix.copy(m);
    this.root.updateMatrixWorld(true);
  }

  // ---- views ---------------------------------------------------------------
  // Each view fades out the parts it doesn't show and flies the camera to what it does,
  // keeping the current viewing direction so it reads as zooming in or out.
  showAssembly() {
    this.cancelMove();
    this.mode = 'assembly';
    this.#clearOverlay();
    this.single.visible = false;
    this.root.visible = true;
    this.#addFloor();
    this.#transition(new Set(this.meshes), new Set(), new THREE.Vector3(1.1, -1.25, 0.75));
  }

  // instancePath: e.g. "Front Tubes Assembly:1"; ghost: show the rest faintly for context
  showSubassembly(instancePath, ghost = false) {
    this.cancelMove();
    this.mode = 'sub';
    this.#clearOverlay();
    this.single.visible = false;
    this.root.visible = true;
    const members = this.meshes.filter((m) => m.userData.occ.path.startsWith(instancePath + '+')); // exactly the Fusion subassembly's contents
    if (this.selected && !members.includes(this.selected)) this.selected = null;
    const rest = ghost ? new Set(this.meshes.filter((m) => !members.includes(m))) : new Set();
    this.#transition(new Set(members), rest, new THREE.Vector3(1.1, -1.25, 0.75));
    return members.map((m) => m.userData.occ);
  }

  // The part is shown where it sits in the rollator (path picks which copy), with a dimension box
  // in the part's own axes.
  showPart(partKey, { showBox = true, path = null } = {}) {
    this.cancelMove();
    this.select(null);
    this.mode = 'part';
    this.#clearOverlay();
    this.single.visible = false;
    this.root.visible = true;
    const mesh =
      (path && this.meshes.find((m) => m.userData.occ.path === path && m.userData.occ.part === partKey)) ??
      this.meshes.find((m) => m.userData.occ.part === partKey);
    if (!mesh) return;
    if (showBox) this.#dimensionBox(mesh);
    // look at the part from a three-quarter angle in its own axes, so its dimensions read clearly
    mesh.updateWorldMatrix(true, false);
    const rot = new THREE.Matrix4().extractRotation(mesh.matrixWorld);
    const dir = new THREE.Vector3(1.2, -1.4, 0.9).applyMatrix4(rot);
    if (Math.abs(dir.clone().normalize().z) > 0.95) dir.x += 0.5; // never straight down the up axis
    this.#transition(new Set([mesh]), new Set(), dir, { forceDir: true });
  }

  // Fade every mesh to its new state (solid, ghosted or hidden) while flying the camera to frame
  // the solid ones. The first call (page load) jumps straight there.
  #transition(solid, ghosted, defaultDir, { forceDir = false } = {}) {
    if (this.fadeAnim) this.#finishFade();
    const DURATION = 750;
    const stateOf = (m) => (!m.visible ? 'hidden' : m.userData.mat === this.ghostMaterial ? 'ghost' : 'solid');
    const opacity = { solid: 1, ghost: this.ghostMaterial.opacity, hidden: 0 };
    const fades = [];
    for (const m of this.meshes) {
      const from = this.hasShown ? stateOf(m) : 'hidden';
      const to = solid.has(m) ? 'solid' : ghosted.has(m) ? 'ghost' : 'hidden';
      m.userData.mat = to === 'ghost' ? this.ghostMaterial : this.#materialFor(m.userData.occ);
      m.userData.finalVisible = to !== 'hidden';
      if (from === to && this.hasShown) {
        m.visible = to !== 'hidden';
        continue;
      }
      const base = this.#materialFor(m.userData.occ);
      const mat = base.clone();
      mat.transparent = true;
      mat.depthWrite = false;
      mat.opacity = opacity[from];
      m.material = mat;
      m.visible = true;
      fades.push({ m, mat, from: opacity[from], to: opacity[to] });
    }
    this.hoverSet = [];
    const members = [...solid];
    const dir = this.hasShown && !forceDir ? this.camera.position.clone().sub(this.controls.target) : defaultDir;
    const goal = this.#computeFrame(this.#boxOf(members), dir, members);
    if (!this.hasShown) {
      this.hasShown = true;
      this.#applyFrame(goal);
      this.fadeAnim = { fades };
      this.#finishFade();
      return;
    }
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    this.camera.near = Math.min(this.camera.near, goal.near);
    this.camera.far = Math.max(this.camera.far, goal.far);
    this.camera.updateProjectionMatrix();
    this.controls.enabled = false;
    const t0 = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const anim = { fades, goal };
    this.fadeAnim = anim;
    const step = (now) => {
      if (this.fadeAnim !== anim) return;
      const t = Math.min(1, (now - t0) / DURATION);
      const k = ease(t);
      for (const f of fades) f.mat.opacity = f.from + (f.to - f.from) * k;
      this.camera.position.lerpVectors(startPos, goal.position, k);
      this.controls.target.lerpVectors(startTarget, goal.target, k);
      if (t < 1) anim.raf = requestAnimationFrame(step);
      else this.#finishFade();
    };
    anim.raf = requestAnimationFrame(step);
    this.#paint();
  }

  #finishFade() {
    const anim = this.fadeAnim;
    if (!anim) return;
    cancelAnimationFrame(anim.raf);
    this.fadeAnim = null;
    for (const f of anim.fades) f.mat.dispose();
    for (const m of this.meshes) m.visible = m.userData.finalVisible ?? m.visible;
    if (anim.goal) this.#applyFrame(anim.goal);
    this.controls.enabled = true;
    this.#paint();
  }

  // ---- interaction ---------------------------------------------------------
  #bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    let swivel = null;
    el.addEventListener('pointerdown', (e) => {
      down = [e.clientX, e.clientY];
      if (this.move) return;
      const hit = this.#pick(e);
      const caster = hit?.userData.caster;
      if (caster && e.button === 0) {
        swivel = { caster, x: e.clientX, start: caster.angle };
        this.controls.enabled = false;
        el.setPointerCapture(e.pointerId);
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!swivel) return;
      swivel.caster.angle = swivel.start + (e.clientX - swivel.x) * 0.012;
      this.setPose(this.foldAngle, this.handleOffset);
    });
    el.addEventListener('pointerup', (e) => {
      const wasSwivel = swivel && Math.abs(e.clientX - swivel.x) > 4;
      if (swivel) {
        swivel = null;
        this.controls.enabled = true;
      }
      if (wasSwivel || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      if (this.move) {
        const pair = this.#pickPair(e);
        if (pair) return this.previewMove(pair);
        this.cancelMove(); // clicking anywhere else drops the move and selects what was clicked
      }
      const hit = this.#pick(e);
      this.onPick?.(hit ? hit.userData.occ : null, e, hit);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      if (this.move) {
        this.#hoverPair(this.#pickPair(e));
        return;
      }
      const hit = this.#pick(e);
      if (hit?.userData.caster) this.renderer.domElement.title = 'Drag sideways to swivel';
      else this.renderer.domElement.removeAttribute('title');
      this.setHighlight(hit);
      this.onHover?.(hit ? hit.userData.occ : null, e);
    });
    el.addEventListener('pointerleave', () => {
      if (this.move) this.#hoverPair(null);
      this.setHighlight(null);
      this.onHover?.(null);
    });
  }

  #pick(e) {
    if (this.mode === 'part' || !this.meshes) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = this.meshes.filter((m) => m.visible && m.userData.mat !== this.ghostMaterial);
    return this.raycaster.intersectObjects(targets, false)[0]?.object ?? null;
  }

  setHighlight(mesh) {
    mesh = mesh || null;
    // highlightParts() clears `highlight` but leaves hoverSet filled, so a later
    // clear (pointer leaving the part) must still wipe that set.
    if (this.highlight === mesh && (mesh || !this.hoverSet.length)) return;
    this.highlight = mesh;
    this.hoverSet = mesh ? [mesh] : [];
    this.#paint();
    this.renderer.domElement.style.cursor = mesh ? (mesh.userData.caster ? 'ew-resize' : 'pointer') : '';
  }

  // Highlight every visible instance of the given parts, or every part of the given top-level instances
  highlightParts(partKeys = [], tops = []) {
    if (this.mode === 'part' || !this.meshes) return;
    this.hoverSet = this.meshes.filter(
      (m) => m.visible && m.userData.mat !== this.ghostMaterial && (partKeys.includes(m.userData.occ.part) || tops.includes(m.userData.occ.top)),
    );
    this.highlight = null;
    this.#paint();
  }

  // Persistent selection highlight (null clears it)
  select(mesh) {
    this.selected = mesh ?? null;
    this.#paint();
  }

  // Selected parts (or the whole cross tube while it is being moved) are drawn in a strong tint,
  // hovered parts in a light one.
  #paint() {
    if (!this.meshes) return;
    const selected = new Set(this.move ? this.move.members : this.selected ? [this.selected] : []);
    const hovered = new Set(this.hoverSet);
    for (const m of this.glowTargets ?? []) m.layers.disable(GLOW_LAYER);
    this.glowTargets = [...selected].filter((m) => m.visible);
    for (const m of this.glowTargets) m.layers.enable(GLOW_LAYER);
    for (const m of this.hoverTargets ?? []) m.layers.disable(HOVER_LAYER);
    this.hoverTargets = [...hovered].filter((m) => m.visible && !selected.has(m) && m.userData.mat !== this.ghostMaterial);
    for (const m of this.hoverTargets) m.layers.enable(HOVER_LAYER);
    // while moving, the other cross tubes (with their bolts) fade so the free hole pairs read clearly
    const faded = new Set(
      this.move
        ? [...this.crossAssemblies.values()].filter((a) => a !== this.move.asm).flatMap((a) => [...a.meshes, ...a.riders])
        : [],
    );
    for (const m of this.meshes) {
      const base = m.userData.mat;
      if (this.fadeAnim?.fades.some((f) => f.m === m)) continue; // mid-fade: keeps its fading material
      if (base === this.ghostMaterial) m.layers.disable(SOLID_LAYER);
      else m.layers.enable(SOLID_LAYER);
      if (base === this.ghostMaterial) m.material = base;
      else if (selected.has(m)) m.material = this.#variant(base).select;
      else if (faded.has(m)) m.material = this.#variant(base).faded;
      else if (hovered.has(m)) m.material = this.#variant(base).hover;
      else m.material = base;
    }
  }

  #variant(base) {
    if (!this.variants.has(base)) {
      const faded = base.clone();
      faded.transparent = true;
      faded.opacity = 0.5; // how far the other cross tubes fade while one is moving
      this.variants.set(base, { hover: base.clone(), select: base.clone(), faded });
      this.#tintVariants(base);
    }
    return this.variants.get(base);
  }

  // hover: a light blue glow; selected: the part's colour pulled most of the way to the accent blue
  #tintVariants(base) {
    const accent = new THREE.Color(0x3d5bd9);
    const { hover, select, faded } = this.variants.get(base);
    faded.color.copy(base.color);
    hover.color.copy(base.color);
    hover.emissive = accent.clone();
    hover.emissiveIntensity = 0.35;
    select.color.copy(base.color).lerp(accent, 0.35);
    select.emissive = accent.clone();
    select.emissiveIntensity = 0.45;
  }

  // ---- moving cross tubes ----------------------------------------------------
  // Each rail tube (side tube) has bolt holes drilled along y. Two holes on different rails that
  // share an axis form a pair a cross tube can be bolted across. Moving a cross tube carries its
  // saddle ends, captured nuts and the through-bolts and washers on its axis, and turns each saddle
  // end about the bolt so its curved face lines up with the rail at the new hole.
  #setupCrossTubes() {
    const cfg = this.mechanism?.crossTubes;
    this.pairs = [];
    this.crossAssemblies = new Map();
    if (!cfg) return;
    const rails = this.meshes.filter((m) => cfg.rails.includes(m.userData.occ.part));
    const holes = rails.flatMap((rail) => {
      const part = this.manifest.parts.find((p) => p.key === rail.userData.occ.part);
      const rot = new THREE.Matrix4().extractRotation(rail.userData.base);
      const y = new THREE.Vector3().setFromMatrixPosition(rail.userData.base).y;
      return (this.railHoles[rail.userData.occ.part] ?? []).map((h) => {
        const p = new THREE.Vector3(h.x, 0, h.z).applyMatrix4(rail.userData.base);
        const t = new THREE.Vector3(Math.cos(h.tangent), 0, Math.sin(h.tangent)).applyMatrix4(rot);
        return { rail, x: p.x, z: p.z, y, r: h.r, halfWidth: part.size[1] / 2, tangent: Math.atan2(t.z, t.x) };
      });
    });
    for (let i = 0; i < holes.length; i++) {
      for (let j = i + 1; j < holes.length; j++) {
        const [a, b] = [holes[i], holes[j]];
        if (a.rail === b.rail || Math.hypot(a.x - b.x, a.z - b.z) > 1.5) continue;
        const [lo, hi] = a.y < b.y ? [a, b] : [b, a];
        this.pairs.push({ id: this.pairs.length, a: lo, b: hi, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, tangent: a.tangent });
      }
    }
    for (const m of this.meshes) {
      const top = m.userData.occ.top;
      if (!m.userData.occ.parent || !top.startsWith(cfg.assembly + ':')) continue;
      if (!this.crossAssemblies.has(top)) this.crossAssemblies.set(top, { top, meshes: [] });
      const asm = this.crossAssemblies.get(top);
      asm.meshes.push(m);
      if (m.userData.occ.part === cfg.tube) asm.tube = m;
    }
    for (const asm of this.crossAssemblies.values()) {
      const p = new THREE.Vector3().setFromMatrixPosition(asm.tube.userData.base);
      asm.pair = this.pairs.find((q) => Math.hypot(q.x - p.x, q.z - p.z) < 3) ?? null;
      asm.riders = asm.pair ? this.#onAxis(asm.pair) : [];
    }
  }

  // top-level fasteners whose position lies on a pair's bolt axis
  #onAxis(pair) {
    const margin = 80;
    return this.meshes.filter((m) => {
      if (m.userData.occ.parent || !/bolt|nut|washer/.test(m.userData.occ.part)) return false;
      const p = new THREE.Vector3().setFromMatrixPosition(m.userData.base);
      return Math.hypot(p.x - pair.x, p.z - pair.z) < 3 && p.y > pair.a.y - margin && p.y < pair.b.y + margin;
    });
  }

  // Which cross tube assembly (if any) a mesh belongs to, when moving is possible in this view
  movableTop(mesh) {
    if (this.mode !== 'assembly' || !mesh) return null;
    const top = mesh.userData.occ.top;
    return this.crossAssemblies?.has(top) && this.crossAssemblies.get(top).tube ? top : null;
  }

  get moving() {
    return !!this.move;
  }

  // pairs a cross tube can move to: not holding a bolt or another cross tube, and not blocked by a part
  #availablePairs(asm) {
    const others = [...this.crossAssemblies.values()].filter((o) => o !== asm);
    const own = new Set([...asm.meshes, ...asm.riders]);
    const solids = this.meshes.filter(
      (m) => !own.has(m) && !this.mechanism.crossTubes.rails.includes(m.userData.occ.part) && !/bolt|nut|washer/.test(m.userData.occ.part),
    );
    return this.pairs.filter((pair) => {
      if (pair === asm.pair) return true;
      if (others.some((o) => o.pair === pair)) return false;
      if (this.#onAxis(pair).some((m) => !own.has(m))) return false;
      return ![pair.a, pair.b].some((h) => {
        const p = new THREE.Vector3(h.x, h.y, h.z);
        return solids.some((m) => {
          if (!this.#baseBox(m).containsPoint(p)) return false;
          return pointInside(this.geometries[m.userData.occ.part], p.clone().applyMatrix4(m.userData.base.clone().invert()));
        });
      });
    });
  }

  startMove(top) {
    const asm = this.crossAssemblies?.get(top);
    if (!asm || this.mode !== 'assembly') return 0;
    this.cancelMove();
    const members = [...asm.meshes, ...asm.riders];
    this.move = {
      asm,
      members,
      from: asm.pair,
      pending: null,
      bases: new Map(members.map((m) => [m, m.userData.base.clone()])),
      riders: asm.riders,
      rear: this.fold ? new Set(this.fold.rear) : null,
      pairs: this.#availablePairs(asm),
    };
    this.selected = asm.tube;
    this.#buildMarkers();
    this.setPose(this.foldAngle, this.handleOffset);
    this.#paint();
    this.onMove?.('start', this.move);
    return this.move.pairs.length;
  }

  // Move the cross tube to a pair (shown straight away; Enter confirms)
  previewMove(pair) {
    const mv = this.move;
    if (!mv || !mv.pairs.includes(pair)) return;
    mv.pending = pair === mv.from ? null : pair;
    const H0 = mv.from ? new THREE.Vector2(mv.from.x, mv.from.z) : (() => {
      const p = new THREE.Vector3().setFromMatrixPosition(mv.bases.get(mv.asm.tube));
      return new THREE.Vector2(p.x, p.z);
    })();
    const shift = new THREE.Matrix4().makeTranslation(pair.x - H0.x, 0, pair.z - H0.y);
    const wrap = (a) => {
      a = ((a % Math.PI) + Math.PI) % Math.PI; // 0..π
      return a > Math.PI / 2 ? a - Math.PI : a;
    };
    const saddleKey = this.mechanism.crossTubes.saddle;
    const saddles = mv.asm.meshes.filter((m) => m.userData.occ.part === saddleKey);
    const turn = new Map(
      saddles.map((s) => {
        const yAxis = new THREE.Vector3().setFromMatrixColumn(mv.bases.get(s), 1);
        return [s, wrap(pair.tangent - Math.atan2(yAxis.z, yAxis.x))];
      }),
    );
    const yOf = (m) => new THREE.Vector3().setFromMatrixPosition(mv.bases.get(m)).y;
    const nearestSaddle = (m) => saddles.reduce((best, s) => (!best || Math.abs(yOf(s) - yOf(m)) < Math.abs(yOf(best) - yOf(m)) ? s : best), null);
    for (const m of mv.members) {
      let angle = 0;
      if (turn.has(m)) angle = turn.get(m);
      else if (mv.asm.meshes.includes(m) && m !== mv.asm.tube && nearestSaddle(m)) angle = turn.get(nearestSaddle(m));
      const t = shift.clone().multiply(this.#rotXZ(angle, H0));
      m.userData.base.multiplyMatrices(t, mv.bases.get(m));
    }
    if (this.fold) {
      const rear = this.fold.rear.has(pair.a.rail);
      for (const m of mv.members) rear ? this.fold.rear.add(m) : this.fold.rear.delete(m);
    }
    this.setPose(this.foldAngle, this.handleOffset);
    this.#styleMarkers();
    this.onMove?.('pending', mv);
  }

  confirmMove() {
    const mv = this.move;
    if (!mv) return false;
    const to = mv.pending ?? mv.from;
    mv.asm.pair = to;
    mv.asm.riders = mv.riders;
    this.move = null;
    this.#clearMarkers();
    this.#paint();
    this.onMove?.('end', mv);
    return true;
  }

  cancelMove() {
    const mv = this.move;
    if (!mv) return false;
    for (const [m, base] of mv.bases) m.userData.base.copy(base);
    if (this.fold && mv.rear) this.fold.rear = mv.rear;
    this.move = null;
    this.#clearMarkers();
    this.setPose(this.foldAngle, this.handleOffset);
    this.#paint();
    this.onMove?.('end', mv);
    return true;
  }

  #buildMarkers() {
    this.#clearMarkers();
    const group = new THREE.Group();
    group.matrixAutoUpdate = false;
    const tubeR = Math.min(...this.manifest.parts.find((p) => p.key === this.mechanism.crossTubes.tube).size) / 2;
    this.markerMats = {
      // free pairs are orange; the pair under the pointer turns blue
      ring: new THREE.MeshBasicMaterial({ color: 0xff7a1a }),
      ringHot: new THREE.MeshBasicMaterial({ color: 0x3d5bd9 }),
      ringCurrent: new THREE.MeshBasicMaterial({ color: 0x9a978f }),
      span: new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: 0.22, depthWrite: false }),
      spanHot: new THREE.MeshBasicMaterial({ color: 0x3d5bd9, transparent: true, opacity: 0.45, depthWrite: false }),
    };
    for (const pair of this.move.pairs) {
      const g = new THREE.Group();
      g.matrixAutoUpdate = false;
      g.userData.pair = pair;
      const rings = [];
      for (const h of [pair.a, pair.b]) {
        for (const side of [-1, 1]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(h.r + 2.2, 1.3, 8, 40), this.markerMats.ring);
          ring.rotation.x = Math.PI / 2;
          ring.position.set(h.x, h.y + side * (h.halfWidth + 0.6), h.z);
          ring.userData.pair = pair;
          rings.push(ring);
          g.add(ring);
        }
      }
      const inner0 = pair.a.y + pair.a.halfWidth, inner1 = pair.b.y - pair.b.halfWidth;
      const span = new THREE.Mesh(new THREE.CylinderGeometry(tubeR, tubeR, inner1 - inner0, 24), this.markerMats.span);
      span.position.set(pair.x, (inner0 + inner1) / 2, pair.z);
      span.userData.pair = pair;
      g.add(span);
      g.userData.rings = rings;
      g.userData.span = span;
      group.add(g);
    }
    this.markers = group;
    this.root.add(group);
    this.#styleMarkers();
  }

  #clearMarkers() {
    if (!this.markers) return;
    this.markers.traverse((o) => o.geometry?.dispose());
    this.root.remove(this.markers);
    this.markers = null;
    this.hotPair = null;
  }

  // markers follow the rail they are drilled in (the rear rails swing when folding)
  #updateMarkers() {
    if (!this.markers) return;
    for (const g of this.markers.children) {
      const rail = g.userData.pair.a.rail;
      g.matrix.copy(rail.matrix).multiply(rail.userData.base.clone().invert());
    }
  }

  #styleMarkers() {
    if (!this.markers) return;
    const mv = this.move;
    const at = mv.pending ?? mv.from;
    for (const g of this.markers.children) {
      const pair = g.userData.pair;
      const hot = pair === this.hotPair;
      const here = pair === at;
      for (const r of g.userData.rings) r.material = hot ? this.markerMats.ringHot : here ? this.markerMats.ringCurrent : this.markerMats.ring;
      g.userData.span.material = hot ? this.markerMats.spanHot : this.markerMats.span;
      g.userData.span.visible = !here; // the tube itself is there
    }
  }

  #pickPair(e) {
    if (!this.markers) return null;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = [];
    this.markers.traverse((o) => o.isMesh && o.visible && targets.push(o));
    return this.raycaster.intersectObjects(targets, false)[0]?.object.userData.pair ?? null;
  }

  #hoverPair(pair) {
    if (this.hotPair === pair) return;
    this.hotPair = pair;
    this.renderer.domElement.style.cursor = pair ? 'pointer' : '';
    this.#styleMarkers();
  }

  // Pin an HTML element just past one end of a cross tube, clear of the side tube and bolt head.
  // It follows folding and moves, and sits at whichever end of the tube is further left on screen
  // (pushed out to the left), away from the colour and slider panels on the right.
  pinToAssembly(el, top) {
    this.unpin();
    const asm = this.crossAssemblies?.get(top);
    if (!asm?.tube) return;
    const geo = asm.tube.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    this.pin = new CSS2DObject(el);
    this.pin.userData.reach = geo.boundingBox.max.x + 45;
    asm.tube.add(this.pin);
    this.#placePin();
  }

  #placePin() {
    const pin = this.pin;
    if (!pin?.parent) return;
    const reach = pin.userData.reach;
    const tube = pin.parent;
    tube.updateWorldMatrix(true, false);
    const screenX = (x) => new THREE.Vector3(x, 0, 0).applyMatrix4(tube.matrixWorld).project(this.camera).x;
    const side = screenX(reach) <= screenX(-reach) ? 1 : -1; // the end further left, away from the panels
    pin.position.set(side * reach, 0, 0);
    pin.updateMatrixWorld(true);
    pin.element.classList.add('pin-left'); // the chosen end is always the left one on screen
  }

  unpin() {
    if (!this.pin) return;
    this.pin.element.remove();
    this.pin.parent?.remove(this.pin);
    this.pin = null;
  }

  // ---- helpers -------------------------------------------------------------
  #baseBox(m) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    return m.geometry.boundingBox.clone().applyMatrix4(m.userData.base);
  }

  #boxOf(meshes) {
    this.root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    for (const m of meshes) box.union(new THREE.Box3().setFromObject(m));
    return box;
  }

  // Where the camera should sit to frame these meshes from direction dir, fitting them in the
  // space between the floating cards. Returns the pose without moving the camera.
  #computeFrame(box, dir, meshes = []) {
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const radius = size.length() / 2 || 50;
    const view = dir.clone().normalize();
    let dist = (radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 0.95;
    const { clientWidth: w } = this.container;
    if (w && (this.inset?.left || this.inset?.right)) {
      // back off (or come closer) until the meshes fit beside the cards
      const cam = this.camera.clone();
      cam.position.copy(centre).add(view.clone().multiplyScalar(dist));
      cam.up.copy(this.camera.up);
      cam.lookAt(centre);
      cam.updateMatrixWorld(true);
      cam.updateProjectionMatrix();
      const c = centre.clone().project(cam);
      let sx = 0, sy = 0;
      const p = new THREE.Vector3();
      for (const m of meshes) {
        const pos = m.geometry?.attributes.position;
        if (!pos) continue;
        m.updateWorldMatrix(true, false);
        for (let i = 0; i < pos.count; i += 7) {
          p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).project(cam);
          sx = Math.max(sx, Math.abs(p.x - c.x));
          sy = Math.max(sy, Math.abs(p.y - c.y));
        }
      }
      const freeHalf = this.#freeWidth(w) / w; // half-width of the free area, in screen units
      dist *= Math.max(sx / (freeHalf * 0.9), sy / 0.9, 0.6);
    }
    return {
      target: centre,
      position: centre.clone().add(view.multiplyScalar(dist)),
      near: dist / 100,
      far: dist * 20,
      minDistance: radius * 0.3,
      maxDistance: dist * 4,
    };
  }

  #applyFrame(f) {
    this.controls.target.copy(f.target);
    this.camera.position.copy(f.position);
    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = f.minDistance;
    this.controls.maxDistance = f.maxDistance;
    this.controls.update();
  }

  #addFloor() {
    const box = this.#boxOf(this.meshes);
    const size = box.getSize(new THREE.Vector3());
    const grid = new THREE.GridHelper(Math.ceil(Math.max(size.x, size.y) * 2 / 100) * 100, 24, 0xc9c6bf, 0xe2dfd8);
    grid.rotation.x = Math.PI / 2;
    const c = box.getCenter(new THREE.Vector3());
    grid.position.set(c.x, c.y, -0.5);
    this.overlay.add(grid);
  }

  // Box in the part's own axes, attached to the part so it sits where the part sits
  #dimensionBox(mesh) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    const helper = new THREE.Box3Helper(box.clone(), 0x9b978e);
    mesh.add(helper);
    this.partDecor = [helper];
    const s = box.getSize(new THREE.Vector3());
    const { min, max } = box;
    const label = (text, x, y, z) => {
      const div = document.createElement('div');
      div.className = 'dim-label';
      div.textContent = text;
      const obj = new CSS2DObject(div);
      obj.position.set(x, y, z);
      mesh.add(obj);
      this.partDecor.push(obj);
    };
    label(fmtMM(s.x), (min.x + max.x) / 2, min.y, min.z);
    label(fmtMM(s.y), max.x, (min.y + max.y) / 2, min.z);
    label(fmtMM(s.z), max.x, min.y, (min.z + max.z) / 2);
  }

  #clearOverlay() {
    for (const obj of this.partDecor ?? []) {
      obj.element?.remove();
      obj.parent?.remove(obj);
    }
    this.partDecor = [];
    for (const child of [...this.overlay.children]) {
      child.element?.remove();
      this.overlay.remove(child);
    }
  }

  // ---- selection outline -------------------------------------------------------
  // Selected parts are drawn into a mask (with their depth), and every solid part is drawn into a
  // depth buffer. A solid line is then painted over the normal render wherever a pixel is outside
  // the mask but within the line width of it, and nothing in the scene is in front of the part there.
  #setupGlow() {
    const vertexShader = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    const depthTarget = () => {
      const t = new THREE.WebGLRenderTarget(1, 1);
      t.depthTexture = new THREE.DepthTexture(1, 1);
      return t;
    };
    this.glow = {
      mask: depthTarget(),
      solid: depthTarget(),
      texel: new THREE.Vector2(),
      white: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      quad: new FullScreenQuad(),
      composite: new THREE.ShaderMaterial({
        uniforms: {
          mask: { value: null },
          maskDepth: { value: null },
          sceneDepth: { value: null },
          near: { value: 1 },
          far: { value: 1000 },
          texel: { value: new THREE.Vector2() },
          width: { value: 2.5 }, // line width in screen pixels (set per outline in #renderGlow)
          opacity: { value: 1 },
          color: { value: new THREE.Color(0x3d5bd9) },
        },
        vertexShader,
        fragmentShader: `
          #include <packing>
          uniform sampler2D mask; uniform sampler2D maskDepth; uniform sampler2D sceneDepth;
          uniform float near; uniform float far;
          uniform vec2 texel; uniform float width; uniform vec3 color; uniform float opacity; varying vec2 vUv;
          float distanceAt(sampler2D t, vec2 uv) {
            return -perspectiveDepthToViewZ(texture2D(t, uv).x, near, far);
          }
          void main() {
            float inside = texture2D(mask, vUv).r;
            float near_ = 0.0;
            float partDist = 1e9; // distance to the selected part at the pixels that light this one
            for (int i = 0; i < 16; i++) {
              float a = float(i) * 0.3926991;
              vec2 d = vec2(cos(a), sin(a)) * texel;
              for (int k = 1; k <= 2; k++) {
                vec2 uv = vUv + d * width * float(k) * 0.5;
                float m = texture2D(mask, uv).r;
                if (m > 0.5) partDist = min(partDist, distanceAt(maskDepth, uv));
                near_ = max(near_, m);
              }
            }
            float line = clamp(near_ - inside, 0.0, 1.0);
            // hide the line where another part is in front of the selected one (3 mm grace for touching parts)
            float sceneDist = texture2D(sceneDepth, vUv).x >= 1.0 ? 1e9 : distanceAt(sceneDepth, vUv);
            if (sceneDist < partDist - 3.0) line = 0.0;
            gl_FragColor = vec4(color, line * opacity);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    };
  }

  #renderGlow() {
    const r = this.renderer, g = this.glow;
    const clear = r.getClearColor(new THREE.Color()), clearAlpha = r.getClearAlpha();
    const cameraLayers = this.camera.layers.mask;
    const autoClear = r.autoClear;
    const drawInto = (target, layer) => {
      this.scene.overrideMaterial = g.white;
      this.camera.layers.set(layer);
      r.setClearColor(0x000000, 0);
      r.setRenderTarget(target);
      r.clear();
      r.render(this.scene, this.camera);
      this.scene.overrideMaterial = null;
      this.camera.layers.mask = cameraLayers;
    };
    // depth of every solid part, so the outlines can go behind things
    drawInto(g.solid, SOLID_LAYER);
    const u = g.composite.uniforms;
    u.maskDepth.value = g.mask.depthTexture;
    u.sceneDepth.value = g.solid.depthTexture;
    u.near.value = this.camera.near;
    u.far.value = this.camera.far;
    u.texel.value.copy(g.texel);
    u.mask.value = g.mask.texture;
    g.quad.material = g.composite;
    // hovered parts: a lighter, thinner line; selected parts: the full line
    for (const [targets, layer, width, opacity] of [
      [this.hoverTargets, HOVER_LAYER, 2, 0.55],
      [this.glowTargets, GLOW_LAYER, 2.5, 1],
    ]) {
      if (!targets?.length) continue;
      drawInto(g.mask, layer);
      r.setRenderTarget(null);
      r.setClearColor(clear, clearAlpha);
      u.width.value = width;
      u.opacity.value = opacity;
      r.autoClear = false;
      g.quad.render(r);
      r.autoClear = autoClear;
    }
    r.setRenderTarget(null);
    r.setClearColor(clear, clearAlpha);
  }

  // Centre the model in the space between the floating cards on the left and right
  setInsets(left = 0, right = 0) {
    this.inset = { left, right };
    this.#applyInset();
  }

  #freeWidth(w) {
    const { left = 0, right = 0 } = this.inset ?? {};
    return Math.max(w - left - right, w * 0.3);
  }

  #applyInset() {
    const { clientWidth: w, clientHeight: h } = this.container;
    const { left = 0, right = 0 } = this.inset ?? {};
    const shift = (left - right) / 2; // positive moves the picture right
    if (w && h && shift) this.camera.setViewOffset(w, h, -shift, 0, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  #resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.#applyInset();
    const pr = this.renderer.getPixelRatio();
    const gw = Math.max(1, Math.round(w * pr)), gh = Math.max(1, Math.round(h * pr));
    this.glow.mask.setSize(gw, gh);
    this.glow.solid.setSize(gw, gh);
    this.glow.texel.set(pr / gw, pr / gh); // one CSS pixel, so the line width is in CSS pixels
  }
}

export function fmtMM(mm) {
  return `${mm.toFixed(mm < 100 ? 1 : 0)} mm`;
}
