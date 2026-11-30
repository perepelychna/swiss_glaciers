// Full-bleed orthographic Three.js stage: instanced cube piles on a 0 m³ waterline.
// All piles are laid out along the camera's horizontal axis, so the world plane y = 0
// projects to one horizontal screen line (the equilibrium waterline).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { pileExtent, pileSlots } from './pile.js';

export const viewDir = new THREE.Vector3(0.515, 0.44, 0.736).normalize();
export const viewRight = new THREE.Vector3(viewDir.z, 0, -viewDir.x).normalize();
export const viewUp = new THREE.Vector3().crossVectors(viewDir, viewRight).normalize();
const horizontalBack = new THREE.Vector3(viewDir.x, 0, viewDir.z).normalize();

const gap = 1.045; // slot spacing relative to cube edge

const hex = value => new THREE.Vector3(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);

export const palettes = {
  urban: { top: 0x1e3a8a, left: 0x1e40af, right: 0x172554, edge: 0x60a5fa, opacity: 1, edgeWidth: 0.07 },
  ice: { top: 0xffffff, left: 0xe0f2fe, right: 0x94a3b8, edge: 0xffffff, opacity: 1, edgeWidth: 0.07 },
  melt: { top: 0x38bdf8, left: 0x0ea5e9, right: 0x0284c7, edge: 0xbae6fd, opacity: 0.8, edgeWidth: 0.08 },
  building: { top: 0x1e3a8a, left: 0x172554, right: 0x0f1d45, edge: 0x60a5fa, opacity: 0.55, edgeWidth: 0.02, windows: 1 },
};

const vertexShader = /* glsl */`
  attribute float face;
  attribute float aAlpha;
  varying vec2 vUv;
  varying float vFace;
  varying float vAlpha;
  void main() {
    vUv = uv;
    vFace = face;
    vAlpha = aAlpha;
    vec4 p = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      p = instanceMatrix * p;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * p;
  }
`;

const fragmentShader = /* glsl */`
  uniform vec3 cTop;
  uniform vec3 cLeft;
  uniform vec3 cRight;
  uniform vec3 cEdge;
  uniform float uOpacity;
  uniform float highlight;
  uniform float dim;
  uniform float edgeWidth;
  uniform float windows;
  varying vec2 vUv;
  varying float vFace;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.01) discard;
    vec3 c = vFace < 0.5 ? cTop : (vFace < 1.5 ? cLeft : cRight);
    float e = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
    float edge = 1.0 - smoothstep(edgeWidth * 0.35, edgeWidth, e);
    if (windows > 0.5 && vFace > 0.5) {
      float wx = fract(vUv.x * 5.0);
      if (wx > 0.3 && wx < 0.7 && vUv.y > 0.3 && vUv.y < 0.72) c = mix(c, cEdge, 0.45);
    }
    c = mix(c, cEdge, edge * 0.9);
    c = mix(c, cEdge, highlight * 0.28) + highlight * 0.08;
    c *= 1.0 - dim * 0.55;
    gl_FragColor = vec4(c, uOpacity * (1.0 - dim * 0.4) * vAlpha);
  }
`;

function cubeGeometry() {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  // BoxGeometry face order: +x, −x, +y, −y, +z, −z (4 vertices each).
  // +x faces screen-right, +z faces screen-left, ±y are tops.
  const codes = [2, 2, 0, 0, 1, 1];
  const face = new Float32Array(24);
  codes.forEach((code, index) => face.fill(code, index * 4, index * 4 + 4));
  geometry.setAttribute('face', new THREE.BufferAttribute(face, 1));
  return geometry;
}

function cubeMaterial(kind) {
  const p = palettes[kind];
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    transparent: true, // per-cube fade (melt drops, split reveal); cubes never change shape
    depthWrite: true,
    uniforms: {
      cTop: { value: hex(p.top) },
      cLeft: { value: hex(p.left) },
      cRight: { value: hex(p.right) },
      cEdge: { value: hex(p.edge) },
      uOpacity: { value: p.opacity },
      highlight: { value: 0 },
      dim: { value: 0 },
      edgeWidth: { value: p.edgeWidth },
      windows: { value: p.windows ?? 0 },
    },
  });
}

const sharedGeometry = cubeGeometry();
let glowTexture = null;
function contactGlowTexture() {
  if (glowTexture) return glowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(125, 211, 252, 0.9)');
  g.addColorStop(0.45, 'rgba(56, 189, 248, 0.35)');
  g.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(canvas);
  return glowTexture;
}
// Plain (non-instanced) cube for the building floors: aAlpha fixed at 1 per vertex.
const solidGeometry = sharedGeometry.clone();
solidGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(24).fill(1), 1));
const shapeOf = (kind, dir) => (kind === 'melt' && dir < 0 ? 'cascade' : kind === 'ice' ? 'peak' : 'mound');
const ease = t => 1 - (1 - t) ** 3;
const approach = (value, target, rate, dt) => target + (value - target) * Math.exp(-rate * dt);

class Pile {
  constructor(stage, id, kind) {
    this.stage = stage;
    this.id = id;
    this.kind = kind;
    this.material = cubeMaterial(kind);
    this.capacity = 0;
    this.mesh = null;
    this.progress = new Float32Array(0);
    this.slots = [];
    this.count = 0;
    this.length = 0;
    this.edge = 1;
    this.edgeTarget = 1;
    this.u = 0;
    this.uTarget = 0;
    this.dir = 1;
    this.depth = 0;
    this.clock = 0;
    this.growFrom = 0;
    this.interactive = false;
    this.data = null;
    this.highlight = 0;
    this.highlightTarget = 0;
    this.dim = 0;
    this.dimTarget = 0;
    this.dirty = true;
    this.split = 1;
    this.ripples = null;
    this.shape = null;
    this.drip = true;
    this.ensure(64);
  }

  ensure(n) {
    if (n <= this.capacity) return;
    const capacity = 2 ** Math.ceil(Math.log2(Math.max(64, n)));
    // Own geometry per pile so each cube can carry its own opacity (aAlpha).
    const geometry = sharedGeometry.clone();
    const alpha = new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1);
    alpha.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aAlpha', alpha);
    const mesh = new THREE.InstancedMesh(geometry, this.material, capacity);
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.userData.pile = this;
    if (this.mesh) { this.stage.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    this.stage.scene.add(mesh);
    const progress = new Float32Array(capacity);
    progress.set(this.progress.subarray(0, Math.min(this.progress.length, capacity)));
    this.progress = progress;
    this.mesh = mesh;
    this.capacity = capacity;
  }

  setTarget(spec, instant) {
    const count = spec.count ?? 0;
    if (count !== this.count) {
      this.growFrom = Math.min(this.count, count);
      this.clock = 0;
    }
    this.count = count;
    if (spec.edge) this.edgeTarget = spec.edge;
    if (spec.u != null) this.uTarget = spec.u;
    if (spec.dir) this.dir = spec.dir;
    const shape = spec.shape ?? shapeOf(this.kind, this.dir);
    if (shape !== this.shape) { this.shape = shape; this.slots = []; this.dirty = true; }
    this.drip = spec.drip !== false;
    this.depth = spec.depth ?? 0;
    this.interactive = Boolean(spec.interactive);
    this.data = spec.data ?? null;
    this.dimTarget = spec.dim ? 1 : 0;
    this.ensure(Math.max(count, this.length));
    if (!this.length && count) { this.edge = this.edgeTarget; this.u = this.uTarget; }
    if (instant) {
      this.edge = this.edgeTarget;
      this.u = this.uTarget;
      this.progress.fill(0, count);
      this.progress.fill(1, 0, count);
      this.dim = this.dimTarget;
    }
    this.length = Math.max(this.length, count);
    if (this.slots.length < this.length) this.slots = pileSlots(this.length, this.shape ?? shapeOf(this.kind, this.dir));
    this.dirty = true;
  }

  update(dt, time, reduced) {
    const { progress } = this;
    let changed = this.dirty;
    this.clock += dt;
    const edge = reduced ? this.edgeTarget : approach(this.edge, this.edgeTarget, 6, dt);
    const u = reduced ? this.uTarget : approach(this.u, this.uTarget, 5, dt);
    if (Math.abs(edge - this.edge) > 1e-9 || Math.abs(u - this.u) > 1e-9) changed = true;
    this.edge = Math.abs(edge - this.edgeTarget) < this.edgeTarget * 1e-4 ? this.edgeTarget : edge;
    this.u = Math.abs(u - this.uTarget) < this.edgeTarget * 1e-3 ? this.uTarget : u;
    const highlight = approach(this.highlight, this.highlightTarget, 10, dt);
    const dim = reduced ? this.dimTarget : approach(this.dim, this.dimTarget, 6, dt);
    this.highlight = highlight; this.dim = dim;
    this.material.uniforms.highlight.value = highlight;
    this.material.uniforms.dim.value = dim;

    const span = Math.max(1, this.count - this.growFrom);
    const spread = Math.min(0.9, 0.25 + span * 0.004);
    for (let i = 0; i < this.length; i++) {
      const p = progress[i];
      if (i < this.count) {
        if (p >= 1) continue;
        if (reduced) { progress[i] = 1; changed = true; continue; }
        const rank = i < this.growFrom ? 0 : (i - this.growFrom) / span;
        if (this.clock >= rank * spread) { progress[i] = Math.min(1, p + dt / 0.38); changed = true; }
      } else if (p > 0) {
        progress[i] = reduced ? 0 : Math.max(0, p - dt / 0.28);
        changed = true;
      }
    }
    while (this.length > this.count && progress[this.length - 1] <= 0) this.length--;

    const drip = this.drip && this.kind === 'melt' && this.dir < 0 && this.count > 3;
    this.updateRipples(time, reduced, drip, this.count > 0 && this.kind !== 'building');
    if (!changed && !drip) return;
    this.dirty = false;
    this.write(time, reduced, drip);
  }

  setSplit(value) {
    if (Math.abs(value - this.split) > 1e-4) { this.split = value; this.dirty = true; }
  }

  // Glowing rings where the meltwater pierces the 0 m³ plane.
  updateRipples(time, reduced, active, contact) {
    if (!this.ripples && !contact) return;
    if (!this.glow) {
      this.glow = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: contactGlowTexture(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.glow.renderOrder = 6;
      this.stage.scene.add(this.glow);
    }
    if (!this.ripples) {
      this.ripples = [0, 1].map(() => {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.92, 1, 64).rotateX(-Math.PI / 2),
          new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
        );
        ring.renderOrder = 6;
        this.stage.scene.add(ring);
        return ring;
      });
    }
    const e = pileExtent(Math.max(1, this.count), this.shape ?? shapeOf(this.kind, this.dir));
    const radius = (Math.max(e.maxX - e.minX, e.maxZ - e.minZ) / 2 + 1) * this.edge * gap;
    const base = viewRight.clone().multiplyScalar(this.u).addScaledVector(horizontalBack, -this.depth);
    // Soft luminous glow where the pile meets the 0 m³ plane.
    this.glow.visible = contact;
    if (contact) {
      this.glow.scale.set(radius * 1.5, 1, radius * 1.5);
      this.glow.position.set(base.x, 0.001 * this.edge, base.z);
      this.glow.material.opacity = 0.45 * this.split * Math.min(1, this.progress[0] || 0) * (1 - this.dim * 0.7);
    }
    this.ripples.forEach((ring, k) => {
      ring.visible = active;
      if (!active) return;
      const phase = reduced ? 0.35 + k * 0.3 : (time * 0.32 + k * 0.5) % 1;
      const r = radius * (0.7 + 1.5 * phase);
      ring.scale.set(r, 1, r);
      ring.position.set(base.x, 0.002 * this.edge, base.z);
      ring.material.opacity = (reduced ? 0.22 : 0.55 * (1 - phase) ** 1.5) * this.split * (1 - this.dim * 0.7);
    });
  }

  write(time, reduced, drip) {
    const array = this.mesh.instanceMatrix.array;
    const sp = this.edge * gap;
    const size = this.edge;
    const base = viewRight.clone().multiplyScalar(this.u).addScaledVector(horizontalBack, -this.depth);
    const dripCount = drip ? Math.min(10, Math.max(1, Math.round(this.count * 0.04))) : 0;
    const split = this.split;
    const alpha = this.mesh.geometry.getAttribute('aAlpha');
    let maxLayer = 1;
    if (split < 1) for (let i = 0; i < this.count; i++) maxLayer = Math.max(maxLayer, this.slots[i].y + 1);
    for (let i = 0; i < this.length; i++) {
      const slot = this.slots[i];
      const p = ease(Math.max(0, Math.min(1, this.progress[i])));
      // Every cube stays a rigid, uniform unit cube: only position and opacity ever change.
      const s = Math.max(p, 1e-4) * size;
      const sy = s, sxz = s;
      let y = (slot.y + 0.5) * sp * this.dir + (1 - p) * sp * 3;
      let a = 1;
      if (split < 1) {
        // Split reveal: layers emerge from the 0 m³ plane outward (ice up, melt down).
        const f = slot.y / maxLayer;
        const r = Math.max(0, Math.min(1, (split - f) * 5));
        a *= r;
        y -= (1 - r) * sp * 1.2 * this.dir;
      }
      if (i >= this.count - dripCount && i < this.count) {
        // Lowest meltwater cubes detach as intact cubes, sink and fade out, then return.
        const phase = reduced ? 0.25 : (time * 0.22 + i * 0.618) % 1;
        y -= sp * (0.2 + 2.6 * phase) * split;
        a *= reduced ? 0.8 : Math.max(0, 1 - phase) * (phase < 0.08 ? phase / 0.08 : 1);
      }
      alpha.array[i] = a;
      const o = i * 16;
      array[o] = sxz; array[o + 1] = 0; array[o + 2] = 0; array[o + 3] = 0;
      array[o + 4] = 0; array[o + 5] = sy; array[o + 6] = 0; array[o + 7] = 0;
      array[o + 8] = 0; array[o + 9] = 0; array[o + 10] = sxz; array[o + 11] = 0;
      array[o + 12] = base.x + slot.x * sp; array[o + 13] = y; array[o + 14] = base.z + slot.z * sp; array[o + 15] = 1;
    }
    this.mesh.count = this.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    alpha.needsUpdate = true;
    this.mesh.boundingSphere = null;
    this.mesh.boundingBox = null;
  }

  // Bounds in view coordinates (along viewRight, along viewUp) for framing.
}

// Bounds in view coordinates (along viewRight, along viewUp) for framing.
export function pileBounds({ kind, count, edge, u = 0, dir = 1, depth = 0, shape = null, drip = true }) {
  if (!count) return null;
  const e = pileExtent(count, shape ?? shapeOf(kind, dir));
  const sp = edge * gap;
  const xs = [(e.minX - 0.5) * sp, (e.maxX + 0.5) * sp];
  const zs = [(e.minZ - 0.5) * sp, (e.maxZ + 0.5) * sp];
  const extra = drip !== false && kind === 'melt' && dir < 0 ? sp * 3.5 : 0;
  const ys = dir > 0 ? [0, e.height * sp] : [-(e.height * sp + extra), 0];
  return boxBounds(viewRight.clone().multiplyScalar(u).addScaledVector(horizontalBack, -depth), xs, ys, zs);
}

function boxBounds(origin, xs, ys, zs) {
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
  const v = new THREE.Vector3();
  for (const x of xs) for (const y of ys) for (const z of zs) {
    v.set(origin.x + x, origin.y + y, origin.z + z);
    const a = v.dot(viewRight), c = v.dot(viewUp);
    l = Math.min(l, a); r = Math.max(r, a); b = Math.min(b, c); t = Math.max(t, c);
  }
  return { l, r, b, t };
}

function union(list) {
  const valid = list.filter(Boolean);
  if (!valid.length) return null;
  return valid.reduce((a, c) => ({ l: Math.min(a.l, c.l), r: Math.max(a.r, c.r), b: Math.min(a.b, c.b), t: Math.max(a.t, c.t) }));
}

function makePerson(renderer) {
  // Classic user silhouette: an arch torso (width ≈ height) with straight rounded sides and a
  // flat base, a proportional sphere head and a clear neck gap. Satin, not gloss, so it sits
  // with the matte cubes. Icon units, then scaled to a 1.75 m resident.
  const material = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.48, metalness: 0.08, emissive: 0x0a1f52, emissiveIntensity: 0.25 });
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    material.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    material.envMapIntensity = 0.35;
    pmrem.dispose();
  } catch { /* lights alone still shade it */ }

  const R = 0.5;          // torso half-width
  const shoulder = 0.48;  // height where the sides start to round over
  const top = 1.0;        // torso height = torso width
  const profile = [new THREE.Vector2(0, 0), new THREE.Vector2(R * 0.97, 0), new THREE.Vector2(R, 0.03)];
  for (let i = 1; i <= 6; i++) profile.push(new THREE.Vector2(R, 0.03 + (shoulder - 0.03) * (i / 6)));
  for (let i = 1; i <= 28; i++) {
    const a = (i / 28) * Math.PI / 2;
    const k = 2.2; // gently squared arch: rounded shoulders, not a dome
    profile.push(new THREE.Vector2(R * Math.cos(a) ** (2 / k), shoulder + (top - shoulder) * Math.sin(a) ** (2 / k)));
  }
  profile.push(new THREE.Vector2(0, top));
  const torso = new THREE.Mesh(new THREE.LatheGeometry(profile, 64), material);
  const headR = 0.3;
  const head = new THREE.Mesh(new THREE.SphereGeometry(headR, 40, 28), material);
  head.position.y = top + 0.07 + headR; // 7 cm neck gap
  const figure = new THREE.Group();
  figure.add(torso, head);
  figure.scale.setScalar(1.75 / (head.position.y + headR));

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, 'rgba(0,0,0,0.6)');
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false }),
  );
  shadow.scale.set(1.9, 1, 1.9);
  shadow.position.set(-0.15, 0.003, -0.1);
  shadow.renderOrder = 2;
  const group = new THREE.Group();
  group.add(shadow, figure);
  return group;
}

function makeEquilibrium() {
  // The 0 m³ datum as a true y = 0 plane: a world-aligned grid (same axes as the cube edges)
  // that fades smoothly to nothing toward the edges of the view. No border, no screen line.
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
    side: THREE.DoubleSide,
    uniforms: {
      uCentre: { value: new THREE.Vector2() },
      uHalf: { value: 1 },
      uStep: { value: 1 },
      uMix: { value: 0 },
      uRight: { value: new THREE.Vector2(viewRight.x, viewRight.z) },
      uBack: { value: new THREE.Vector2(horizontalBack.x, horizontalBack.z) },
      uColor: { value: new THREE.Color(0x67e8f9) },
      uOpacity: { value: 1 },
      uGlass: { value: 0.5 },
    },
    vertexShader: /* glsl */`
      varying vec2 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */`
      uniform vec2 uCentre;
      uniform float uHalf;
      uniform float uStep;
      uniform float uMix;
      uniform vec2 uRight;
      uniform vec2 uBack;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGlass;
      varying vec2 vWorld;
      float grid(float s) {
        vec2 c = vWorld / s;
        vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        vec2 q = (vWorld - uCentre) / uHalf;
        float r = max(abs(q.x), abs(q.y));
        float lines = max(grid(uStep * 2.0), grid(uStep) * (1.0 - uMix));
        float across = abs(dot(vWorld - uCentre, uRight)) / uHalf;
        float d = dot(vWorld - uCentre, uBack);
        // Infinite-feeling grid: a smooth elliptical fade toward the viewport edges, no border, no line.
        vec2 v = vec2(dot(vWorld - uCentre, uRight) / (uHalf * 1.05), dot(vWorld - uCentre, uBack) / (uHalf * 0.62));
        float fade = 1.0 - smoothstep(0.15, 1.0, length(v));
        float alpha = fade * (0.05 + 0.3 * lines);
        vec3 colour = uColor;
        gl_FragColor = vec4(colour, alpha * uOpacity);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material);
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return mesh;
}

function makeValley() {
  // Decorative wireframe ridge (not data). Unit width 2 (−1…1), unit height 1.
  const ridge = [];
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const s = -1 + (2 * i) / n;
    const envelope = Math.max(0, 1 - s * s) ** 0.55;
    const h = envelope * (0.6 + 0.22 * Math.sin(s * 7.3 + 1.1) + 0.12 * Math.sin(s * 19 + 2.4) + 0.06 * Math.sin(s * 41));
    ridge.push([s, Math.max(0, h)]);
  }
  const points = [];
  const push = (a, b) => points.push(new THREE.Vector3(a[0], a[1], 0), new THREE.Vector3(b[0], b[1], 0));
  for (let i = 0; i < n; i++) push(ridge[i], ridge[i + 1]);
  for (let i = 2; i < n - 1; i += 3) {
    const [s, h] = ridge[i];
    push([s, h], [s + 0.09, h * 0.45]);
    push([s + 0.09, h * 0.45], [s - 0.02, 0]);
    push([s, h], [s - 0.07, h * 0.55]);
  }
  for (const f of [0.33, 0.62]) {
    for (let i = 0; i < n; i++) {
      const a = ridge[i], b = ridge[i + 1];
      if (a[1] > f * 0.9 && b[1] > f * 0.9) push([a[0], a[1] * f], [b[0], b[1] * f]);
    }
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0, depthWrite: false });
  return new THREE.LineSegments(geometry, material);
}

export function createStage(host, { reducedMotion = () => false } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-hidden', 'true');

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  camera.up.copy(viewUp);
  const stage = { scene, camera, renderer };

  const piles = new Map();
  const pile = (id, kind) => {
    if (!piles.has(id)) piles.set(id, new Pile(stage, id, kind));
    return piles.get(id);
  };

  // Person (chapter 01), true scale in metres.
  const person = makePerson(renderer);
  person.scale.setScalar(1e-4);
  scene.add(person);
  const personState = { scale: 0, target: 0, u: 0 };

  // Building (chapter 02): one slab per floor.
  const floorMaterial = cubeMaterial('building');
  const floors = [];
  const building = new THREE.Group();
  scene.add(building);
  const buildingState = { floors: 0, u: 0, uTarget: 0, width: 14, depth: 10, height: 3 };
  for (let i = 0; i < 8; i++) {
    const mesh = new THREE.Mesh(solidGeometry, floorMaterial);
    mesh.userData.progress = 0;
    mesh.visible = false;
    building.add(mesh);
    floors.push(mesh);
  }

  const valley = makeValley();
  scene.add(valley);

  const equilibrium = makeEquilibrium();
  scene.add(equilibrium);
  scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x0b1220, 1.1));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(0.25, 1, 0.6);
  scene.add(sun);
  // Cool rim light from behind so the highlight arcs across the dome and head.
  const rim = new THREE.DirectionalLight(0x9bd7ff, 1.2);
  rim.position.copy(viewDir).multiplyScalar(-1).add(new THREE.Vector3(0, 0.9, 0));
  scene.add(rim);
  const valleyState = { opacity: 0, target: 0, u: 0, width: 1, height: 1, depth: 1 };

  let size = { width: 1, height: 1 };
  let spec = null;
  const frame = { cx: 0, halfH: 1, yW: -0.2 };
  let target = { cx: 0, halfH: 1, yW: -0.2 };
  let columnCentres = []; // u of each column centre in columns mode
  let initialised = false;
  const zoom = { value: 1, target: 1 };
  const glass = { u: 0, target: null };
  const listeners = [];

  function resize() {
    const rect = host.getBoundingClientRect();
    size = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    renderer.setSize(size.width, size.height, false);
    if (spec) layout(true);
  }

  // Fit the content into the safe rectangle (NDC) with the waterline at a fixed NDC height.
  function layout(keepPiles = false) {
    const aspect = size.width / size.height;
    const safe = spec.safe;
    const yW = spec.waterline;
    const sx = safe.x1 - safe.x0;
    const needVertical = box => Math.max(
      box ? box.t / (safe.y1 - yW) : 0,
      box && box.b < 0 ? -box.b / (yW - safe.y0) : 0,
      spec.minHalfHeight ?? 0,
    );

    if (spec.columns) {
      const { count } = spec.columns;
      const columnPiles = spec.piles.filter(p => p.column != null);
      // Each column is as wide as its own glacier, so small glaciers don't force a tiny scale.
      const columnBox = Array.from({ length: count }, () => null);
      const boxes = [];
      for (const p of columnPiles) {
        const b = pileBounds({ ...p, u: 0 });
        if (!b) continue;
        boxes.push(b);
        columnBox[p.column] = union([columnBox[p.column], b]);
      }
      const all = union(boxes);
      const minWidth = spec.columns.minSpacing ?? 0;
      const widths = columnBox.map(b => Math.max(b ? b.r - b.l : 0, minWidth * 0.7));
      const gutter = Math.max(minWidth * 0.5, Math.max(...widths) * 0.16);
      const lead = spec.columns.leadGap ? gutter * spec.columns.leadGap : 0; // extra space after column 0 (divider)
      const need = widths.reduce((a, w) => a + w, 0) + gutter * count + lead;
      const halfH = Math.max(needVertical(all), need / (sx * aspect), 1e-3);
      const avail = sx * halfH * aspect;
      const pad = (avail - need) / count; // share any spare width evenly
      let x = -avail / 2;
      const centres = widths.map((w, i) => { const c = x + (w + gutter + pad) / 2; x += w + gutter + pad + (i === 0 ? lead : 0); return c; });
      columnCentres = centres;
      for (const p of columnPiles) {
        const b = columnBox[p.column];
        p.u = centres[p.column] - (b ? (b.l + b.r) / 2 : 0);
      }
      target = { cx: -((safe.x0 + safe.x1) / 2) * halfH * aspect, halfH, yW };
    } else {
      const boxes = spec.piles.map(p => pileBounds(p));
      if (spec.person) boxes.push(boxBounds(viewRight.clone().multiplyScalar(spec.person.u), [-0.6, 0.6], [0, 1.75], [-0.6, 0.6]));
      if (spec.building) {
        const { u, floors: n } = spec.building;
        const { width, depth, height } = buildingState;
        boxes.push(boxBounds(viewRight.clone().multiplyScalar(u), [-width / 2, width / 2], [0, Math.max(n, 4) * height], [-depth / 2, depth / 2]));
      }
      const all = union(boxes) ?? { l: -1, r: 1, b: 0, t: 1 };
      const halfH = Math.max(needVertical(all), (all.r - all.l) / (sx * aspect), 1e-3);
      target = { cx: (all.l + all.r) / 2 - ((safe.x0 + safe.x1) / 2) * halfH * aspect, halfH, yW };
    }
    if (!keepPiles || spec.columns) applyPiles(false);
  }

  function applyPiles(instant) {
    const active = new Set();
    for (const p of spec.piles) {
      active.add(p.id);
      pile(p.id, p.kind).setTarget(p, instant);
    }
    for (const [id, item] of piles) if (!active.has(id)) item.setTarget({ count: 0 }, instant);
  }

  function setScene(next, { instant = false } = {}) {
    spec = next;
    layout();
    applyPiles(instant || !initialised);
    // The glass surface is centred on the content (piles, person, building), not the screen.
    const us = spec.piles.filter(p => p.count > 0 && p.u != null).map(p => p.u);
    if (spec.person) us.push(spec.person.u);
    if (spec.building) us.push(spec.building.u);
    glass.target = us.length ? (Math.min(...us) + Math.max(...us)) / 2 : null;
    if (instant || !initialised) glass.u = glass.target ?? 0;
    personState.target = spec.person ? 1 : 0;
    if (spec.person) personState.u = spec.person.u;
    buildingState.floors = spec.building?.floors ?? 0;
    if (spec.building) buildingState.uTarget = spec.building.u;
    if (spec.valley) Object.assign(valleyState, spec.valley, { target: 1 });
    else valleyState.target = 0;
    if (instant || !initialised) {
      Object.assign(frame, target);
      personState.scale = personState.target;
      buildingState.u = buildingState.uTarget;
      floors.forEach((mesh, i) => { mesh.userData.progress = i < buildingState.floors ? 1 : 0; });
      valleyState.opacity = valleyState.target;
      initialised = true;
    }
  }

  function updateCamera() {
    const aspect = size.width / size.height;
    // Scroll zoom scales the view about the point where the waterline meets the frame centre.
    const h = frame.halfH * zoom.value;
    const halfW = h * aspect;
    camera.left = -halfW; camera.right = halfW; camera.top = h; camera.bottom = -h;
    const distance = frame.halfH * 40 + 50;
    camera.near = 0.001 * frame.halfH;
    camera.far = distance * 2;
    const cy = -frame.yW * h;
    camera.position.copy(viewRight).multiplyScalar(frame.cx).addScaledVector(viewUp, cy).addScaledVector(viewDir, distance);
    camera.lookAt(camera.position.clone().sub(viewDir));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function updateEquilibrium() {
    const halfW = frame.halfH * size.width / size.height;
    const half = Math.max(halfW * 0.95, frame.halfH);
    glass.u += ((glass.target ?? frame.cx) - glass.u) * 0.1;
    const centre = viewRight.clone().multiplyScalar(glass.u);
    const u = equilibrium.material.uniforms;
    equilibrium.position.set(centre.x, 0, centre.z);
    equilibrium.scale.set(half * 2.2, 1, half * 2.2); // geometry reaches past the screen; the shader fades it out
    u.uCentre.value.set(centre.x, centre.z);
    u.uHalf.value = half;
    const level = Math.log2(frame.halfH / 7);
    u.uStep.value = 2 ** Math.floor(level);
    u.uMix.value = level - Math.floor(level);
    u.uGlass.value += ((spec?.glass ?? 0.5) - u.uGlass.value) * 0.08;
  }

  function project(point) {
    const v = point.clone().project(camera);
    return { x: (v.x + 1) / 2 * size.width, y: (1 - v.y) / 2 * size.height };
  }

  function pileScreen(id) {
    const item = piles.get(id);
    if (!item || !item.count) return null;
    const b = pileBounds({ kind: item.kind, count: item.count, edge: item.edge, u: item.u, dir: item.dir, depth: item.depth, shape: item.shape, drip: item.drip });
    const mid = (b.l + b.r) / 2;
    const at = (a, c) => project(viewRight.clone().multiplyScalar(a).addScaledVector(viewUp, c));
    const bottom = at(mid, b.b), top = at(mid, b.t);
    return {
      centre: bottom.x,
      bottom: bottom.y,
      top: top.y,
      tip: item.dir > 0 ? top : bottom,
      left: at(b.l, 0).x,
      right: at(b.r, 0).x,
    };
  }

  function waterlineY() {
    return (1 - frame.yW) / 2 * size.height;
  }

  const raycaster = new THREE.Raycaster();
  function pick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const meshes = [...piles.values()].filter(p => p.interactive && p.count > 0).map(p => p.mesh);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.pile : null;
  }

  function setHighlight(id) {
    for (const item of piles.values()) item.highlightTarget = item.id === id ? 1 : 0;
  }

  let last = performance.now();
  let running = true;
  function tick(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const reduced = reducedMotion();
    const t = now / 1000;
    const k = reduced ? 1 : 1 - Math.exp(-dt * 4.2);
    frame.cx += (target.cx - frame.cx) * k;
    frame.halfH = Math.exp(Math.log(frame.halfH) + (Math.log(target.halfH) - Math.log(frame.halfH)) * k);
    frame.yW += (target.yW - frame.yW) * k;
    zoom.value = reduced ? zoom.target : approach(zoom.value, zoom.target, 8, dt);
    updateCamera();

    for (const item of piles.values()) item.update(dt, t, reduced);

    personState.scale = reduced ? personState.target : approach(personState.scale, personState.target, 7, dt);
    person.visible = personState.scale > 0.01;
    person.scale.setScalar(Math.max(1e-4, personState.scale));
    person.position.copy(viewRight).multiplyScalar(personState.u);

    buildingState.u = reduced ? buildingState.uTarget : approach(buildingState.u, buildingState.uTarget, 5, dt);
    building.position.copy(viewRight).multiplyScalar(buildingState.u);
    floors.forEach((mesh, i) => {
      const goal = i < buildingState.floors ? 1 : 0;
      mesh.userData.progress = reduced ? goal : approach(mesh.userData.progress, goal, 6, dt);
      const p = mesh.userData.progress;
      mesh.visible = p > 0.01;
      const { width, depth, height } = buildingState;
      mesh.scale.set(width, height * 0.96 * Math.max(p, 1e-3), depth);
      mesh.position.set(0, (i + 0.5) * height + (1 - p) * height * 2.5, 0);
    });

    valleyState.opacity = reduced ? valleyState.target : approach(valleyState.opacity, valleyState.target, 4, dt);
    valley.visible = valleyState.opacity > 0.01;
    valley.material.opacity = valleyState.opacity * 0.22;
    valley.position.copy(viewRight).multiplyScalar(valleyState.u).addScaledVector(horizontalBack, -valleyState.depth);
    valley.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(viewRight, new THREE.Vector3(0, 1, 0), horizontalBack));
    valley.scale.set(valleyState.width / 2, valleyState.height, 1);

    updateEquilibrium();
    renderer.render(scene, camera);
    for (const fn of listeners) fn();
    requestAnimationFrame(tick);
  }

  new ResizeObserver(resize).observe(host);
  resize();
  requestAnimationFrame(tick);

  return {
    setScene,
    setZoom: value => { zoom.target = value; },
    setSplit: (ids, value) => { for (const id of ids) piles.get(id)?.setSplit(value); },
    pick,
    setHighlight,
    pileScreen,
    columnU: i => (spec?.columns ? columnCentres[i] ?? null : null),
    pointScreen: (u, y) => {
      const p = project(viewRight.clone().multiplyScalar(u).add(new THREE.Vector3(0, y, 0)));
      return { centre: p.x, bottom: p.y + 18, top: p.y };
    },
    waterlineY,
    onFrame: fn => listeners.push(fn),
    get size() { return size; },
    destroy() { running = false; renderer.dispose(); },
  };
}

export function webglAvailable() {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')));
  } catch {
    return false;
  }
}
