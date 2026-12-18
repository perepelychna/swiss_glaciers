// Full-bleed orthographic Three.js stage: instanced cube piles on a 0 m³ waterline.
// All piles are laid out along the camera's horizontal axis, so the world plane y = 0
// projects to one horizontal screen line (the equilibrium waterline).
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { capSlots, cellFill, gridSlot, pileExtent, pileSlots, tileSpan } from './pile.js';
import { cameraHome } from './story-navigation.js';
import { createTerrain } from './terrain.js';
import { gridPhase, gridWeights, snapToGrid, visibleSquare } from './floor-grid.js';

// Home view: a steep isometric angle (45° azimuth, 40° elevation). Visitors can orbit away from it.
const HOME_AZIMUTH = Math.PI / 4, HOME_ELEVATION = 40 * Math.PI / 180;
export const viewDir = new THREE.Vector3(Math.cos(HOME_ELEVATION) * Math.sin(HOME_AZIMUTH), Math.sin(HOME_ELEVATION), Math.cos(HOME_ELEVATION) * Math.cos(HOME_AZIMUTH)).normalize();
export const viewRight = new THREE.Vector3(viewDir.z, 0, -viewDir.x).normalize();
export const viewUp = new THREE.Vector3().crossVectors(viewDir, viewRight).normalize();
const horizontalBack = new THREE.Vector3(viewDir.x, 0, viewDir.z).normalize();

const gap = 1.045; // slot spacing relative to cube edge

const hex = value => new THREE.Vector3(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);

export const palettes = {
  // Water people use: a fourth blue (bright sky blue), so it never reads as the light-blue glacier ice,
  // the white winter snow or the dark-blue meltwater. Ice is light blue, water is dark blue.
  urban: { top: 0x3fb2fd, left: 0x029cfc, right: 0x0275c2, edge: 0xb3defe, opacity: 1, edgeWidth: 0.07 },
  body: { top: 0xc6ebfc, left: 0xaedff8, right: 0x7fbfe0, edge: 0xe6f6ff, opacity: 1, edgeWidth: 0.07 },
  ice: { top: 0xf0f7fb, left: 0xd7e6ef, right: 0xb6c8d2, edge: 0xffffff, opacity: 1, edgeWidth: 0.07 },
  melt: { top: 0x4a90ef, left: 0x1a73e8, right: 0x1258b8, edge: 0xa8c8f8, opacity: 0.9, edgeWidth: 0.08 },
  building: { top: 0x174683, left: 0x172554, right: 0x0f1d45, edge: 0x60a5fa, opacity: 0.55, edgeWidth: 0.02, windows: 1 },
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
    // Hairline edge: about one screen pixel wide whatever the cube's size (fwidth = UV per pixel).
    vec2 d = min(vUv, 1.0 - vUv) / max(fwidth(vUv), vec2(1e-5));
    float edge = (1.0 - smoothstep(0.0, 1.0, min(d.x, d.y))) * 0.35 / 0.9;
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

// Meltwater at the 0 m³ plane as an uneven puddle: the outline is a circle bent by a few slow,
// low-frequency waves with their own phases per glacier, so it never reads as a perfect ring.
// `ring` draws a soft band at the outline; otherwise a glow that fades from the centre outward.
// The glow takes the colour of what touches the plane: blue meltwater by default, bright sky blue for water people use.
const glowColours = {
  default: [new THREE.Color(0x7fb2f5), new THREE.Color(0x3b7be0)],
  urban: [new THREE.Color(0x5ec0fd), new THREE.Color(0x029cfc)],
};
function puddleMaterial({ ring = false, kind = 'default' } = {}) {
  const [inner, outer] = glowColours[kind] ?? glowColours.default;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: new THREE.Vector4() },
      uAmp: { value: 0.1 },
      uOpacity: { value: 0 },
      uInner: { value: inner },
      uOuter: { value: outer },
    },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() {
        vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec4 uSeed;
      uniform float uAmp;
      uniform float uOpacity;
      uniform vec3 uInner;
      uniform vec3 uOuter;
      varying vec2 vP;
      void main() {
        float a = atan(vP.y, vP.x);
        float n = 1.0 + uAmp * (0.55 * sin(2.0 * a + uSeed.x + uTime * 0.35) + 0.32 * sin(3.0 * a + uSeed.y - uTime * 0.27)
          + 0.2 * sin(5.0 * a + uSeed.z + uTime * 0.5) + 0.12 * sin(7.0 * a + uSeed.w - uTime * 0.62));
        float q = length(vP) / n;
        ${ring
          ? `float alpha = smoothstep(0.84, 0.93, q) * (1.0 - smoothstep(0.96, 1.0, q));
        vec3 colour = vec3(0.404, 0.91, 0.976);`
          : `float alpha = q < 0.45 ? mix(0.9, 0.35, q / 0.45) : mix(0.35, 0.0, clamp((q - 0.45) / 0.55, 0.0, 1.0));
        vec3 colour = mix(uInner, uOuter, smoothstep(0.0, 0.45, q));`}
        if (alpha * uOpacity < 0.002) discard;
        gl_FragColor = vec4(colour, alpha * uOpacity);
      }
    `,
  });
}
// Radar-like pulse under a melting glacier (a metaphor for the melt): faint wavefronts drifting outward
// and a soft glow, inside the same uneven, water-like outline. No rotating sweep line.
function radarMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uSeed: { value: new THREE.Vector4() }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec2 vP;
      void main() {
        vP = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform float uTime;
      uniform vec4 uSeed;
      uniform float uOpacity;
      varying vec2 vP;
      void main() {
        float a = atan(vP.y, vP.x);
        float n = 1.0 + 0.09 * sin(3.0 * a + uSeed.x + uTime * 0.21) + 0.06 * sin(5.0 * a + uSeed.y - uTime * 0.17) + 0.04 * sin(9.0 * a + uSeed.z + uTime * 0.3);
        float q = length(vP) / n;
        if (q > 1.0) discard;
        float glow = 0.12 * (1.0 - q) * (0.85 + 0.15 * sin(uTime * 0.6 + uSeed.w)); // soft, slowly breathing
        float f = fract(q * 3.5 - uTime * 0.12);
        float wave = smoothstep(0.86, 0.98, f) * (1.0 - smoothstep(0.98, 1.0, f));
        float edge = 1.0 - smoothstep(0.82, 1.0, q);
        float alpha = (glow + 0.3 * wave) * edge * smoothstep(0.08, 0.3, q);
        if (alpha * uOpacity < 0.002) discard;
        gl_FragColor = vec4(mix(vec3(0.49, 0.83, 0.99), vec3(0.4, 0.91, 0.98), q), alpha * uOpacity);
      }
    `,
  });
}
// Wide outline lines are sized in screen pixels: their materials follow the canvas size.
const outlineMaterials = new Set();
const outlineSize = new THREE.Vector2();
const seedOf = (id, k) => {
  let h = 2166136261;
  for (const c of `${id}:${k}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return [0, 1, 2, 3].map(i => ((h >>> (i * 8)) & 255) / 255 * Math.PI * 2);
};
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
    this.radar = null;
    this.shape = null;
    this.drip = true;
    this.offset = 0; // first slot of the shape (white winter cubes continue on top of the ice body)
    this.grid = null; // { side, start } counting grid used while aligned
    this.align = 0;
    this.alignTarget = 0;
    // Fill mode (screen 01): cubes are fixed vessels that fill with water from the bottom; the last
    // one holds the remainder (`fill` of a cube) and keeps an outline of its full size.
    this.fillMode = false;
    this.fill = 1;
    // A clear frame, wider and brighter than the floor grid lines, so the cube's full size reads at once.
    const outlineMaterial = new LineMaterial({
      color: kind === 'urban' ? 0xd6eeff : palettes[kind]?.edge ?? 0x93c5fd,
      linewidth: 1.6, transparent: true, opacity: 0, depthWrite: false,
    });
    outlineMaterials.add(outlineMaterial);
    this.outline = new LineSegments2(
      new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1))), outlineMaterial);
    this.outline.visible = false;
    this.outline.frustumCulled = false;
    stage.scene.add(this.outline);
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
      this.outlineFade = 0; // the partial cube's frame waits until the pile has settled
    }
    this.count = count;
    const fillMode = Boolean(spec.fillMode);
    const fill = Math.max(0, Math.min(1, spec.fill ?? 1));
    if (fillMode !== this.fillMode || fill !== this.fill) this.dirty = true;
    this.fillMode = fillMode;
    this.fill = fill;
    if (spec.edge) this.edgeTarget = spec.edge;
    if (spec.u != null) this.uTarget = spec.u;
    if (spec.dir) this.dir = spec.dir;
    const shape = spec.shape ?? shapeOf(this.kind, this.dir);
    if (shape !== this.shape) { this.shape = shape; this.slots = []; this.dirty = true; }
    const offset = spec.offset ?? 0;
    if (offset !== this.offset) { this.offset = offset; this.slots = []; this.dirty = true; }
    this.grid = spec.grid ?? null;
    this.ringRadius = spec.ringRadius ?? 0; // rings sized to the glacier body above, not just the meltwater
    const wasFixed = this.fixedAlign;
    this.fixedAlign = Boolean(spec.aligned && this.grid);
    if (this.fixedAlign) this.alignTarget = 1;
    // Tower → Mountain: the tower settles back into its mound (it stayed raised but was framed as a
    // mound, so its top ran off screen). A hover raises it again through setAligned.
    else if (wasFixed) this.alignTarget = 0;
    if (Boolean(spec.cap) !== Boolean(this.cap)) { this.cap = Boolean(spec.cap); this.slots = []; this.dirty = true; }
    if (!this.grid) this.alignTarget = 0;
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
    if (this.slots.length < this.length) {
      const shape = this.shape ?? shapeOf(this.kind, this.dir);
      this.slots = this.cap ? capSlots(this.offset, this.length, shape) : pileSlots(this.offset + this.length, shape).slice(this.offset);
    }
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
    const align = reduced ? this.alignTarget : approach(this.align, this.alignTarget, 5.5, dt);
    if (Math.abs(align - this.align) > 1e-5) changed = true;
    this.align = Math.abs(align - this.alignTarget) < 1e-3 ? this.alignTarget : align;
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

    const drip = this.drip && this.kind === 'melt' && this.dir < 0 && this.count > 3 && this.align < 0.995;
    this.updateRipples(time, reduced, drip, this.count > 0 && this.kind !== 'building' && !this.offset);
    this.updateOutline(dt, reduced);
    if (!changed && !drip) return;
    this.dirty = false;
    this.write(time, reduced, drip);
  }

  // The frame of the partly filled last cube fades in only once every cube has arrived, so it never
  // runs from cube to cube while a pile builds. A lone cube (one resident) gets a clear frame; in a
  // larger pile it is a little quieter.
  updateOutline(dt, reduced) {
    // Building, rearranging (mountain ↔ tower) or resizing all count as motion; the frame waits for stillness.
    const moving = this.clock < 0.4 || (this.progress[this.count - 1] ?? 0) < 1
      || this.align !== this.alignTarget || this.edge !== this.edgeTarget || this.u !== this.uTarget;
    this.stillFor = moving ? 0 : (this.stillFor ?? 0) + dt;
    const settled = this.count > 0 && this.stillFor > 0.2;
    const target = settled ? 1 : 0;
    this.outlineFade = reduced ? target : approach(this.outlineFade ?? 0, target, 4, dt);
    const single = this.count <= 1;
    const material = this.outline.material;
    material.opacity = this.outlineFade * (single ? 0.9 : 0.6);
    material.linewidth = single ? 1.6 : 1.3;
    this.outline.visible = Boolean(this.outlineAt) && material.opacity > 0.01;
  }

  setSplit(value) {
    if (Math.abs(value - this.split) > 1e-4) { this.split = value; this.dirty = true; }
  }

  // Glowing rings where the meltwater pierces the 0 m³ plane.
  updateRipples(time, reduced, active, contact) {
    if (!this.ripples && !contact) return;
    if (!this.glow) {
      this.glow = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2), puddleMaterial({ kind: this.kind }));
      this.glow.material.uniforms.uSeed.value.fromArray(seedOf(this.id, 'glow'));
      this.glow.renderOrder = 6;
      this.stage.scene.add(this.glow);
    }
    if (!this.radar) {
      this.radar = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), radarMaterial());
      this.radar.material.uniforms.uSeed.value.fromArray(seedOf(this.id, 'radar'));
      this.radar.renderOrder = 5;
      this.stage.scene.add(this.radar);
    }
    if (!this.ripples) {
      this.ripples = [0, 1].map(k => {
        const ring = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.8).rotateX(-Math.PI / 2), puddleMaterial({ ring: true }));
        ring.material.uniforms.uSeed.value.fromArray(seedOf(this.id, k));
        ring.renderOrder = 6;
        this.stage.scene.add(ring);
        return ring;
      });
    }
    const e = pileExtent(Math.max(1, this.offset + this.count), this.shape ?? shapeOf(this.kind, this.dir));
    const radius = Math.max((Math.max(e.maxX - e.minX, e.maxZ - e.minZ) / 2 + 1) * this.edge * gap, this.ringRadius * 0.62);
    const base = viewRight.clone().multiplyScalar(this.u).addScaledVector(horizontalBack, -this.depth);
    // Soft luminous glow where the pile meets the 0 m³ plane.
    this.glow.visible = contact;
    if (contact) {
      // Mountain view: the floor light spreads wider around the pile, as it does around the towers.
      const spread = 1.5 + 1.6 * (1 - Math.min(1, this.align ?? 0));
      this.glow.scale.set(radius * spread, 1, radius * spread);
      this.glow.position.set(base.x, 0.001 * this.edge, base.z);
      const g = this.glow.material.uniforms;
      g.uTime.value = reduced ? 0 : time;
      g.uAmp.value = 0.12;
      g.uOpacity.value = (this.kind === 'urban' ? 0.3 : 0.45) * this.split * Math.min(1, this.progress[0] || 0) * (1 - this.dim * 0.7);
    }
    this.radar.visible = active;
    if (active) {
      const rr = radius * 2.4;
      this.radar.scale.set(rr, 1, rr);
      this.radar.position.set(base.x, 0.0015 * this.edge, base.z);
      const u = this.radar.material.uniforms;
      u.uTime.value = reduced ? 1.3 : time;
      u.uOpacity.value = this.split * (1 - this.dim * 0.7);
    }
    this.ripples.forEach((ring, k) => {
      ring.visible = active;
      if (!active) return;
      const phase = reduced ? 0.35 + k * 0.3 : (time * 0.32 + k * 0.5) % 1;
      const r = radius * (0.7 + 1.5 * phase);
      ring.scale.set(r, 1, r);
      ring.position.set(base.x, 0.002 * this.edge, base.z);
      // Each ripple spreads unevenly, like water finding its way: the outline grows rougher as it widens.
      const u = ring.material.uniforms;
      u.uTime.value = reduced ? 0 : time;
      u.uAmp.value = 0.08 + 0.16 * phase;
      u.uOpacity.value = (reduced ? 0.22 : 0.55 * (1 - phase) ** 1.5) * this.split * (1 - this.dim * 0.7);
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
    const al = this.grid ? ease(this.align) : 0;
    // The split reveal runs over the layers as they are shown: the mound's, or the much taller
    // tower's while aligned. (Measuring only the mound hid every tower cube above the mound's height.)
    let maxLayer = 1;
    if (split < 1) for (let i = 0; i < this.count; i++) {
      const y = al > 0 ? this.slots[i].y + (gridSlot(this.grid.start + i, this.grid.side).y - this.slots[i].y) * al : this.slots[i].y;
      maxLayer = Math.max(maxLayer, y + 1);
    }
    this.outlineAt = null;
    for (let i = 0; i < this.length; i++) {
      let slot = this.slots[i];
      if (al > 0) {
        // Hover: the sculpted mound settles into a countable rectilinear grid (positions only).
        const g = gridSlot(this.grid.start + i, this.grid.side);
        g.x += this.grid.ox ?? 0; g.z += this.grid.oz ?? 0;
        slot = { x: slot.x + (g.x - slot.x) * al, y: slot.y + (g.y - slot.y) * al, z: slot.z + (g.z - slot.z) * al };
      }
      const p = ease(Math.max(0, Math.min(1, this.progress[i])));
      // Every cube stays a rigid, uniform unit cube: only position and opacity ever change.
      const s = Math.max(p, 1e-4) * size;
      let sy = s, sxz = s;
      let y = (slot.y + 0.5) * sp * this.dir + (1 - p) * sp * 3;
      const partial = i === this.count - 1 && this.fill < 1;
      if (this.fillMode || partial) {
        const fill = cellFill(slot.y, sp, size, this.dir, p * (partial ? this.fill : 1));
        sxz = size;
        sy = fill.height;
        y = fill.y;
        if (partial) this.outlineAt = {
          x: base.x + slot.x * sp,
          y: cellFill(slot.y, sp, size, this.dir, 1).y,
          z: base.z + slot.z * sp,
          size,
        };
      }
      let a = 1;
      if (split < 1) {
        // Split reveal: layers emerge from the 0 m³ plane outward (ice up, melt down).
        const f = slot.y / maxLayer;
        // A tower is for counting, so every cube stays visible: the reveal only plays on the mound.
        const r = Math.max(0, Math.min(1, (split - f) * 5)) * (1 - al) + al;
        a *= r;
        y -= (1 - r) * sp * 1.2 * this.dir;
      }
      if (!partial && i >= this.count - dripCount && i < this.count) {
        // Lowest meltwater cubes detach as intact cubes, sink and fade out, then return.
        // Drift eases out as the pile settles into its counting grid on hover.
        const still = 1 - al;
        const phase = reduced ? 0.25 : (time * 0.22 + i * 0.618) % 1;
        y -= sp * (0.2 + 2.6 * phase) * split * still;
        a *= 1 - still * (1 - (reduced ? 0.8 : Math.max(0, 1 - phase) * (phase < 0.08 ? phase / 0.08 : 1)));
      }
      alpha.array[i] = a;
      const o = i * 16;
      array[o] = sxz; array[o + 1] = 0; array[o + 2] = 0; array[o + 3] = 0;
      array[o + 4] = 0; array[o + 5] = sy; array[o + 6] = 0; array[o + 7] = 0;
      array[o + 8] = 0; array[o + 9] = 0; array[o + 10] = sxz; array[o + 11] = 0;
      array[o + 12] = base.x + slot.x * sp; array[o + 13] = y; array[o + 14] = base.z + slot.z * sp; array[o + 15] = 1;
    }
    this.mesh.count = this.length;
    if (!this.outlineAt) this.outline.visible = false;
    if (this.outlineAt) { const o = this.outlineAt; this.outline.position.set(o.x, o.y, o.z); this.outline.scale.setScalar(o.size * 1.002); }
    this.mesh.instanceMatrix.needsUpdate = true;
    alpha.needsUpdate = true;
    this.mesh.boundingSphere = null;
    this.mesh.boundingBox = null;
  }

  // Bounds in view coordinates (along viewRight, along viewUp) for framing.
}

// Bounds in view coordinates (along viewRight, along viewUp) for framing.
export function pileBounds({ kind, count, edge, u = 0, dir = 1, depth = 0, shape = null, drip = true, offset = 0 }) {
  if (!count) return null;
  const e = pileExtent(offset + count, shape ?? shapeOf(kind, dir));
  const sp = edge * gap;
  const xs = [(e.minX - 0.5) * sp, (e.maxX + 0.5) * sp];
  const zs = [(e.minZ - 0.5) * sp, (e.maxZ + 0.5) * sp];
  const extra = drip !== false && kind === 'melt' && dir < 0 ? sp * 3.5 : 0;
  const ys = dir > 0 ? [0, e.height * sp] : [-(e.height * sp + extra), 0];
  return boxBounds(viewRight.clone().multiplyScalar(u).addScaledVector(horizontalBack, -depth), xs, ys, zs);
}

// Bounds of a pile's hover tower (its counting grid), so the frame keeps the whole tower in view.
// `flat` keeps only the footprint (one layer): a resting tower reserves its width, not its height.
export function towerBounds({ count, edge, u = 0, dir = 1, depth = 0, grid = null, flat = false }) {
  if (!count || !grid) return null;
  const sp = edge * gap;
  const half = (tileSpan(grid.side) / 2 + 0.5) * sp;
  const layers = flat ? 1 : Math.ceil((grid.start + count) / (grid.side * grid.side));
  const ys = dir > 0 ? [0, layers * sp] : [-layers * sp, 0];
  const ox = (grid.ox ?? 0) * sp, oz = (grid.oz ?? 0) * sp;
  return boxBounds(viewRight.clone().multiplyScalar(u).addScaledVector(horizontalBack, -depth), [ox - half, ox + half], ys, [oz - half, oz + half]);
}

// Up direction used to measure heights for framing: the home view's, or a tilted scene's (screens
// 02–03 look from slightly below the 0 m³ plane, where towers project taller).
let frameUp = viewUp.clone();
function upAt(elevation) {
  const dir = new THREE.Vector3(Math.cos(elevation) * Math.sin(HOME_AZIMUTH), Math.sin(elevation), Math.cos(elevation) * Math.cos(HOME_AZIMUTH));
  const up = new THREE.Vector3().crossVectors(dir, viewRight).negate().normalize();
  return up.y < 0 ? up.negate() : up;
}

function boxBounds(origin, xs, ys, zs) {
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
  const v = new THREE.Vector3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const x of xs) for (const y of ys) for (const z of zs) {
    v.set(origin.x + x, origin.y + y, origin.z + z);
    min.min(v); max.max(v);
    const a = v.dot(viewRight), c = v.dot(frameUp);
    l = Math.min(l, a); r = Math.max(r, a); b = Math.min(b, c); t = Math.max(t, c);
  }
  return { l, r, b, t, min, max };
}

function union(list) {
  const valid = list.filter(Boolean);
  if (!valid.length) return null;
  return valid.reduce((a, c) => ({
    l: Math.min(a.l, c.l), r: Math.max(a.r, c.r), b: Math.min(a.b, c.b), t: Math.max(a.t, c.t),
    min: a.min && c.min ? a.min.clone().min(c.min) : a.min ?? c.min, max: a.max && c.max ? a.max.clone().max(c.max) : a.max ?? c.max,
  }));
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
      uStep: { value: 1 }, // one cube slot
      uWeights: { value: new THREE.Vector4() }, // line strength of the 1, 5, 25 and 125 cube squares
      uOffset: { value: 0 },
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
      uniform vec4 uWeights;
      uniform float uOffset;
      uniform vec2 uRight;
      uniform vec2 uBack;
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uGlass;
      varying vec2 vWorld;
      float grid(float s) {
        vec2 c = (vWorld - uOffset) / s;
        vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        vec2 q = (vWorld - uCentre) / uHalf;
        float r = max(abs(q.x), abs(q.y));
        float lines = max(max(grid(uStep) * uWeights.x, grid(uStep * 5.0) * uWeights.y),
          max(grid(uStep * 25.0) * uWeights.z, grid(uStep * 125.0) * uWeights.w));
        float across = abs(dot(vWorld - uCentre, uRight)) / uHalf;
        float d = dot(vWorld - uCentre, uBack);
        // Infinite-feeling grid: a smooth elliptical fade toward the viewport edges, no border, no line.
        vec2 v = vec2(dot(vWorld - uCentre, uRight) / (uHalf * 1.05), dot(vWorld - uCentre, uBack) / (uHalf * 0.62));
        float fade = 1.0 - smoothstep(0.15, 1.0, length(v));
        float alpha = fade * (0.05 + 0.61 * lines); // lines about a third brighter than before (0.45)
        vec3 colour = uColor;
        // Seen from below, the plane stays a light guide rather than a solid floor.
        if (!gl_FrontFacing) alpha *= 0.55;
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

  // City grid (screen 01, City of Zürich): an illustrative 4 × 4 block of translucent buildings.
  const city = new THREE.Group();
  scene.add(city);
  const cityState = { p: 0, target: 0, u: 0, edge: 1 };
  const cityBlocks = [];
  for (let i = 0; i < 16; i++) {
    const mesh = new THREE.Mesh(solidGeometry, floorMaterial);
    const n = Math.sin(i * 12.9898 + 4.1) * 43758.5453;
    mesh.userData.h = 0.5 + (n - Math.floor(n)) * 1.4;
    mesh.visible = false;
    city.add(mesh);
    cityBlocks.push(mesh);
  }

  renderer.localClippingEnabled = true; // the terrain's section cut
  // Water voxels inside the terrain use the same cube shading as the piles.
  const terrain = createTerrain(scene, {
    voxels: n => {
      const geometry = sharedGeometry.clone();
      geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n)).fill(1), 1));
      const material = cubeMaterial('body');
      const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, n));
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      return { mesh };
    },
  });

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
  // The floor grid is off in the intro and fades in with the resident's water.
  const floorState = { opacity: 0, target: 0, edge: 1, square: 1 };
  const valleyState = { opacity: 0, target: 0, u: 0, width: 1, height: 1, depth: 1 };

  let size = { width: 1, height: 1 };
  let spec = null;
  // pivot: the centre of what is on screen (world). The camera orbits around it, so the subject
  // stays in frame at any angle. reach: the size of the largest thing in the scene (clipping).
  const frame = { cx: 0, halfH: 1, yW: -0.2, pivot: new THREE.Vector3(), reach: 1 };
  let target = { cx: 0, halfH: 1, yW: -0.2, pivot: new THREE.Vector3(), reach: 1 };
  let columnCentres = []; // u of each column centre in columns mode
  let initialised = false;
  // A flight: when the framing changes noticeably (another scale, Mountain ↔ Tower, another chapter),
  // the camera glides from where it is to the new frame with an ease-in-out curve, rather than
  // snapping towards it. Small changes (resize, hover) keep the quick follow.
  let flight = null; // { from, t0, dur }
  let lastFramed = null;
  let lastIntro = false; // intro scenes (glacier model) keep their own quick zoom, also the hand-over to screen 01
  const zoom = { value: 1, target: 1 };
  // The 'lift': a vertical ride of the view (world metres up), to see a tower taller than the screen.
  const lift = { value: 0, target: 0 };
  // Orbit: yaw/pitch away from the home view about the frame's pivot on the 0 m³ plane, plus a user zoom.
  const orbit = { yaw: 0, pitch: 0, zoom: 1, yawT: 0, pitchT: 0, zoomT: 1, pan: new THREE.Vector3(), panT: new THREE.Vector3() };
  let controlsOn = true; // off in the intro: the camera follows the story only
  const minElevation = -70 * Math.PI / 180, maxElevation = 88 * Math.PI / 180;
  const tilt = { value: 0, target: 0 }; // scene-directed change of elevation (intro camera moves)
  const frameUpFor = () => (spec.frameTilt ? upAt(HOME_ELEVATION + (spec.tilt ?? 0)) : viewUp.clone());
  const glass = { u: 0, target: null };
  const listeners = [];

  function resize() {
    const rect = host.getBoundingClientRect();
    size = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
    renderer.setSize(size.width, size.height, false);
    if (spec) layout(true);
  }

  // Fit the content into the safe rectangle (NDC) with the waterline at a fixed NDC height.
  // Towers are framed in full only while aligned (hovered, or fixed like the building): the camera
  // zooms out to keep every cube of the 5 × 5 tower in view instead of widening the footprint.
  let alignedIds = new Set();
  const towerOf = (p, extra = {}) => (p.frameTower ? towerBounds({ ...p, ...extra, flat: !(p.aligned || alignedIds.has(p.id)) }) : null);
  // What a pile needs on screen: its tower alone while it stands fixed as a tower (Tower view, 2D side
  // view), so the unused mound footprint doesn't push the camera back; otherwise mound and tower.
  const frameOf = (p, extra = {}) => (p.aligned && p.grid && p.frameTower ? towerOf(p, extra) : union([pileBounds({ ...p, ...extra }), towerOf(p, extra)]));

  function layout(keepPiles = false) {
    const aspect = size.width / size.height;
    const safe = spec.safe;
    let yW = spec.waterline;
    const sx = safe.x1 - safe.x0;
    // autoWaterline: put the 0 m³ line where what rises above and what hangs below both fit best
    // (largest scale), so neither the gains nor the melt is squeezed. Kept between 15% and 85%.
    const placeWaterline = box => {
      if (!spec.autoWaterline || !box) return;
      const up = Math.max(0, box.t), down = Math.max(0, -box.b);
      if (up + down <= 0) return;
      const w = (up * safe.y0 + down * safe.y1) / (up + down);
      yW = Math.max(safe.y0 + 0.15 * (safe.y1 - safe.y0), Math.min(safe.y1 - 0.15 * (safe.y1 - safe.y0), w));
    };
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
        // frameCount: a tower far taller than the rest is framed only up to the others' scale.
        const b = frameOf(p, { u: 0, count: p.frameCount ?? p.count });
        if (!b) continue;
        boxes.push(b);
        columnBox[p.column] = union([columnBox[p.column], b]);
      }
      const all = union(boxes);
      placeWaterline(all);
      const minWidth = spec.columns.minSpacing ?? 0;
      // Columns are packed tightly, left to right with small equal gaps, and the group is centred:
      // Switzerland (column 0) first, the glaciers to its right, all as large as the screen allows.
      // An unobserved glacier keeps a narrow slot for its 'No data' tag.
      const slot = (columnPiles[0]?.edge ?? 1) * gap;
      const widths = columnBox.map(b => (b ? Math.max(b.r - b.l, minWidth * 0.6) : minWidth * 1.2));
      const gutter = Math.max(slot * 2.5, minWidth * 0.25, Math.max(...widths) * 0.05);
      const lead = spec.columns.leadGap ? gutter * spec.columns.leadGap : 0; // extra space after column 0 (divider)
      const need = widths.reduce((a, w) => a + w, 0) + gutter * (count - 1) + lead;
      const halfH = Math.max(needVertical(all), need / (sx * aspect), 1e-3);
      let x = -need / 2;
      const centres = widths.map((w, i) => { const c = x + w / 2; x += w + gutter + (i === 0 ? lead : 0); return c; });
      columnCentres = centres;
      for (const p of columnPiles) {
        const b = columnBox[p.column];
        // Snap to whole cube slots only (≤ 0.7 slot of shift), so neighbours never move into each other.
        p.u = snapToGrid(centres[p.column] - (b ? (b.l + b.r) / 2 : 0), slot, 1);
      }
      const first = centres[0] - widths[0] / 2, lastR = centres[count - 1] + widths[count - 1] / 2;
      const pivot = viewRight.clone().multiplyScalar((first + lastR) / 2);
      if (all?.min) pivot.y = (all.min.y + all.max.y) / 2;
      target = { cx: -((safe.x0 + safe.x1) / 2) * halfH * aspect, halfH, yW, pivot, reach: reachOf(all) };
    } else {
      const boxes = spec.piles.map(p => frameOf(p, { count: p.frameCount ?? p.count }));
      if (spec.terrain?.frame && terrain.bounds) {
        // Frame a part of the mountain: `frame` < 1 pushes the camera in, so the slopes fill the view.
        const b = terrain.bounds, f = spec.terrain.frame;
        const c = b.getCenter(new THREE.Vector3()), h = b.getSize(new THREE.Vector3()).multiplyScalar(f / 2);
        boxes.push(boxBounds(new THREE.Vector3(c.x, 0, c.z), [-h.x, h.x], [0, b.max.y * f], [-h.z, h.z]));
      }
      if (spec.city) {
        const w = spec.city.edge * 4.6;
        boxes.push(boxBounds(viewRight.clone().multiplyScalar(spec.city.u), [-w, w], [0, spec.city.edge * 2], [-w, w]));
      }
      if (spec.building) {
        const { u, floors: n } = spec.building;
        const { width, depth, height } = buildingState;
        boxes.push(boxBounds(viewRight.clone().multiplyScalar(u), [-width / 2, width / 2], [0, Math.max(n, 4) * height], [-depth / 2, depth / 2]));
      }
      const all = union(boxes) ?? { l: -1, r: 1, b: 0, t: 1 };
      placeWaterline(all);
      const width = spec.anchor == null ? all.r - all.l : 2 * Math.max(Math.abs(all.l - spec.anchor), Math.abs(all.r - spec.anchor));
      const halfH = Math.max(needVertical(all), width / (sx * aspect), 1e-3);
      const pivot = spec.anchor ? new THREE.Vector3() : all.min ? all.min.clone().add(all.max).multiplyScalar(0.5) : viewRight.clone().multiplyScalar((all.l + all.r) / 2);
      target = { cx: (spec.anchor ?? (all.l + all.r) / 2) - ((safe.x0 + safe.x1) / 2) * halfH * aspect, halfH, yW, pivot, reach: reachOf(all) };
    }
    planFlight();
    if (!keepPiles || spec.columns) applyPiles(false);
  }

  function planFlight() {
    const prev = lastFramed;
    const intro = Boolean(spec.terrain), wasIntro = lastIntro;
    lastIntro = intro;
    lastFramed = { cx: target.cx, halfH: target.halfH, yW: target.yW, pivot: target.pivot.clone() };
    if (!prev || !initialised) return;
    if (intro || wasIntro) { flight = null; return; }
    const zoomStep = Math.abs(Math.log(target.halfH / prev.halfH));
    const shift = Math.max(Math.abs(target.cx - prev.cx), target.pivot.distanceTo(prev.pivot)) / target.halfH;
    if (zoomStep < 0.06 && shift < 0.08 && Math.abs(target.yW - prev.yW) < 0.06) return;
    flight = {
      from: { cx: frame.cx, halfH: frame.halfH, yW: frame.yW, pivot: frame.pivot.clone(), reach: frame.reach },
      t0: performance.now(),
      dur: Math.min(2.4, 1.2 + 0.3 * zoomStep + 0.4 * Math.min(1, shift)),
    };
  }

  // Largest extent of the framed content, and of every tower that could be raised on this screen.
  function reachOf(box) {
    let r = box?.min ? box.max.clone().sub(box.min).length() : 1;
    for (const p of spec.piles) {
      if (!p.count) continue;
      const tb = p.grid ? towerBounds({ ...p, u: 0, flat: false }) : null;
      if (tb?.min) r = Math.max(r, tb.max.clone().sub(tb.min).length());
    }
    if (terrain.bounds) r = Math.max(r, terrain.bounds.getSize(new THREE.Vector3()).length());
    return r;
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
    frameUp = frameUpFor();
    layout();
    applyPiles(instant || !initialised);
    // The glass surface is centred on the content (piles and building), not the screen.
    const us = spec.piles.filter(p => p.count > 0 && p.u != null).map(p => p.u);
    if (spec.building) us.push(spec.building.u);
    glass.target = us.length ? (Math.min(...us) + Math.max(...us)) / 2 : null;
    if (instant || !initialised) glass.u = glass.target ?? 0;
    buildingState.floors = spec.building?.floors ?? 0;
    if (spec.building) buildingState.uTarget = spec.building.u;
    cityState.target = spec.city ? 1 : 0;
    if (spec.city) { cityState.u = spec.city.u; cityState.edge = spec.city.edge; }
    terrain.set(spec.terrain ?? {});
    tilt.target = spec.tilt ?? 0;
    floorState.target = spec.floor ? 1 : 0;
    if (spec.floor) floorState.edge = spec.floor.edge;
    valleyState.target = 0; // the decorative line mountains are retired: never shown
    if (instant || !initialised) {
      Object.assign(frame, target, { pivot: target.pivot.clone() });
      flight = null;
      buildingState.u = buildingState.uTarget;
      floors.forEach((mesh, i) => { mesh.userData.progress = i < buildingState.floors ? 1 : 0; });
      valleyState.opacity = valleyState.target;
      floorState.opacity = floorState.target;
      initialised = true;
    }
  }

  function updateCamera() {
    const aspect = size.width / size.height;
    // The framing (scroll zoom included) places the pivot where the layout wants the subject;
    // the user's zoom and orbit then turn and scale the view about that pivot, so it never drifts.
    const hb = frame.halfH * zoom.value;
    const h = hb * orbit.zoom;
    const halfW = h * aspect;
    const pivot = frame.pivot.clone().add(orbit.pan);
    pivot.y += lift.value;
    // Where the pivot sits on screen in the home view (NDC): same placement as the layout's frame.
    // Measured in the story's own camera (home angle plus any scene tilt), against the anchor
    // point that the layout puts at the frame centre on the 0 m³ line.
    const elS = Math.max(minElevation, Math.min(maxElevation, HOME_ELEVATION + tilt.value));
    const dirS = new THREE.Vector3(Math.cos(elS) * Math.sin(HOME_AZIMUTH), Math.sin(elS), Math.cos(elS) * Math.cos(HOME_AZIMUTH));
    const upS = new THREE.Vector3().crossVectors(dirS, viewRight).negate().normalize();
    if (upS.y < 0) upS.negate();
    const rel = frame.pivot.clone().sub(viewRight.clone().multiplyScalar(frame.cx));
    const px = rel.dot(viewRight) / (hb * aspect);
    const py = frame.yW + rel.dot(upS) / hb;
    // Far enough back that the tallest tower never crosses the near plane (that showed as black).
    // Clip range: generous, so no cube is ever cut off while a tower rises faster than the framing
    // follows, or after panning far from the pivot. An orthographic depth buffer is linear, so a wide
    // range costs no precision where it matters.
    const reach = Math.max(frame.reach, target.reach) + orbit.pan.length() + h * 4;
    const distance = Math.max(frame.halfH * 40 + 50, reach * 3);
    camera.near = 1;
    camera.far = distance + reach * 3 + 1e5;
    const el = Math.max(minElevation, Math.min(maxElevation, HOME_ELEVATION + orbit.pitch + tilt.value));
    const az = HOME_AZIMUTH + orbit.yaw;
    const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    camera.up.set(0, 1, 0);
    camera.position.copy(pivot).addScaledVector(dir, distance);
    camera.lookAt(pivot);
    camera.left = -halfW - px * halfW; camera.right = halfW - px * halfW;
    camera.top = h - py * h; camera.bottom = -h - py * h;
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
    // Exact grid: one square per cube slot, lines on the cube edges, one lattice for every pile.
    const step = floorState.edge * gap;
    const pxPerMetre = size.height / (camera.top - camera.bottom);
    // Lines look closer together the flatter the view (0.84: the foreshortening along a cube edge at home).
    const slant = Math.max(0.15, Math.min(1, Math.abs(camera.getWorldDirection(new THREE.Vector3()).y) / 0.84));
    const cellPx = step * pxPerMetre * slant;
    u.uStep.value = step;
    u.uOffset.value = gridPhase * step;
    u.uWeights.value.fromArray(gridWeights(cellPx));
    u.uOpacity.value = floorState.opacity;
    equilibrium.visible = floorState.opacity > 0.005;
    floorState.square = visibleSquare(cellPx);
    u.uGlass.value += ((spec?.glass ?? 0.5) - u.uGlass.value) * 0.08;
  }

  function project(point) {
    const v = point.clone().project(camera);
    return { x: (v.x + 1) / 2 * size.width, y: (1 - v.y) / 2 * size.height };
  }

  // Screen box of a pile (or its tower while aligned), from its world-space corners: works at any orbit.
  function screenOf(box, dir) {
    if (!box) return null;
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    const v = new THREE.Vector3();
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = project(v.set(x, y, z));
      left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
    }
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const up = project(v.set(cx, box.max.y, cz)), down = project(v.set(cx, box.min.y, cz));
    return { centre: (left + right) / 2, bottom, top, tip: dir > 0 ? { x: up.x, y: top } : { x: down.x, y: bottom }, left, right };
  }

  function pileScreen(id) {
    const item = piles.get(id);
    if (!item || !item.count) return null;
    let b = pileBounds({ kind: item.kind, count: item.count, edge: item.edge, u: item.u, dir: item.dir, depth: item.depth, shape: item.shape, drip: item.drip, offset: item.offset });
    // While a pile stands as its counting tower, labels and hit areas follow the tower.
    if (item.grid && item.align > 0.5) b = union([b, towerBounds({ count: item.count, edge: item.edge, u: item.u, dir: item.dir, depth: item.depth, grid: item.grid })]);
    return screenOf(b, item.dir);
  }

  // One part of a hover tower (its own layers only): the point on the tower's right edge at the
  // middle of those layers, for annotation leader lines. Null unless the pile has a counting grid.
  function layerScreen(id) {
    const item = piles.get(id);
    if (!item || !item.count || !item.grid) return null;
    const { side, start = 0 } = item.grid;
    const sp = item.edge * gap, per = side * side;
    const l0 = Math.floor(start / per), l1 = Math.ceil((start + item.count) / per);
    const ys = item.dir > 0 ? [l0 * sp, l1 * sp] : [-l1 * sp, -l0 * sp];
    const half = (tileSpan(side) / 2 + 0.5) * sp;
    const ox = (item.grid.ox ?? 0) * sp, oz = (item.grid.oz ?? 0) * sp;
    const o = viewRight.clone().multiplyScalar(item.u).addScaledVector(horizontalBack, -item.depth);
    const v = new THREE.Vector3();
    let anchorR = null, anchorL = null, left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const x of [ox - half, ox + half]) for (const z of [oz - half, oz + half]) {
      const mid = project(v.set(o.x + x, (ys[0] + ys[1]) / 2, o.z + z));
      if (!anchorR || mid.x > anchorR.x) anchorR = mid;
      if (!anchorL || mid.x < anchorL.x) anchorL = mid;
      for (const y of ys) { const p = project(v.set(o.x + x, y, o.z + z)); left = Math.min(left, p.x); right = Math.max(right, p.x); top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
    }
    return { anchorR, anchorL, left, right, top, bottom, align: item.align };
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
    if (hit) return hit.object.userData.pile;
    // The cube being filled counts as a whole: its empty, outlined part responds too.
    const box = new THREE.Box3();
    for (const item of piles.values()) {
      const o = item.outlineAt;
      if (!item.interactive || !item.count || !o) continue;
      box.setFromCenterAndSize(new THREE.Vector3(o.x, o.y, o.z), new THREE.Vector3(o.size, o.size, o.size));
      if (raycaster.ray.intersectsBox(box)) return item;
    }
    return null;
  }

  function setHighlight(id) {
    for (const item of piles.values()) item.highlightTarget = item.id === id ? 1 : 0;
  }

  // Piles listed here move into their counting grids; all others return to their mounds.
  function setAligned(ids = []) {
    const set = new Set(ids);
    for (const item of piles.values()) item.alignTarget = item.fixedAlign || (item.grid && set.has(item.id)) ? 1 : 0;
    const changed = set.size !== alignedIds.size || [...set].some(id => !alignedIds.has(id));
    alignedIds = set;
    if (changed && spec) layout(true);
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
    if (flight && !reduced) {
      const p = Math.min(1, (now - flight.t0) / 1000 / flight.dur);
      const e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2; // ease in and out
      const f = flight.from;
      frame.cx = f.cx + (target.cx - f.cx) * e;
      frame.halfH = Math.exp(Math.log(f.halfH) + (Math.log(target.halfH) - Math.log(f.halfH)) * e);
      frame.yW = f.yW + (target.yW - f.yW) * e;
      frame.pivot.lerpVectors(f.pivot, target.pivot, e);
      frame.reach = Math.max(f.reach, target.reach);
      if (p >= 1) flight = null;
    } else {
      flight = null;
      frame.cx += (target.cx - frame.cx) * k;
      frame.halfH = Math.exp(Math.log(frame.halfH) + (Math.log(target.halfH) - Math.log(frame.halfH)) * k);
      frame.yW += (target.yW - frame.yW) * k;
      frame.pivot.lerp(target.pivot, k);
      frame.reach += (target.reach - frame.reach) * k;
    }
    orbit.pan.lerp(orbit.panT, reduced ? 1 : 1 - Math.exp(-dt * 14));
    zoom.value = reduced ? zoom.target : approach(zoom.value, zoom.target, 8, dt);
    lift.value = reduced ? lift.target : approach(lift.value, lift.target, 1.6, dt);
    tilt.value = reduced ? tilt.target : approach(tilt.value, tilt.target, 2.2, dt);
    orbit.yaw = reduced ? orbit.yawT : approach(orbit.yaw, orbit.yawT, 14, dt);
    orbit.pitch = reduced ? orbit.pitchT : approach(orbit.pitch, orbit.pitchT, 14, dt);
    orbit.zoom = reduced ? orbit.zoomT : Math.exp(approach(Math.log(orbit.zoom), Math.log(orbit.zoomT), 10, dt));
    updateCamera();

    for (const item of piles.values()) item.update(dt, t, reduced);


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

    cityState.p = reduced ? cityState.target : approach(cityState.p, cityState.target, 5, dt);
    city.position.copy(viewRight).multiplyScalar(cityState.u);
    cityBlocks.forEach((mesh, i) => {
      const e = cityState.edge, p = cityState.p;
      mesh.visible = p > 0.01;
      const h = mesh.userData.h * e * Math.max(p, 1e-3);
      mesh.scale.set(e * 1.5, h, e * 1.5);
      mesh.position.set(((i % 4) - 1.5) * e * 2.3, h / 2, (Math.floor(i / 4) - 1.5) * e * 2.3);
    });

    valleyState.opacity = reduced ? valleyState.target : approach(valleyState.opacity, valleyState.target, 4, dt);
    valley.visible = valleyState.opacity > 0.01;
    valley.material.opacity = valleyState.opacity * 0.22;
    valley.position.copy(viewRight).multiplyScalar(valleyState.u).addScaledVector(horizontalBack, -valleyState.depth);
    valley.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(viewRight, new THREE.Vector3(0, 1, 0), horizontalBack));
    valley.scale.set(valleyState.width / 2, valleyState.height, 1);

    floorState.opacity = reduced ? floorState.target : approach(floorState.opacity, floorState.target, 3, dt);
    terrain.update(dt, reduced, camera);
    updateEquilibrium();
    renderer.getSize(outlineSize);
    for (const material of outlineMaterials) material.resolution.copy(outlineSize);
    renderer.render(scene, camera);
    for (const fn of listeners) fn();
    requestAnimationFrame(tick);
  }

  // Orbit controls: drag to orbit (any direction), pinch or Ctrl/⌘ + scroll to zoom, double-click
  // to return home. Plain scrolling still moves the story. Touch drags orbit horizontally only, so
  // vertical swipes keep scrolling the page.
  const drag = { id: null, x: 0, y: 0, moved: false, touch: false, last: 0, pan: false };
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'pan-y';
  host.addEventListener('contextmenu', event => { if (controlsOn) event.preventDefault(); });
  host.addEventListener('pointerdown', event => {
    if (!controlsOn) return;
    // Left drag orbits; Shift + drag, right drag or middle drag moves through space (pan).
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    const pan = event.button !== 0 || event.shiftKey;
    Object.assign(drag, { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, touch: event.pointerType === 'touch', pan });
  });
  window.addEventListener('pointermove', event => {
    if (drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) { drag.moved = true; host.classList.add('orbiting'); try { host.setPointerCapture(event.pointerId); } catch { /* ignore */ } }
    drag.x = event.clientX; drag.y = event.clientY;
    if (drag.pan) {
      // Move the pivot in the screen plane: the scene follows the pointer.
      const perPx = (camera.top - camera.bottom) / camera.zoom / size.height;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
      orbit.panT.addScaledVector(right, -dx * perPx).addScaledVector(up, dy * perPx);
      return;
    }
    orbit.yawT -= dx * 0.008;
    if (!drag.touch) orbit.pitchT = Math.max(minElevation - HOME_ELEVATION, Math.min(maxElevation - HOME_ELEVATION, orbit.pitchT + dy * 0.006));
  });
  const endDrag = event => {
    if (drag.id !== event.pointerId) return;
    if (drag.moved) drag.last = performance.now();
    drag.id = null;
    host.classList.remove('orbiting');
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  host.addEventListener('dblclick', () => { if (controlsOn) resetView(); });
  function resetView() {
    const home = cameraHome();
    orbit.yawT = home.yaw; orbit.pitchT = home.pitch; orbit.zoomT = home.zoom;
    orbit.panT.set(0, 0, 0);
  }
  // Input suspension keeps the current pose for a later return to 3D.
  function setControls(on) {
    if (on === controlsOn) return;
    controlsOn = on;
    if (!on) { drag.id = null; host.classList.remove('orbiting'); }
  }

  new ResizeObserver(resize).observe(host);
  resize();
  requestAnimationFrame(tick);

  return {
    setScene,
    setAccumulation(next) {
      const current = spec.piles.find(p => p.id === next.id);
      if (!current) return;
      Object.assign(current, next);
      pile(current.id, current.kind).setTarget(current, false);
    },
    get cameraBasis() {
      const m = camera.matrixWorld.elements;
      return { right: m.slice(0, 3), up: m.slice(4, 7), direction: m.slice(8, 11) };
    },
    setZoom: value => { zoom.target = value; },
    setLift: metres => { lift.target = Math.max(0, metres); },
    get lifting() { return Math.abs(lift.value - lift.target) > 1e-3 * (1 + Math.abs(lift.target)); },
    // The ride that brings the top of these piles to `margin` px below the top of the screen.
    liftFor(ids, margin = 100) {
      let top = Infinity;
      for (const id of ids) { const sc = pileScreen(id); if (sc) top = Math.min(top, sc.top); }
      if (!Number.isFinite(top) || top >= margin) return lift.target;
      const perPx = (camera.top - camera.bottom) / camera.zoom / size.height;
      const upY = Math.max(0.2, new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).y);
      return lift.value + (margin - top) * perPx / upY;
    },
    setSplit: (ids, value) => { for (const id of ids) piles.get(id)?.setSplit(value); },
    pick,
    setHighlight,
    setAligned,
    pileScreen,
    layerScreen,
    // Load a terrain model; the scene re-frames once it has arrived.
    addTerrain: def => terrain.add(def).then(b => { if (b && spec) layout(true); return b; }),
    resetView,
    setControls,
    get controls() { return controlsOn; },
    zoomBy: f => { if (controlsOn) orbit.zoomT = Math.max(0.25, Math.min(6, orbit.zoomT * f)); },
    // True while the pointer is dragging the view, and just after (so the release isn't a click).
    get dragging() { return drag.moved && drag.id != null || performance.now() - drag.last < 250; },
    get orbited() { return Math.abs(orbit.yawT) > 0.01 || Math.abs(orbit.pitchT) > 0.01 || Math.abs(Math.log(orbit.zoomT)) > 0.01 || orbit.panT.lengthSq() > 1e-6; },
    columnU: i => (spec?.columns ? columnCentres[i] ?? null : null),
    pointScreen: (u, y) => {
      const p = project(viewRight.clone().multiplyScalar(u).add(new THREE.Vector3(0, y, 0)));
      return { centre: p.x, bottom: p.y + 18, top: p.y };
    },
    waterlineY,
    get gridSquare() { return floorState.square; }, // cubes along one side of the smallest visible grid square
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
