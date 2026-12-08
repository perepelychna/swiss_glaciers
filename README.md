# Prototype Specification: Swiss Glaciers

## General

- **Project:** Experimental scrollytelling about urban water consumption and Swiss glacier mass balance.
- **Technology:** Vite, vanilla JavaScript and D3. Three.js powers the cube test scene.
- **Data:** All data files are in the `data/` folder. Use only this data; do not invent values.

## How this specification is organized

- The provisional screens each have a folder in `screens/`, numbered in narrative order.
- Each screen folder contains a `README.md` with the description of that screen, plus one or more photos of the paper prototype.
- **All images in a screen folder belong to that screen.** `screen.jpg` is the main photo; additional photos show other states of the same screen (e.g. `state_no-data.jpg`).

## Local prototype

Use Node.js 22.12 or newer. From the project root, run:

```sh

```

Open the address
npm install
npm run dev
printed by Vite. The main route (`/`) is a six-chapter, two-axis scrollytelling story on a full-bleed orthographic Three.js stage:

1. **Individual** (1 cube = one day of one Zürich resident, 0.262 m³), 2. **Building** (40–80 residents, 1 cube = 20 m³), 3. **City** (five cities, 1 cube = 34'560 m³), 4. **City vs. Glacier** (2024/25 net loss, 1 macro cube = 27 city cubes = 933'120 m³), 5. **Seasonal explorer** (Aletsch, Rhône, Findelen, Silvretta, Gries) (white winter ice above the 0 m³ waterline, cyan summer melt below, D3 year scrubber for 1984/85–2024/25 with hatched gaps), 6. **5-glacier arena** (shared scale, Volume or Specific Balance view).

Scroll vertically between chapters (or use the top pills, the right rail, or ArrowUp/ArrowDown). Inside a chapter, use the ‹ › buttons, the selectors, ArrowLeft/ArrowRight or a horizontal trackpad swipe. Hover or click cubes in chapters 04–06 (or use the Inspect buttons) for exact values. Reduced motion switches to instant transitions; without WebGL all values remain in the HTML panels. Open `/overview.html` for the Task 06 plots and exact observations table.

Calculation code is DOM-free: `src/story-model.js` (volumes, cubes, remainders, gaps, nearest observed year), `src/format.js` (Swiss apostrophe formatting) and `src/pile.js` (stable cube stacking order). Rendering lives in `src/stage.js` (Three.js), `src/histogram.js` (D3) and `src/story.js` (HUD, controls, input). The earlier Milestone 1–4 modules (`main.js`, `water-story.js`, `cube-scene.js`) are kept but no longer used by `index.html`.

Run `npm test` for checks against the supplied CSVs and `npm run build` to build both pages. See [PLAN.md](PLAN.md) for the approved roadmap. The screen descriptions below the project root are provisional references for future milestones.

The overview uses GLAMOS's fixed-date [Swiss Glacier Mass Balance, release 2025](https://doi.org/10.18750/massbalance.2025.r2025). Years are labelled by the end of the hydrological year. Balances are shown in millimetres of water equivalent. City estimates use the supplied population and daily use figures, with the Zürich rate from municipality 261 in the 2023 cantonal CSV.

## Publishing (static hand-in)

`npm run build` writes the finished static site to `publish/` (relative paths, all data and libraries bundled, lowercase file names). `public/README.md` and `public/preview.png` are copied into it. To test it, serve only that folder, for example `cd publish && python3 -m http.server 8080`, and open http://localhost:8080. The `publish/` folder can be dragged onto any static web host as is.
