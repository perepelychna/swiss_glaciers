# Glaciers, Cube by Cube

**Team:** Olena Perepelychna, Khulan Erdenepurev

## About

An interactive scrollytelling page that measures Swiss glaciers in the same unit as everyday water use: one cube is one billion litres. It starts with a year of water for one Zürich resident, the City of Zürich and all of Switzerland, then sets it against the winter snow, summer melt and stored ice of five glaciers (Great Aletsch, Allalin, Schwarzberg, Giétro and Gries), year by year from 1985 to 2025, in 3D and in 2D.

## How to open

The folder is a complete static website. Serve it with any static web host or local web server and open `index.html`. Nothing needs to be installed.

## Data sources

- **Glacier mass balance:** GLAMOS, Swiss Glacier Mass Balance (fixed-date), release 2025. https://doi.org/10.18750/massbalance.2025.r2025
- **Glacier outlines and areas:** GLAMOS, Swiss Glacier Inventory 2023 (SGI 2023). https://doi.org/10.18750/inventory.sgi2023.r2026. The ice stock of each glacier is an estimate from its GLAMOS area (area–volume scaling, 0.90 density ratio).
- **3D model of Great Aletsch Glacier:** GLAMOS ice thickness 2020 (VAW-ETH), radar survey points. https://doi.org/10.18750/icethickness.2020.r2020, with the SGI 2023 outline.
- **Map of Switzerland:** swisstopo, swissBOUNDARIES3D. https://www.swisstopo.admin.ch/en/landscape-model-swissboundaries3d
- **Zürich water use per resident:** Canton of Zürich, open data (opendata.swiss), 2023.
- **Zürich population:** Swiss Federal Statistical Office (FSO), permanent resident population, 2025.
- **Swiss public drinking-water production:** Swiss Federal Statistical Office (FSO), environmental statistics, 2024.

All data files are bundled into the JavaScript in `assets/`, so the page makes no network requests for data.

## Credits

- **Libraries:** [D3](https://d3js.org) (ISC licence) and [Three.js](https://threejs.org) (MIT licence), bundled locally with [Vite](https://vite.dev).
- **Fonts:** system fonts only (Georgia, Helvetica Neue / Arial, the system monospace font); no font files are loaded.
