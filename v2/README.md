# v2: the research maps on the gem-maps engine

The same five research maps as `trackers/`, rebuilt on David Raznick's [gem-maps](https://github.com/GlobalEnergyMonitor/gem-maps) code so they load fast. Both sets run side by side for now. The plan is for these to replace `trackers/` once every map and feature has moved over.

Live, rebuilt whenever the data changes:

- https://globalenergymonitor.github.io/oil-and-gas-maps/v2/maps/goit/
- https://globalenergymonitor.github.io/oil-and-gas-maps/v2/maps/ggit/
- https://globalenergymonitor.github.io/oil-and-gas-maps/v2/maps/goget/
- https://globalenergymonitor.github.io/oil-and-gas-maps/v2/maps/ggit-goget/
- https://globalenergymonitor.github.io/oil-and-gas-maps/v2/maps/ggit-goget-gogpt/

**Status (2026-12-10):** all five maps are here. A few smaller features are still only in `trackers/`. See [What has not moved yet](#what-has-not-moved-yet).

## Where the code came from

`src/lib/`, `scripts/prep.mjs`, `scripts/fonts.mjs`, `scripts/serve-data.ts` and the Vite setup were copied from gem-maps at commit `696e7e6` (2026-11-10). It is a copy, not a link: changes he makes there do not arrive here by themselves. The engine underneath is [facetful](https://www.npmjs.com/package/facetful), his SQL engine that runs in the browser, pinned to the version gem-maps uses.

## How it differs from `trackers/`

The old maps fetch one large GeoJSON file in the browser and filter it in JavaScript. These maps build small data files ahead of time:

- `core.facetful`: what the map needs to draw, filter and count. A few hundred KB.
- `detail.facetful`: every other column, loaded in the background for the table, the cards and the hover popup.
- `lines-preview.geojson`: the routes simplified to about 100 m, drawn first.
- `lines.geojson`: every vertex of every route, swapped in when it arrives. A note at the bottom of the map says "Loading full-detail routes" until then.
- `areas.geojson`: the GOGET field outlines, on the maps that show extraction areas.
- `source.geojson`: an exact copy of the file the build read, which the download buttons cut from. A map with several sources gets all their features in one file, in the order the config lists the sources.
- `manifest.json`: when the source last changed, for the banner.

So the data is a snapshot taken when the site was built, not read live. The Pages workflow checks every hour whether a source file has changed and rebuilds if so. A route edit therefore shows up within about an hour, where `trackers/` shows it within about five minutes. Wiring goit-ggit-data-ops to trigger the build would close that gap; it needs a token secret in that repo.

## What was carried over from the interim maps

Each of these was added to gem-maps' code here, because gem-maps does not have it:

- the red "Interim map" banner with the data's last-updated time and time zone
- download buttons: all routes (the source file, byte for byte), the filtered routes, and the selected routes, with the last-updated time in the file name
- shift-click, cmd-click or ctrl-click to gather several pipelines into a selection; a plain click selects what it lands on; a click on empty map clears it
- right-click anywhere for the coordinates under the pointer, with a copy button
- a hover popup that lists each segment under the pointer with its segment name, ProjectID, route accuracy and route creator
- the red "route added by AI" note for segments whose RouteCreator is CB
- a card that describes only the segments under the click, with "show all N segments" to widen it, and a highlight that matches what the card shows
- a card you can drag
- search terms as chips: Enter adds one, a pasted list becomes several, any term can match, and "Search by" narrows the columns searched
- status colors, the status draw order, one line width for every pipeline, and the magenta highlight
- a segment with no wiki page is grouped under its own ProjectID
- exact route geometry: no simplification beyond rounding to 6 decimals, about 10 cm
- each GOGET field shown once, as its outline when it has one and otherwise as a point (`prep.areas`); gem-maps instead hangs an outline on a point and drops an outline with no point
- several source files merged into one map (`prep.source` as a list)
- one legend section per tracker on the combined maps, each with a switch that shows or hides that tracker (`scope` and `startOff` on a facet); a status tick in one section leaves the other trackers alone
- power plants drawn as squares and LNG terminals as triangles, all one size, with a pie split when a plant's units differ in status (`shapes`)
- the coordinates row in the cards

## What has not moved yet

- **The single-file fallback** (`scripts/build-standalone.mjs`). It has no equivalent here: the engine is a WebAssembly file loaded by a worker, which cannot be inlined into one HTML file.
- **Clicking a table row to open its card.** The table links the name to the wiki page instead.
- **The legend's locked width** and the **clear button in the country filter**.

## Running it locally

Needs Node 24 (the build imports the TypeScript configs directly).

```bash
cd v2
npm install
npm run data     # fetch the sources and build data/<map>/latest/ (about 20 s)
npm run dev      # then open http://localhost:5173/maps/goit/
```

`npm run data -- goit` builds one map. `npm run check` type-checks. To see what a deploy serves: `npm run stage && npm run build && npx vite preview`.

Built data (`data/`, `public/data/`) and the fonts are not in git. The fonts come from Fontshare at build time because their license does not allow putting them in a public repo.

## Layout

- `maps/<name>/config.ts`: one map. `src/lib/pipelines.ts` holds what the two pipeline maps share.
- `src/lib/config.ts`: every config option, documented.
- `src/lib/data/engine.ts`: the only code that talks to facetful.
- `src/lib/state.svelte.ts`: filters, search terms and the selection.
- `src/lib/components/`: the map, panel, card, table, banner and search box.
- `scripts/prep.mjs`: builds one map's data. `prep-all.mjs` runs it for every map, `stage.mjs` gzips the result for a deploy, `stale.mjs` is the hourly "has anything changed" check.

## Adding a map

Add `maps/<name>/` with `config.ts`, `index.html` and `main.ts` (copy `maps/goit/`), list it in `src/lib/maps.ts` and `index.html`, then `npm run data -- <name>`. The build prints warnings about the data; read them.
