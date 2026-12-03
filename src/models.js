// 3D terrain shown in the intro. The Aletsch model is built from the project's own data by
// scripts/build_aletsch_model.py (GLAMOS radar ice thickness + SGI 2023 outline).
// Mesh files (.glb/.gltf/.obj/.stl/.fbx) also work: { url, length (m), rotateX, ice }.
export const terrainModels = [
  // Bundled as a lazy raw chunk (like the CSVs in load.js), so it needs no runtime fetch().
  { url: 'aletsch_heightfield.json', raw: () => import('../data/models/aletsch_heightfield.json?raw') },
];
