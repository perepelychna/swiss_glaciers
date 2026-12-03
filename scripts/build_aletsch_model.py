"""Build the intro's 3D Aletsch model from the project's own data.

Inputs (data/):
  icethickness_2020_r2020/B36-26_aletsch_vaw-archiv.txt  GPR survey points: surface and bedrock elevation (LV95)
  inventory_sgi2023_r2026/SGI_2023.gpkg                  SGI 2023 outline of B36-26 (Grosser Aletschgletscher)
Output:
  data/models/aletsch_heightfield.json  surface + bedrock grids (metres, 100 m cells), NaN-free inside the outline

The surveyed profiles are interpolated linearly between points; cells inside the outline but outside
the survey hull take the nearest measured value. Run: python3 scripts/build_aletsch_model.py
"""
import base64, json, sqlite3, sys
from pathlib import Path
import numpy as np
from scipy.interpolate import griddata
from shapely import wkb, contains_xy
from shapely.geometry import shape

root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
data = root / 'data'
CELL = 100.0

# 1) outline from the GeoPackage (GPKG blob = header + WKB)
con = sqlite3.connect(data / 'inventory_sgi2023_r2026/SGI_2023.gpkg')
blob, name, area = con.execute('select geom, name, area_km2 from SGI_2023_glaciers where "sgi-id" = ?', ('B36-26',)).fetchone()
flags = blob[3]
env = [0, 32, 48, 48, 64][(flags >> 1) & 7]
outline = wkb.loads(bytes(blob[8 + env:]))

# 2) survey points
pts = np.loadtxt(data / 'icethickness_2020_r2020/B36-26_aletsch_vaw-archiv.txt', comments='#', usecols=(3, 4, 6, 7), dtype=float)
xy, surf, bed = pts[:, :2], pts[:, 2], pts[:, 3]

# 3) grid over the outline
x0, y0, x1, y1 = outline.bounds
nx, ny = int(np.ceil((x1 - x0) / CELL)) + 1, int(np.ceil((y1 - y0) / CELL)) + 1
gx, gy = np.meshgrid(x0 + np.arange(nx) * CELL, y0 + np.arange(ny) * CELL)
inside = contains_xy(outline, gx, gy)

def grid(values):
    lin = griddata(xy, values, (gx, gy), method='linear')
    near = griddata(xy, values, (gx, gy), method='nearest')
    g = np.where(np.isnan(lin), near, lin)
    return g

S, B = grid(surf), grid(bed)
B = np.minimum(B, S)  # bedrock never above the surface
thick = np.where(inside, S - B, 0)
vol = float(thick.sum() * CELL * CELL)

def pack(a):
    q = np.where(inside, np.round(a), -32768).astype('<i2')
    return base64.b64encode(q.tobytes()).decode()

out = {
    'name': name, 'sgi': 'B36-26', 'crs': 'EPSG:2056', 'cell': CELL, 'nx': nx, 'ny': ny, 'x0': x0, 'y0': y0,
    'zmin': float(B[inside].min()), 'zmax': float(S[inside].max()), 'area_km2': area,
    'ice_volume_km3': round(vol / 1e9, 2), 'points': int(len(pts)),
    'surface': pack(S), 'bed': pack(B),
    'outline': [[round(x), round(y)] for x, y in outline.simplify(20).exterior.coords] if outline.geom_type == 'Polygon'
               else [[round(x), round(y)] for x, y in max(outline.geoms, key=lambda g: g.area).simplify(20).exterior.coords],
    'source': 'GLAMOS ice thickness 2020 (VAW-ETH, DOI 10.18750/icethickness.2020.r2020) · SGI 2023 outline',
}
(dst := data / 'models').mkdir(exist_ok=True)
(dst / 'aletsch_heightfield.json').write_text(json.dumps(out, separators=(',', ':')))
print(f'{name}: {nx}×{ny} cells, {inside.sum()} inside, ice ≈ {vol/1e9:.2f} km³, z {out["zmin"]:.0f}–{out["zmax"]:.0f} m')
