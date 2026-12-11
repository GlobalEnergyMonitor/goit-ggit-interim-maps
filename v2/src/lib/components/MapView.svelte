<script lang="ts">
  import MapMenu from './MapMenu.svelte';
  import MapKey from './MapKey.svelte';
  import { onMount } from 'svelte';
  import mapboxgl from 'mapbox-gl';
  import 'mapbox-gl/dist/mapbox-gl.css';
  import type { TrackerState, MapHooks } from '../state.svelte';
  import type { TrackerData } from '../data/engine';
  import { dataUrl, fetchData } from '../data/source';
  import type { ProjectionName } from '../config';
  import { CirclesLayer, allowCustomLayers } from '../map/circles';
  import { PickIndex } from '../map/pick';
  import { Marks } from '../map/marks';
  import { MAPBOX_TOKEN, mapboxStyle, BASEMAPS, DEFAULT_BASEMAP, initialZoom, SPIN, loadViewChoice, saveViewChoice, type BasemapName } from '../site';
  import { hexToRgb } from '../theme/colors';
  import { formatCoordinates, copyText } from '../copy';

  let { tracker }: { tracker: TrackerState } = $props();
  // the tracker (and its config) is fixed for the page's lifetime
  // svelte-ignore state_referenced_locally
  const config = tracker.config;

  let container: HTMLDivElement;
  let map: mapboxgl.Map;
  // the reader's last choice (any map), else the map's own default
  const saved = loadViewChoice();
  let projection: ProjectionName = $state(saved.projection ?? config.view.projection);
  let basemap: BasemapName = $state(saved.basemap ?? 'default');
  /** the map draws circles sized by capacity (the key says so) */
  let sized = $state(false);
  const HIGHLIGHT = config.highlightColor ?? '#FE4F2D';
  const HIT = config.hitArea ?? 5;

  // the globe's surroundings: GEM midnight with faint stars, so the white controls and panel stand apart
  const SPACE_FOG = { color: 'rgb(186, 210, 235)', 'high-color': 'rgb(36, 92, 223)', 'space-color': '#002430', 'horizon-blend': 0.02, 'star-intensity': 0.35 };

  const PROJECTIONS: { name: ProjectionName; label: string }[] = [
    { name: 'globe', label: 'Globe' },
    { name: 'mercator', label: 'Mercator' },
  ];

  onMount(() => {
    mapboxgl.accessToken = MAPBOX_TOKEN;
    map = new mapboxgl.Map({
      container,
      style: mapboxStyle(basemap) as any,
      projection: projection as any,
      center: config.view.center,
      zoom: initialZoom(window.innerWidth) + (config.view.zoomBy ?? 0),
      attributionControl: false,
    });
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.boxZoom.disable(); // shift+click adds to the selection; box zoom would swallow it
    (window as any).gemMap = map; // for debugging and the preview scripts

    const styleLoaded = new Promise<void>(res => map.once('style.load', () => res()));
    map.on('style.load', () => {
      allowCustomLayers(map);
      map.setFog({ ...(map.getFog() ?? {}), ...SPACE_FOG } as any);
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container);

    tracker.start(data => attach(data, styleLoaded));
    return () => { ro.disconnect(); map.remove(); };
  });

  function attach(data: TrackerData, styleLoaded: Promise<void>): MapHooks {
    // colour slots: one per distinct colour (values sharing a colour share a pie slice), then "other"
    const hexes = [...new Set([...Object.values(config.color.values), config.color.other ?? '#8f8f8e'])];
    const slotOfValue = [...Object.values(config.color.values), config.color.other ?? '#8f8f8e'].map(h => hexes.indexOf(h));
    const slot = new Uint8Array(data.n);
    for (let i = 0; i < data.n; i++) slot[i] = slotOfValue[data.colorIdx[i]];
    // units drawn as lines or areas, or as shaped markers (config.shapes), get no circle
    const include = data.line || data.shape ? Uint8Array.from({ length: data.n }, (_, i) => (data.line?.[i] || data.shape?.[i] ? 0 : 1)) : null;
    const marks = new Marks({ n: data.n, lon: data.lon, lat: data.lat, capacity: data.capacity, pid: data.pid, slot, include });
    const onTop = (config.circles.onTop ?? []).map(v => config.color.values[v]).filter(Boolean).map(h => hexes.indexOf(h));
    // a lines-only map (e.g. oil pipelines) has no circles layer
    const layer = marks.n === 0 ? null : new CirclesLayer(marks,
      { palette: hexes.map(hexToRgb), highlight: hexToRgb(HIGHLIGHT), opacity: config.circles.opacity,
        minRadius: config.circles.minRadius, maxRadius: config.circles.maxRadius,
        highZoomMinRadius: config.circles.highZoomMinRadius, highZoomMaxRadius: config.circles.highZoomMaxRadius,
        lowZoomFade: config.circles.lowZoomFade, onTop });
    const picker = layer ? new PickIndex(marks.lon, marks.lat) : null;
    sized = !!layer && config.showCapacity !== false;
    // with a light copy of the lines (data.linesPreview), draw that first and swap the full lines in when they arrive
    const preview = !!config.data.lines && !!config.data.linesPreview;
    const linesFile = config.data.lines ? fetchData(dataUrl(config, preview ? 'linesPreview' : 'lines')) : null;

    const ready = Promise.all([styleLoaded, linesFile]).then(([, linesBuf]) => new Promise<void>(res => {
      map.addSource('gem-satellite', { type: 'raster', url: 'mapbox://mapbox.satellite', tileSize: 256 });
      map.addLayer({ id: 'gem-satellite', type: 'raster', source: 'gem-satellite', layout: { visibility: basemap === 'satellite' ? 'visible' : 'none' } });
      if (config.data.outlines) addOutlines(marks);
      if (config.data.areas) addAreas(data);
      if (linesBuf) addLines(data, JSON.parse(new TextDecoder().decode(linesBuf)));
      if (layer) map.addLayer(layer);
      if (data.shape) addShapes(data);
      // sections that start switched off: hide their units before the first frame
      if (tracker.mask) applyMask(tracker.mask);
      map.addSource('gem-labels', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'gem-labels', type: 'symbol', source: 'gem-labels', minzoom: config.labelMinZoom,
        layout: {
          // beside the circle whatever its size: `off` is its radius in ems, set per label
          'text-field': ['get', 'name'], 'text-size': 11,
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': ['get', 'off'],
          'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-optional': true, 'text-max-width': 12,
        },
        paint: { 'text-color': '#002430', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
      });
      map.once('idle', () => res());
    }));

    ready.then(() => {
      wireEvents(data, marks, layer, picker);
      startSpin();
      if (preview) {
        fetchData(dataUrl(config, 'lines'))
          .then(buf => {
            (map.getSource('gem-lines') as mapboxgl.GeoJSONSource).setData(JSON.parse(new TextDecoder().decode(buf)));
            linesFull = true;
          })
          .catch(e => { tracker.error = `Could not load the full-detail lines; the map is showing simplified ones: ${e?.message ?? e}`; });
      }
    });

    function applyMask(mask: Uint8Array | null) {
      layer?.setVisible(mask); filterOutlines(marks, mask); filterLines(data, mask); filterAreas(data, mask); drawShapes(data, mask); scheduleLabels();
    }
    return {
      ready,
      setMask: applyMask,
      highlight(idxs) { layer?.setHighlight(marks.marksOf(idxs)); highlightLines(data, idxs); highlightAreas(data, idxs); highlightShapes(data, idxs); },
      fit(idxs) { fitTo(data, idxs); },
    };
  }

  // ---- outlines (e.g. mine areas): under the circles, shown while their plant has a visible unit ----

  function addOutlines(marks: Marks) {
    const colors = ['match', ['get', 'c'], ...Object.entries(config.color.values).flat(), config.color.other ?? '#8f8f8e'];
    map.addSource('gem-outlines', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'gem-outlines-fill', type: 'fill', source: 'gem-outlines', paint: { 'fill-color': colors as any, 'fill-opacity': 0.3 } });
    map.addLayer({ id: 'gem-outlines-line', type: 'line', source: 'gem-outlines', paint: { 'line-color': colors as any, 'line-width': 1, 'line-opacity': 0.8 } });
    fetchData(dataUrl(config, 'outlines'))
      .then(buf => {
        (map.getSource('gem-outlines') as mapboxgl.GeoJSONSource).setData(JSON.parse(new TextDecoder().decode(buf)));
        filterOutlines(marks, null);
      })
      .catch(e => console.warn('outlines not loaded:', e));
  }

  function filterOutlines(marks: Marks, mask: Uint8Array | null) {
    if (!config.data.outlines || !map.getLayer('gem-outlines-fill')) return;
    let filter: any = null;
    if (mask) {
      const pids = new Set<number>();
      for (let k = 0; k < marks.n; k++) if (marks.visible[k]) pids.add(marks.pid[k]);
      filter = ['in', ['get', 'pid'], ['literal', [...pids]]];
    }
    map.setFilter('gem-outlines-fill', filter);
    map.setFilter('gem-outlines-line', filter);
  }

  // ---- lines (e.g. pipeline segments): units in their own right, under the circles ----

  const LINE_LAYERS = ['gem-lines', 'gem-line-labels'];
  /** the full-detail lines are in (always true without a preview) */
  let linesFull = $state(!(config.data.lines && config.data.linesPreview));

  function addLines(data: TrackerData, fc: any) {
    const L = config.lines!;
    const colors = ['match', ['get', 'c'], ...Object.entries(config.color.values).flat(), config.color.other ?? '#8f8f8e'];
    // width linear in capacity between the smallest and largest line capacity (as the old maps)
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < data.n; i++) if (data.line![i] && data.capacity[i] > 0) { lo = Math.min(lo, data.capacity[i]); hi = Math.max(hi, data.capacity[i]); }
    const byCap = (a: number, b: number) => (lo < hi ? ['interpolate', ['linear'], ['get', 'w'], lo, a, hi, b] : a);
    // zoom must be the outermost interpolation, so the highlight's wider line is its own expression
    const width = (pad: number) => ['interpolate', ['linear'], ['zoom'],
      1, byCap(L.minWidth + pad, L.maxWidth + pad), 10, byCap(L.highZoomMinWidth + pad, L.highZoomMaxWidth + pad)];
    map.addSource('gem-lines', { type: 'geojson', data: fc });
    // which line is on top: the configured status order (unlisted statuses underneath), else capacity
    const order = L.sortOrder?.length
      ? ['match', ['get', 'c'], ...L.sortOrder.flatMap((v, k) => [v, k + 1]), 0]
      : ['get', 'w'];
    const layout = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': order } as any;
    map.addLayer({ id: 'gem-lines', type: 'line', source: 'gem-lines', layout, paint: { 'line-color': colors as any, 'line-width': width(0) as any, 'line-opacity': L.opacity } });
    map.addLayer({ id: 'gem-lines-hl', type: 'line', source: 'gem-lines', layout, filter: ['==', ['get', 'i'], -1],
      paint: { 'line-color': HIGHLIGHT, 'line-width': width(2) as any } });
    map.addLayer({
      id: 'gem-line-labels', type: 'symbol', source: 'gem-lines', minzoom: L.labelMinZoom,
      layout: {
        'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-size': 11, 'symbol-spacing': 400,
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-optional': true,
      },
      paint: { 'text-color': '#002430', 'text-halo-color': '#ffffff', 'text-halo-width': 1.2 },
    });
  }

  function filterLines(data: TrackerData, mask: Uint8Array | null) {
    if (!data.line || !map.getLayer('gem-lines')) return;
    let filter: any = null;
    if (mask) {
      const idxs: number[] = [];
      for (let i = 0; i < data.n; i++) if (mask[i] && data.line[i] === 1) idxs.push(i);
      filter = ['in', ['get', 'i'], ['literal', idxs]];
    }
    for (const id of LINE_LAYERS) map.setFilter(id, filter);
  }

  function highlightLines(data: TrackerData, idxs: number[]) {
    if (!data.line || !map.getLayer('gem-lines-hl')) return;
    map.setFilter('gem-lines-hl', ['in', ['get', 'i'], ['literal', idxs.filter(i => data.line![i] === 1)]]);
  }

  // ---- areas (e.g. extraction-area outlines): units in their own right, drawn as fills under everything ----

  function addAreas(data: TrackerData) {
    const colors = ['match', ['get', 'c'], ...Object.entries(config.color.values).flat(), config.color.other ?? '#8f8f8e'];
    map.addSource('gem-areas', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    // fills only: at world zoom an outline on every area swamps the fill it traces
    map.addLayer({ id: 'gem-areas', type: 'fill', source: 'gem-areas', paint: { 'fill-color': colors as any, 'fill-opacity': 0.35 } });
    map.addLayer({ id: 'gem-areas-hl', type: 'line', source: 'gem-areas', filter: ['==', ['get', 'i'], -1],
      paint: { 'line-color': HIGHLIGHT, 'line-width': 2 } });
    // not awaited: the map is usable while the outlines come in
    fetchData(dataUrl(config, 'areas'))
      .then(buf => {
        (map.getSource('gem-areas') as mapboxgl.GeoJSONSource).setData(JSON.parse(new TextDecoder().decode(buf)));
        filterAreas(data, tracker.mask);
      })
      .catch(e => { tracker.error = `Could not load the area outlines: ${e?.message ?? e}`; });
  }

  function filterAreas(data: TrackerData, mask: Uint8Array | null) {
    if (!data.line || !map.getLayer('gem-areas')) return;
    let filter: any = null;
    if (mask) {
      const idxs: number[] = [];
      for (let i = 0; i < data.n; i++) if (mask[i] && data.line[i] === 2) idxs.push(i);
      filter = ['in', ['get', 'i'], ['literal', idxs]];
    }
    map.setFilter('gem-areas', filter);
  }

  function highlightAreas(data: TrackerData, idxs: number[]) {
    if (!data.line || !map.getLayer('gem-areas-hl')) return;
    map.setFilter('gem-areas-hl', ['in', ['get', 'i'], ['literal', idxs.filter(i => data.line![i] === 2)]]);
  }

  // ---- shaped markers (config.shapes): one size whatever the capacity, the shape telling the tracker.
  // Units of one plant at one spot share a marker; when their colours differ it is a pie clipped to the shape. ----

  const SHAPE_PX = 32; // drawn at this size, scaled down by icon-size
  let shapeGroups: { units: number[]; lon: number; lat: number; shape: number }[] = [];
  let shapeGroupOf: Int32Array | null = null;
  const madeIcons = new Set<string>();

  function shapePath(ctx: CanvasRenderingContext2D, shape: 'square' | 'triangle') {
    const s = SHAPE_PX, pad = 3;
    ctx.beginPath();
    if (shape === 'square') ctx.rect(pad + 2, pad + 2, s - 2 * pad - 4, s - 2 * pad - 4);
    else { ctx.moveTo(s / 2, pad); ctx.lineTo(s - pad, s - pad - 1); ctx.lineTo(pad, s - pad - 1); ctx.closePath(); }
  }
  /** an icon for a marker whose units have these colour slices (colour -> share of the whole) */
  function shapeIcon(shape: 'square' | 'triangle', slices: [string, number][]): string {
    const name = `gem-${shape}-${slices.map(([c, f]) => `${c}:${Math.round(f * 24)}`).join('_')}`;
    if (madeIcons.has(name)) return name;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SHAPE_PX;
    const ctx = canvas.getContext('2d')!;
    ctx.save();
    shapePath(ctx, shape);
    ctx.clip();
    let from = -Math.PI / 2; // slices clockwise from 12 o'clock, like the circles' pies
    for (const [color, share] of slices) {
      const to = from + share * 2 * Math.PI;
      ctx.beginPath(); ctx.moveTo(SHAPE_PX / 2, SHAPE_PX / 2); ctx.arc(SHAPE_PX / 2, SHAPE_PX / 2, SHAPE_PX, from, to); ctx.closePath();
      ctx.fillStyle = color; ctx.fill();
      from = to;
    }
    ctx.restore();
    shapePath(ctx, shape);
    ctx.strokeStyle = 'rgb(0 0 0 / 0.35)'; ctx.lineWidth = 1; ctx.stroke();
    map.addImage(name, ctx.getImageData(0, 0, SHAPE_PX, SHAPE_PX));
    madeIcons.add(name);
    return name;
  }

  function addShapes(data: TrackerData) {
    // group the shaped units by plant and spot
    const key = new Map<string, number>();
    shapeGroupOf = new Int32Array(data.n).fill(-1);
    shapeGroups = [];
    for (let i = 0; i < data.n; i++) {
      if (!data.shape![i]) continue;
      const k = `${data.pid[i]}|${data.lon[i]}|${data.lat[i]}`;
      let g = key.get(k);
      if (g === undefined) { g = shapeGroups.length; key.set(k, g); shapeGroups.push({ units: [], lon: data.lon[i], lat: data.lat[i], shape: data.shape![i] }); }
      shapeGroups[g].units.push(i);
      shapeGroupOf[i] = g;
    }
    const [r0, r1] = config.shapeRadius ?? [2, 6];
    map.addSource('gem-shapes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'gem-shapes-hl', type: 'circle', source: 'gem-shapes', filter: ['==', ['get', 'g'], -1],
      paint: { 'circle-color': HIGHLIGHT, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, r0 + 3, 10, r1 + 4] as any } });
    map.addLayer({ id: 'gem-shapes', type: 'symbol', source: 'gem-shapes',
      layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 1, (2 * r0 + 2) / SHAPE_PX, 10, (2 * r1 + 2) / SHAPE_PX] as any } });
    drawShapes(data, tracker.mask);
  }

  /** the shaped markers of the visible units, their pies cut from those units' colours */
  function drawShapes(data: TrackerData, mask: Uint8Array | null) {
    const src = map.getSource('gem-shapes') as mapboxgl.GeoJSONSource | undefined;
    if (!src || !data.shape) return;
    const hexes = [...Object.values(config.color.values), config.color.other ?? '#8f8f8e'];
    const features: any[] = [];
    shapeGroups.forEach((grp, g) => {
      const weight = new Map<string, number>();
      let total = 0;
      for (const i of grp.units) {
        if (mask && !mask[i]) continue;
        const w = data.capacity[i] > 0 ? data.capacity[i] : 1e-9; // a unit with no capacity still colours a marker that has nothing else
        weight.set(hexes[data.colorIdx[i]], (weight.get(hexes[data.colorIdx[i]]) ?? 0) + w);
        total += w;
      }
      if (!weight.size) return;
      const shape = config.shapes![grp.shape - 1].shape;
      const icon = shapeIcon(shape, [...weight].map(([c, w]) => [c, w / total]));
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [grp.lon, grp.lat] }, properties: { g, icon } });
    });
    src.setData({ type: 'FeatureCollection', features });
  }

  function highlightShapes(data: TrackerData, idxs: number[]) {
    if (!shapeGroupOf || !map.getLayer('gem-shapes-hl')) return;
    const gs = [...new Set(idxs.map(i => shapeGroupOf![i]).filter(g => g >= 0))];
    map.setFilter('gem-shapes-hl', ['in', ['get', 'g'], ['literal', gs]]);
  }

  /** units drawn by Mapbox's own layers (lines, areas, shaped markers) under a screen point, topmost first */
  function pickNative(x: number, y: number, mask: Uint8Array | null): number[] {
    const layers = ['gem-shapes', 'gem-lines', 'gem-areas'].filter(id => map.getLayer(id));
    if (!layers.length) return [];
    const r = HIT, out: number[] = [];
    for (const f of map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers })) {
      const p = (f as any).properties;
      // a line or area crossing several tiles comes back once per tile
      const units = f.layer?.id === 'gem-shapes' ? shapeGroups[Number(p.g)].units.filter(i => !mask || mask[i]) : [Number(p.i)];
      for (const i of units) if (!out.includes(i)) out.push(i);
    }
    return out;
  }

  // ---- interaction ----

  let labelTimer = 0;
  let scheduleLabels = () => {};

  function wireEvents(data: TrackerData, marks: Marks, layer: CirclesLayer | null, picker: PickIndex | null) {
    // hover only shows the pointer: a name popup misled when zoomed out, where one click lists many projects
    let hoverFrame = 0, lastMove: { x: number; y: number } | null = null;

    // what is under a screen point: its plants (topmost first) and the units hit
    const under = (x: number, y: number) => {
      const hits = picker && layer ? picker.pick(map, layer, x, y) : [];
      const pids: number[] = [], units: number[] = [];
      for (const k of hits) {
        if (!pids.includes(marks.pid[k])) pids.push(marks.pid[k]);
        for (const i of data.unitsOf(marks.pid[k])) if (marks.markOf[i] === k && !units.includes(i)) units.push(i);
      }
      for (const i of pickNative(x, y, tracker.mask)) {
        if (!pids.includes(data.pid[i])) pids.push(data.pid[i]);
        if (!units.includes(i)) units.push(i);
      }
      return { pids, units };
    };

    // Hover: the pointer, and (config.hover) a popup naming the units under it. Each unit gets its own
    // entry, so overlapping segments of one pipeline are listed separately.
    const hoverPopup = config.hover ? new mapboxgl.Popup({ closeButton: false, closeOnClick: false, className: 'hover-popup' }) : null;
    let hoverKey = '';
    const HOVER_LIMIT = 4;
    const esc = (v: string) => v.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const clearHover = () => { hoverKey = ''; hoverPopup?.remove(); };
    function hoverHtml(units: number[]): string {
      const h = config.hover!, cols = data.hover ?? {};
      const val = (field: string | undefined, i: number) => (field ? (cols[field]?.[i] ?? '').trim() : '');
      const entries = units.slice(0, HOVER_LIMIT).map(i => {
        let t = esc(data.names?.[i] ?? '');
        if (val(h.segment, i)) t += `<br/><span class="segment-name">${esc(val(h.segment, i))}</span>`;
        if (val(h.id, i)) t += `<br/><span class="hover-popup-id">${esc(h.idLabel ?? h.id!)}: ${esc(val(h.id, i))}</span>`;
        for (const f of h.fields ?? []) {
          const v = val(f.field, i);
          if (v && v !== '--') t += `<br/><span class="hover-popup-id">${esc(f.label)}: ${esc(v)}</span>`;
        }
        if (config.flag && val(config.flag.field, i) === config.flag.value) t += `<br/><span class="flag-note">${esc(config.flag.text)}</span>`;
        return t;
      });
      let html = entries.join('<hr class="hover-popup-divider"/>');
      if (units.length > HOVER_LIMIT) html += `<div class="hover-popup-id">+ ${units.length - HOVER_LIMIT} more nearby</div>`;
      return html;
    }

    map.on('mousemove', e => {
      lastMove = e.point;
      const lngLat = e.lngLat;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!lastMove) return;
        const { units } = under(lastMove.x, lastMove.y);
        map.getCanvas().style.cursor = units.length ? 'pointer' : '';
        if (!hoverPopup) return;
        if (!units.length || !data.names) { clearHover(); return; }
        const key = units.join(',');
        if (key !== hoverKey) { hoverKey = key; hoverPopup.setHTML(hoverHtml(units)); } // not on every pixel
        hoverPopup.setLngLat(lngLat).addTo(map);
      });
    });
    map.getCanvas().addEventListener('mouseleave', () => { lastMove = null; map.getCanvas().style.cursor = ''; clearHover(); });

    map.on('click', e => {
      const { pids, units } = under(e.point.x, e.point.y);
      const ev = e.originalEvent;
      // shift/ctrl/cmd-click gathers plants into a lasting selection (for "download selected") without opening a card
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) { tracker.togglePicked(pids); return; }
      // a plain click selects what it lands on; on empty map it clears the selection and closes the card
      tracker.select(pids, units);
    });

    // Right-click: the coordinates under the pointer, ready to copy. macOS delivers ctrl+click as this
    // event (never as a click), so with ctrl held it is a selection click instead.
    const coordsPopup = new mapboxgl.Popup({ closeButton: true, closeOnClick: true, className: 'coordinates-popup' });
    map.on('contextmenu', e => {
      e.originalEvent.preventDefault();
      if (e.originalEvent.ctrlKey) { tracker.togglePicked(under(e.point.x, e.point.y).pids); return; }
      const text = formatCoordinates(e.lngLat.lng, e.lngLat.lat);
      const box = document.createElement('div');
      const span = document.createElement('span');
      span.className = 'copyable-coords';
      span.textContent = text;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-button';
      btn.textContent = 'copy coordinates';
      btn.addEventListener('click', () => copyText(btn, text));
      box.append(span, btn);
      clearHover();
      coordsPopup.setLngLat(e.lngLat).setDOMContent(box).addTo(map);
    });

    scheduleLabels = () => {
      clearTimeout(labelTimer);
      labelTimer = window.setTimeout(() => updateLabels(data, marks, layer, picker), 60);
    };
    map.on('moveend', scheduleLabels);
    data.detailReady.then(scheduleLabels, () => {});
  }

  function updateLabels(data: TrackerData, marks: Marks, layer: CirclesLayer | null, picker: PickIndex | null) {
    const src = map.getSource('gem-labels') as mapboxgl.GeoJSONSource | undefined;
    if (!src) return;
    if (!layer || !picker || map.getZoom() < config.labelMinZoom || !data.names) { src.setData({ type: 'FeatureCollection', features: [] }); return; }
    const seen = new Set<number>();
    const features: { type: 'Feature'; geometry: { type: 'Point'; coordinates: [number, number] }; properties: { name: string; off: number } }[] = [];
    const zoom = map.getZoom();
    for (const k of picker.inView(map, layer, 4000)) {
      if (seen.has(marks.pid[k])) continue;
      seen.add(marks.pid[k]);
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [marks.lon[k], marks.lat[k]] }, properties: { name: data.names[marks.first[k]], off: (layer.radiusAt(k, zoom) + 3) / 11 } });
      if (features.length >= 1500) break;
    }
    src.setData({ type: 'FeatureCollection', features });
  }

  function fitTo(data: TrackerData, idxs: ArrayLike<number>) {
    if (!idxs.length) return;
    let w = Infinity, e = -Infinity, s = Infinity, n = -Infinity;
    const b = data.bbox;
    for (let k = 0; k < idxs.length; k++) {
      const i = idxs[k];
      w = Math.min(w, b ? b.x0[i] : data.lon[i]); e = Math.max(e, b ? b.x1[i] : data.lon[i]);
      s = Math.min(s, b ? b.y0[i] : data.lat[i]); n = Math.max(n, b ? b.y1[i] : data.lat[i]);
    }
    stopSpin();
    if (e - w > 300) { map.easeTo({ center: [0, (s + n) / 2], zoom: initialZoom(window.innerWidth) + (config.view.zoomBy ?? 0) }); return; }
    map.fitBounds([[w, s], [e, n]], { padding: 60, maxZoom: 8, duration: 1200 });
  }

  // ---- spinning globe, until the first interaction ----

  let interacted = false;
  const spinAllowed = config.view.spin && new URLSearchParams(location.search).get('spin') !== '0';

  function startSpin() {
    if (!spinAllowed) return;
    const stop = () => stopSpin();
    for (const ev of ['mousedown', 'touchstart', 'wheel', 'dragstart'] as const) map.on(ev, stop);
    map.on('moveend', spinStep);
    spinStep();
  }
  function stopSpin() {
    if (interacted) return;
    interacted = true;
    map.off('moveend', spinStep);
    map.stop();
  }
  function spinStep() {
    if (interacted || projection !== 'globe') return;
    const zoom = map.getZoom();
    if (zoom >= SPIN.maxZoom) return;
    let perSecond = 360 / SPIN.secondsPerRevolution;
    if (zoom > SPIN.slowZoom) perSecond *= (SPIN.maxZoom - zoom) / (SPIN.maxZoom - SPIN.slowZoom);
    const center = map.getCenter();
    center.lng -= perSecond;
    map.easeTo({ center, duration: 1000, easing: n => n });
  }

  // ---- map buttons ----

  function setProjection(p: ProjectionName) {
    if (p === projection) return;
    projection = p;
    saveViewChoice({ projection: p as 'globe' | 'mercator' });
    if (p !== 'globe') stopSpin();
    map.setProjection(p as any);
    allowCustomLayers(map);
    map.triggerRepaint();
  }

  function setBasemap(b: BasemapName) {
    if (b === basemap) return;
    basemap = b;
    saveViewChoice({ basemap: b });
    // satellite lies over the default basemap; every other choice swaps the imported style
    const style = BASEMAPS.find(x => x.name === b)?.style ?? DEFAULT_BASEMAP;
    if (map.getLayer('gem-satellite')) map.setLayoutProperty('gem-satellite', 'visibility', b === 'satellite' ? 'visible' : 'none');
    map.updateImport('basemap', style);
    map.once('style.import.load', () => map.setFog({ ...(map.getFog() ?? {}), ...SPACE_FOG } as any));
  }
</script>

<div class="map" bind:this={container}></div>
{#if tracker.view === 'map' && !tracker.loading}<MapKey {tracker} {sized} />{/if}
<div class="map-buttons" role="toolbar" aria-label="Map options">
  {#if import.meta.env.VITE_MAP_MENU !== '0'}<MapMenu slug={config.slug} />{/if}
  <div class="seg" role="group" aria-label="Projection">
    {#each PROJECTIONS as p}
      <button class:on={projection === p.name} aria-pressed={projection === p.name} onclick={() => setProjection(p.name)}>{p.label}</button>
    {/each}
  </div>
  <div class="seg" role="group" aria-label="Basemap">
    {#each BASEMAPS as b}
      <button class:on={basemap === b.name} aria-pressed={basemap === b.name} onclick={() => setBasemap(b.name)}>{b.label}</button>
    {/each}
  </div>
</div>

{#if !linesFull && !tracker.loading}<p class="loading-lines" role="status">Loading full-detail routes…</p>{/if}

<style>
  .map { position: absolute; inset: 0; }
  .loading-lines {
    position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); z-index: 3; margin: 0; pointer-events: none;
    background: rgb(255 255 255 / 0.94); border-radius: 6px; box-shadow: var(--shadow); padding: 0.25rem 0.6rem; font-size: 0.78rem; color: var(--text-muted);
  }
  /* the popups are Mapbox's own elements, outside this component's scope */
  :global(.hover-popup) { pointer-events: none; } /* click-through, so it can't steal the mousemove that keeps it open */
  :global(.hover-popup .mapboxgl-popup-content) { padding: 0.45rem 0.6rem; font: 600 0.82rem/1.3 var(--font); color: var(--text); max-width: 22rem; }
  :global(.hover-popup .segment-name) { color: #9aa5a8; font-weight: 500; }
  :global(.hover-popup .hover-popup-id) { color: var(--text-muted); font-weight: 450; font-size: 0.76rem; }
  :global(.hover-popup .hover-popup-divider) { margin: 0.3rem 0; border: 0; border-top: 1px solid var(--border); }
  :global(.flag-note) { color: #c74a48; font-weight: 600; font-size: 0.78rem; }
  :global(.coordinates-popup .mapboxgl-popup-content) { padding: 0.55rem 1.6rem 0.5rem 0.7rem; font: 0.85rem/1.3 var(--font); color: var(--text); }
  :global(.coordinates-popup .copyable-coords) { display: block; font-variant-numeric: tabular-nums; user-select: all; }
  :global(.copy-button) {
    font: inherit; font-size: 0.78rem; background: none; border: 0; padding: 0; margin-top: 0.15rem; cursor: pointer;
    color: var(--interactive); text-decoration: underline;
  }
  .map-buttons { position: absolute; top: 10px; right: 10px; display: flex; gap: 8px; z-index: 2; }
  /* a phone: the demo map menu drops to its own row under the buttons */
  @media (max-width: 700px) {
    .map-buttons { left: 10px; flex-wrap: wrap; justify-content: flex-end; }
    .map-buttons > :global(select) { order: 1; }
  }
  .seg { display: flex; box-shadow: var(--shadow); border-radius: 6px; overflow: hidden; }
  button {
    font: inherit; font-size: 0.8rem; font-weight: 500; border: 0; padding: 0.35rem 0.7rem; cursor: pointer;
    background: var(--gem-white); color: var(--text);
  }
  .seg button + button { border-left: 1px solid var(--border); }
  button.on { background: var(--interactive); color: var(--gem-white); }
  button:focus-visible { outline: 2px solid var(--highlight); outline-offset: -2px; }
</style>
