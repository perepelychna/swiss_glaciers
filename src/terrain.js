// 3D terrain models (mountains and glaciers from data/models/) for the intro.
// Any .glb/.gltf/.obj/.stl/.fbx loads; it is normalised so its footprint spans `length` world
// units (metres at true scale) and its lowest point rests on y = 0. Rock renders as a dark
// translucent topographic shell with contour lines; meshes named like ice/glacier/gletscher
// render as pale glacier ice. A vertical section plane can cut the mountain open ("inside").
import * as THREE from 'three';

const ICE = /ice|glacier|gletscher|glacier_|eis/i;

function topoMaterial({ ice = false } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    clipping: true,
    uniforms: {
      uOpacity: { value: 0 },
      uStep: { value: 100 },
      uColor: { value: new THREE.Color(ice ? 0xbfdbfe : 0x7dd3fc) },
      uFill: { value: ice ? 0.32 : 0.07 },
      uTop: { value: 4000 },
    },
    vertexShader: /* glsl */`
      #include <clipping_planes_pars_vertex>
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <clipping_planes_vertex>
      }
    `,
    fragmentShader: /* glsl */`
      #include <clipping_planes_pars_fragment>
      uniform float uOpacity;
      uniform float uStep;
      uniform vec3 uColor;
      uniform float uFill;
      uniform float uTop;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        #include <clipping_planes_fragment>
        // Contour lines every uStep metres of height, about one pixel wide.
        float c = vWorld.y / uStep;
        float line = 1.0 - min(abs(fract(c - 0.5) - 0.5) / max(fwidth(c), 1e-4), 1.0);
        float light = 0.55 + 0.45 * max(dot(normalize(vNormal), normalize(vec3(0.3, 1.0, 0.5))), 0.0);
        float h = clamp(vWorld.y / uTop, 0.0, 1.0);
        float a = (uFill * light + 0.55 * line) * uOpacity;
        gl_FragColor = vec4(uColor * (0.75 + 0.35 * h), a);
      }
    `,
  });
}

// Heightfield JSON (scripts/build_aletsch_model.py): surface and bedrock grids from the GLAMOS
// radar survey. Builds two meshes (ice surface, bedrock) in metres: x = east, z = south, y = up
// with the lowest bedrock at y = 0. Also returns the ice columns for the water voxels.
function decode(b64, n) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer, 0, n);
}
async function loadHeightfield(raw) {
  const hf = JSON.parse((await raw()).default);
  const { nx, ny, cell, zmin } = hf;
  const S = decode(hf.surface, nx * ny), B = decode(hf.bed, nx * ny);
  const NO = -32768;
  const cx = (nx - 1) * cell / 2, cz = (ny - 1) * cell / 2;
  function sheet(values, ice) {
    const pos = new Float32Array(nx * ny * 3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, v = values[k];
      pos.set([i * cell - cx, (v === NO ? zmin : v) - zmin, cz - j * cell], k * 3);
    }
    const index = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      if (values[a] === NO || values[b] === NO || values[c] === NO || values[d] === NO) continue;
      index.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g);
    mesh.name = ice ? 'ice surface' : 'bedrock';
    return mesh;
  }
  const group = new THREE.Group();
  group.add(sheet(B, false), sheet(S, true));
  const columns = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (S[k] === NO) continue;
    columns.push({ x: i * cell - cx, z: cz - j * cell, bed: B[k] - zmin, ice: Math.max(0, S[k] - B[k]) });
  }
  group.userData = { heightfield: true, columns, cell, meta: hf };
  return group;
}

async function loadAny(url, raw) {
  const ext = url.split('?')[0].split('.').pop().toLowerCase();
  if (ext === 'json') return loadHeightfield(raw);
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    return (await new GLTFLoader().loadAsync(url)).scene;
  }
  if (ext === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    return new OBJLoader().loadAsync(url);
  }
  if (ext === 'fbx') {
    const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
    return new FBXLoader().loadAsync(url);
  }
  if (ext === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const geometry = await new STLLoader().loadAsync(url);
    return new THREE.Mesh(geometry);
  }
  throw new Error(`Unsupported model format: ${ext}`);
}

export function createTerrain(scene, { voxels: makeVoxels } = {}) {
  const root = new THREE.Group();
  root.visible = false;
  // Turned about the vertical axis through the model's centre (root is centred on the origin).
  const spinner = new THREE.Group();
  spinner.add(root);
  scene.add(spinner);
  const cut = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1e9); // section plane, off by default
  const materials = [];
  const state = { opacity: 0, target: 0, cut: 0, cutTarget: 0, bounds: null, loading: new Map(), loaded: new Set(), water: 0, waterTarget: 0, spin: 0, spinTarget: 0 };
  // Water voxels: the glacier's ice as water equivalent (× 0.9), stacked in each 100 m column from
  // the bedrock up, in the same 1'000'000 m³ (1 billion litre) cubes the rest of the story uses.
  let voxels = null;

  async function add({ url, raw, length = 20000, rotateX = 0, ice = null }) {
    if (state.loaded.has(url) || state.loading.has(url)) return state.loading.get(url);
    const job = loadAny(url, raw).then(object => {
      if (rotateX) object.rotation.x = rotateX; // Z-up exports (most GIS/DEM tools) stand up with −π/2
      object.updateMatrixWorld(true);
      object.traverse(child => {
        if (!child.isMesh) return;
        if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals();
        const isIce = ice ?? ICE.test(`${child.name} ${child.material?.name ?? ''}`);
        child.material = topoMaterial({ ice: isIce });
        child.material.clippingPlanes = [cut];
        child.renderOrder = isIce ? 7 : 6;
        materials.push(child.material);
      });
      root.add(object);
      if (object.userData.heightfield) {
        // True scale: the radar grid is already in metres, so it is not rescaled.
        state.bounds = new THREE.Box3().setFromObject(root);
        const top = state.bounds.max.y;
        for (const m of materials) { m.uniforms.uStep.value = 50; m.uniforms.uTop.value = top; }
        if (makeVoxels) buildVoxels(object.userData.columns);
        state.loaded.add(url);
        return state.bounds;
      }
      // Normalise: footprint spans `length`, centred on the origin, lowest point on y = 0.
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const s = length / Math.max(size.x, size.z, 1e-6);
      root.scale.multiplyScalar(s);
      const box2 = new THREE.Box3().setFromObject(root);
      const centre = box2.getCenter(new THREE.Vector3());
      root.position.x -= centre.x; root.position.z -= centre.z; root.position.y -= box2.min.y;
      root.updateMatrixWorld(true);
      state.bounds = new THREE.Box3().setFromObject(root);
      const top = state.bounds.max.y;
      for (const m of materials) { m.uniforms.uStep.value = Math.max(10, top / 24); m.uniforms.uTop.value = top; }
      state.loaded.add(url);
      return state.bounds;
    }).catch(error => { console.warn('Terrain model failed to load', url, error); return null; });
    state.loading.set(url, job);
    return job;
  }

  function buildVoxels(columns) {
    const edge = 100 /* cbrt(1'000'000 m³) */, sp = edge * 1.045;
    const cells = [];
    for (const c of columns) {
      const water = c.ice * 0.9 / edge; // stacked water height in cubes
      for (let n = 0; n < Math.ceil(water - 1e-6); n++) cells.push({ x: c.x, z: c.z, y: c.bed + n * sp, h: Math.min(1, water - n) });
    }
    voxels = makeVoxels(cells.length);
    voxels.cells = cells;
    voxels.edge = edge;
    root.add(voxels.mesh);
    state.voxelCount = cells.length;
  }

  function writeVoxels() {
    if (!voxels) return;
    const { mesh, cells, edge } = voxels;
    const m = new THREE.Matrix4();
    const w = state.water;
    // Fill rises from the bedrock: each cube fills once the water reaches its level.
    let count = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const level = Math.max(0, Math.min(1, w * 6 - (c.y - state.bounds.min.y) / Math.max(1, state.bounds.max.y - state.bounds.min.y) * 5)) * c.h;
      if (level <= 0.002) continue;
      m.makeScale(edge * 0.98, edge * level, edge * 0.98).setPosition(c.x, c.y + edge * level / 2, c.z);
      mesh.setMatrixAt(count++, m);
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    add,
    get voxelCount() { return state.voxelCount ?? 0; },
    get bounds() { return state.bounds; },
    // show: 0…1 visibility · cut: 0 (whole mountain) … 1 (cut open through its middle)
    set({ show = 0, cut: c = 0, water = 0, spin = 0 } = {}) { state.target = show; state.cutTarget = c; state.waterTarget = water; state.spinTarget = spin; },
    update(dt, reduced, camera) {
      const k = reduced ? 1 : 1 - Math.exp(-dt * 3.5);
      state.opacity += (state.target - state.opacity) * k;
      state.cut += (state.cutTarget - state.cut) * k;
      state.spin += (state.spinTarget - state.spin) * k;
      spinner.rotation.y = state.spin;
      const before = state.water;
      state.water += (state.waterTarget - state.water) * (reduced ? 1 : 1 - Math.exp(-dt * 1.6));
      if (Math.abs(state.water - before) > 1e-4 || (voxels && voxels.mesh.count === 0 && state.water > 0.01)) writeVoxels();
      if (voxels) voxels.mesh.visible = state.water > 0.01 && state.opacity > 0.01;
      root.visible = state.opacity > 0.01 && Boolean(state.bounds);
      for (const m of materials) m.uniforms.uOpacity.value = state.opacity;
      if (state.bounds && camera) {
        // The section plane faces the camera and sweeps from in front of the mountain to its middle.
        const n = new THREE.Vector3(); camera.getWorldDirection(n); n.y = 0; n.normalize();
        const centre = state.bounds.getCenter(new THREE.Vector3());
        const r = state.bounds.getSize(new THREE.Vector3()).length() / 2;
        const p = centre.clone().addScaledVector(n, -r * (1 - state.cut));
        cut.setFromNormalAndCoplanarPoint(n, p);
      }
    },
  };
}
