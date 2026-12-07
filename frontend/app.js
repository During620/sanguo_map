/* Local-only WebGIS client. All narrative claims come from generated local source evidence. */
const $ = (id) => document.getElementById(id);
const PAGE_LABELS = { overview: "时空总览", reader: "原著阅读", people: "人物行踪", analysis: "战争分析", places: "历史地名", network: "知识网络", findings: "研究发现", assistant: "地图问答", protection: "数据保护" };
const EVENT_LABELS = { war: "战争", movement: "行军", politics: "政治", alliance: "结盟", appointment: "任职", death: "死亡" };
const STATUS_LABELS = { OK: "唯一坐标", MULTIPLE_MATCHES: "多候选", NO_MATCH: "未匹配", NOT_RUN_LIMIT: "未运行", COORDINATE_FAILURE: "坐标异常" };
const MAP_HOME = { center: [33.5, 110], zoom: 4.5 };
// 地形底图与三国疆域（250 年）。底图是真正的瓦片金字塔（z4–z6），切法见 scripts/build_terrain_tiles.py
const TERRAIN_TILE_URL = "frontend/data/tiles/{z}/{x}/{y}.webp?v=2";
const TERRAIN_TILE_MIN = 4;
const TERRAIN_TILE_MAX = 6;
const TERRAIN_BOUNDS = [[5.616, 50.625], [58.814, 157.5]];
// 经纬网：缩放级别 → 网格间隔（度）
const GRATICULE_STEPS = [[3, 10], [4, 10], [5, 5], [6, 5], [7, 2], [8, 2], [9, 1]];
const TERRITORY_URL = "frontend/data/historical/three_kingdoms_250.geojson?v=2";
const TIMELINE_URL = "frontend/data/historical/kingdoms_timeline.geojson?v=2";
const ZHOU_URL = "frontend/data/historical/zhou_boundaries.geojson?v=1";
// 章 → 年：按原著重大事件锚定，中间线性插值（184 黄巾起事 … 280 三家归晋）
const CHAPTER_YEARS = [[1,184],[4,190],[9,192],[14,196],[20,200],[26,200],[30,202],[34,207],[42,208],[50,208],[56,210],[59,212],[63,214],[68,216],[72,219],[78,220],[81,221],[84,222],[88,224],[93,228],[101,234],[106,238],[110,249],[112,252],[116,263],[118,265],[119,280]];
const EVENT_COLORS = {
  war: ["#a3301d", "#571a0f"],
  movement: ["#3f6472", "#1d333d"],
  politics: ["#8a6a3a", "#4b371b"],
  alliance: ["#5c6b53", "#313d2c"],
  appointment: ["#6d4b52", "#3b2529"],
  death: ["#3a3a35", "#1d1d19"]
};
const TERRITORY_LINE = { han: "#8a7850", wei: "#3f5a75", shu: "#7a3a2d", wu: "#3c5539", jin: "#57496b" };
function chapterYear(ordinal) {
  const c = Math.max(1, Math.min(119, Number(ordinal) || 1));
  for (let i = 0; i < CHAPTER_YEARS.length - 1; i++) {
    const [c1, y1] = CHAPTER_YEARS[i], [c2, y2] = CHAPTER_YEARS[i + 1];
    if (c >= c1 && c <= c2) return c2 === c1 ? y1 : Math.round(y1 + (y2 - y1) * (c - c1) / (c2 - c1));
  }
  return CHAPTER_YEARS[CHAPTER_YEARS.length - 1][1];
}
const TERRITORY_STYLE = {
  "魏": { fill: "#6b8cae", line: "#3f5a75" },
  "蜀": { fill: "#b25b4a", line: "#7a3a2d" },
  "吴": { fill: "#5d7e5a", line: "#3c5539" }
};
const ui = { pageScroll: {}, readerFont: 18, placePage: 1, pageSize: 50, graphSelection: null, trackIndex: -1, trackBounds: null, trackLabels: [], trackMarkers: new Map(), selectedEvent: null };
function icon(name) { return `<svg class="icon" aria-hidden="true"><use href="#icon-${name}"/></svg>`; }
function bindRecordAction(node, action) {
  node.tabIndex = 0;
  node.setAttribute("role", "button");
  node.addEventListener("click", action);
  node.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); action(); } });
}
function paragraphText(id) { return state.paragraphTexts?.get(id) || ""; }
const state = { page: "overview", chapters: [], places: [], placeMentions: [], placeMentionsByParagraph: new Map(), people: [], peopleMentions: [], peopleMentionsByParagraph: new Map(), events: [], times: [], geocodes: [], analysis: {}, build: {}, basemap: {}, historical: null, timeline: null, zhou: null, territoryYear: 184, territoryPeriod: "", eventGeo: null, bufferGeo: null, kdeGeo: null, trackGeo: null, selectedChapter: 1, selectedText: "", placeFilter: "all", contributions: [], chapterPlaying: false, chapterTimer: null, maps: {}, layers: {} };

async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
async function jsonl(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const text = await response.text();
  return text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function number(value) { return new Intl.NumberFormat("zh-CN").format(Number(value || 0)); }
function escapeHTML(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
function toast(message) { const node = $("toast"); node.textContent = message; node.classList.add("show"); clearTimeout(toast.timer); toast.timer = setTimeout(() => node.classList.remove("show"), 2400); }
function byChapter(rows, chapter) { return rows.filter(row => row.chapter_order === chapter); }
function paragraphOrder(event) { return event.narrative_order || event.chapter_order * 1e6 + event.paragraph_order; }
function findChapter(id) { return state.chapters.find(row => row.chapter_id === id); }
function geocodeByName(name) { return state.geocodeIndex?.get(name) || state.geocodes.find(row => row.historical_toponym === name); }

async function optionalJson(url) {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function bundledData() {
  const base = "data/";
  const [core, events, mentions, geocoding, admin, county, world, historical] = await Promise.all([
    optionalJson(base + "core.json"), optionalJson(base + "events.json"), optionalJson(base + "mentions.json"),
    optionalJson(base + "geocodes.json"), optionalJson(base + "basemap-admin.json"),
    optionalJson(base + "basemap-county.json"), optionalJson(base + "basemap-world.json"),
    optionalJson(TERRITORY_URL)
  ]);
  if (!core) return null;
  if (!events || !mentions || !geocoding || !admin || !county || !world) throw new Error("站点数据分片不完整");
  return {
    chapters: core.chapters, people: core.people, personMentions: mentions.characterMentions,
    placeMentions: mentions.placeMentions, places: core.places, events: events.events, times: core.times,
    geocodes: geocoding.geocodes, build: core.build, analysis: core.analysis, contributions: core.contributions || [], eventGeo: core.eventGeo,
    bufferGeo: core.bufferGeo, kdeGeo: events.kdeGeo, trackGeo: core.trackGeo,
    countries: world.countries, rivers: world.rivers, lakes: world.lakes,
    adminProvince: admin.adminProvince, adminCity: admin.adminCity, adminCounty: county.adminCounty,
    historical
  };
}

async function legacyData() {
  const base = "data/";
  const [chapters, people, personMentions, placeMentions, places, events, times, geocodes, build, analysis, eventGeo, bufferGeo, kdeGeo, trackGeo, countries, rivers, lakes, adminProvince, adminCity, adminCounty, historical] = await Promise.all([
    json(base + "processed/chapters.json"), json(base + "extracted/characters.json"),
    jsonl(base + "extracted/character_mentions.jsonl"), jsonl(base + "extracted/place_mentions.jsonl"),
    json(base + "extracted/places.json"), jsonl(base + "extracted/event_candidates.jsonl"),
    jsonl(base + "extracted/time_expressions.jsonl"), jsonl(base + "extracted/geocoding_results.jsonl"),
    json("outputs/logs/build_manifest.json"), json("outputs/analysis/analysis_summary.json"),
    json("outputs/geojson/event_candidates_resolved.geojson"), json("outputs/geojson/battlefield_buffers.geojson"),
    json("outputs/geojson/war_candidate_kde.geojson"), json("outputs/geojson/character_narrative_tracks.geojson"),
    json("frontend/data/basemap/countries.geojson"),
    json("frontend/data/basemap/rivers.geojson"), json("frontend/data/basemap/lakes.geojson"),
    json("frontend/data/basemap/china_admin_2024/province.geojson"),
    json("frontend/data/basemap/china_admin_2024/city.geojson"),
    json("frontend/data/basemap/china_admin_2024/county.geojson"),
    optionalJson(TERRITORY_URL)
  ]);
  return { chapters, people, personMentions, placeMentions, places, events, times, geocodes, build, analysis, eventGeo, bufferGeo, kdeGeo, trackGeo, countries, rivers, lakes, adminProvince, adminCity, adminCounty, historical };
}

const DATA_BASE = "data/";

function indexParagraphs(chapters) {
  const map = new Map();
  for (const chapter of chapters) {
    if (!chapter || typeof chapter.body !== "string") continue;
    chapter.body.split(/\n[\t ]*\n+/).filter(text => text.length).forEach((text, index) => {
      map.set(`${chapter.chapter_id}_p_${String(index + 1).padStart(4, "0")}`, text);
    });
  }
  return map;
}

function indexMentions() {
  state.placeMentionsByParagraph = new Map();
  state.peopleMentionsByParagraph = new Map();
  for (const row of state.placeMentions) {
    if (!state.placeMentionsByParagraph.has(row.paragraph_id)) state.placeMentionsByParagraph.set(row.paragraph_id, []);
    state.placeMentionsByParagraph.get(row.paragraph_id).push(row);
  }
  for (const row of state.peopleMentions) {
    if (!state.peopleMentionsByParagraph.has(row.paragraph_id)) state.peopleMentionsByParagraph.set(row.paragraph_id, []);
    state.peopleMentionsByParagraph.get(row.paragraph_id).push(row);
  }
}

// 首屏只等这一小份：正文、人物提及、事件明细、郡界全部挪到后台再补
async function loadCriticalData() {
  const [core, historical, zhou] = await Promise.all([
    optionalJson(DATA_BASE + "core.json"),
    optionalJson(TERRITORY_URL),
    optionalJson(ZHOU_URL)
  ]);
  if (!core) return null;
  return { core, historical, zhou };
}

async function loadData() {
  const critical = await loadCriticalData().catch(error => { console.error(error); return null; });
  if (critical) {
    const { core, historical, zhou } = critical;
    Object.assign(state, {
      chapters: core.chapters, people: core.people, places: core.places ?? [], times: core.times,
      build: core.build, analysis: core.analysis, eventGeo: core.eventGeo,
      bufferGeo: core.bufferGeo, trackGeo: core.trackGeo,
      historical, zhou,
      basemap: {
        countries: { type: "FeatureCollection", features: [] },
        rivers: { type: "FeatureCollection", features: [] },
        lakes: { type: "FeatureCollection", features: [] },
        adminProvince: null, adminCity: null, adminCounty: null
      }
    });
    state.paragraphTexts = indexParagraphs(core.chapters);
    state.staged = true;
    $("load-status").textContent = "地图已就绪，正在补全数据…";
    $("reader-chapter-count").textContent = `${core.chapters.length} 章`;
    return;
  }
  // 本地开发时没有 data/*.json，回退到仓库根目录的原始布局，一次性载入
  const data = await legacyData();
  Object.assign(state, {
    chapters: data.chapters, people: data.people, peopleMentions: data.personMentions,
    placeMentions: data.placeMentions, places: data.places, events: data.events, times: data.times, contributions: data.contributions || [],
    geocodes: data.geocodes, build: data.build, analysis: data.analysis, eventGeo: data.eventGeo,
    bufferGeo: data.bufferGeo, kdeGeo: data.kdeGeo, trackGeo: data.trackGeo,
    historical: data.historical,
    timeline: await optionalJson(TIMELINE_URL),
    zhou: await optionalJson(ZHOU_URL),
    basemap: { countries: data.countries, rivers: data.rivers, lakes: data.lakes, adminProvince: data.adminProvince, adminCity: data.adminCity, adminCounty: data.adminCounty }
  });
  state.paragraphTexts = indexParagraphs(data.chapters);
  state.geocodeIndex = new Map(data.geocodes.map(row => [row.historical_toponym,row]));
  indexMentions();
  state.staged = false;
  $("load-status").textContent = "站点数据已载入";
  $("reader-chapter-count").textContent = `${data.chapters.length} 章`;
}

const loadOptional = url => optionalJson(url).catch(() => null);

// 地图画出来之后再跑：时间轴、事件明细、地名坐标、人物提及、章节正文
async function loadDeferredData() {
  if (!state.staged) return;
  const [timeline, events, geocodes, mentions, bodies, places, world] = await Promise.all([
    loadOptional(TIMELINE_URL),
    loadOptional(DATA_BASE + "events.json"),
    loadOptional(DATA_BASE + "geocodes.json"),
    loadOptional(DATA_BASE + "mentions.json"),
    loadOptional(DATA_BASE + "bodies.json"),
    loadOptional(DATA_BASE + "places.json"),
    loadOptional(DATA_BASE + "basemap-world.json")
  ]);
  if (timeline) state.timeline = timeline;
  if (places?.places) state.places = places.places;
  if (world) {
    state.basemap.countries = world.countries;
    state.basemap.rivers = world.rivers;
    state.basemap.lakes = world.lakes;
    for (const map of Object.values(state.maps)) {
      const layers = map._atlasBaseLayers;
      if (!layers) continue;
      layers.countries?.addData(world.countries);
      layers.rivers?.addData(world.rivers);
      layers.lakes?.addData(world.lakes);
      if (typeof applyAtlasMapTheme === "function") applyAtlasMapTheme(map);
    }
  }
  if (events) { state.events = events.events || []; state.kdeGeo = events.kdeGeo || null; }
  if (geocodes) {
    state.geocodes = geocodes.geocodes || [];
    state.geocodeIndex = new Map(state.geocodes.map(row => [row.historical_toponym, row]));
  }
  if (mentions) {
    state.peopleMentions = mentions.characterMentions || [];
    state.placeMentions = mentions.placeMentions || [];
    indexMentions();
  }
  if (bodies?.chapters) {
    const byId = new Map(bodies.chapters.map(row => [row.chapter_id, row.body]));
    for (const chapter of state.chapters) {
      if (!chapter.body && byId.has(chapter.chapter_id)) chapter.body = byId.get(chapter.chapter_id);
    }
    state.paragraphTexts = indexParagraphs(state.chapters);
  }
  $("load-status").textContent = "站点数据已载入";
  refreshAfterDeferred();
}

function refreshAfterDeferred() {
  const jobs = [
    () => refreshTerritory(chapterYear(state.selectedChapter), true),
    renderChapterEvents, drawOverviewMap, renderPlaces, fillPeopleSelectors, renderFindings, drawNetwork, renderBufferCards,
    () => { if (typeof cockpitRefreshData === "function") cockpitRefreshData(); }
  ];
  for (const job of jobs) {
    try { job(); } catch (error) { console.error("[补全数据后重绘]", error); }
  }
  if (state.page === "reader") {
    try { renderReaderChapter(state.selectedChapter); } catch (error) { console.error(error); }
  }
}

function setupNavigation() {
  document.querySelectorAll(".nav-item").forEach(button => button.addEventListener("click", () => showPage(button.dataset.page)));
  $("menu-toggle").addEventListener("click", () => {
    const open = $("main-nav").classList.toggle("open");
    $("menu-toggle").setAttribute("aria-expanded", String(open));
    $("menu-toggle").setAttribute("aria-label", open ? "关闭导航" : "打开导航");
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      $("main-nav").classList.remove("open");
      $("menu-toggle").setAttribute("aria-expanded", "false");
      $("menu-toggle").setAttribute("aria-label", "打开导航");
    }
  });
  document.addEventListener("click", event => {
    if (!event.target.closest(".topbar") && $("main-nav").classList.contains("open")) {
      $("main-nav").classList.remove("open");
      $("menu-toggle").setAttribute("aria-expanded", "false");
      $("menu-toggle").setAttribute("aria-label", "打开导航");
    }
  });
  window.addEventListener("hashchange", () => { const name = location.hash.slice(1); if (Object.hasOwn(PAGE_LABELS, name)) showPage(name, false); });
}
function showPage(name, updateHash = true) {
  if (!PAGE_LABELS[name]) return;
  // 数据保护页只对管理员开放，直接改地址栏也进不去
  if (name === "protection" && typeof isAdmin === "function" && !isAdmin()) { if (updateHash) history.replaceState(null, "", "#overview"); name = "overview"; }
  const previous = state.page;
  if (previous !== name) ui.pageScroll[previous] = window.scrollY;
  state.page = name;
  document.body.classList.toggle("is-cockpit", name === "overview");
  if (name !== "overview") document.body.classList.remove("map-focus");
  if (name !== "overview") stopChapterPlayback();
  if (name !== "people") stopTrackPlayback();
  $("current-page-label").textContent = PAGE_LABELS[name];
  document.title = `${PAGE_LABELS[name]} · 三国演义时空地图`;
  document.querySelectorAll(".page").forEach(node => node.classList.toggle("active", node.id === `page-${name}`));
  document.querySelectorAll(".nav-item").forEach(node => {
    node.classList.toggle("active", node.dataset.page === name);
    if (node.dataset.page === name) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  $("main-nav").classList.remove("open");
  $("menu-toggle").setAttribute("aria-expanded", "false");
  $("menu-toggle").setAttribute("aria-label", "打开导航");
  if (updateHash) history.replaceState(null, "", `#${name}`);
  setTimeout(() => Object.values(state.maps).forEach(map => map?.invalidateSize()), 40);
  if (name === "network") drawNetwork();
  if (name === "analysis") renderAnalysisMap();
  if (name === "overview") selectChapter(state.selectedChapter);
  if (name === "reader") renderReaderChapter(state.selectedChapter);
  if (name === "people") drawTracks();
  if (previous !== name) window.scrollTo({ top: ui.pageScroll[name] || 0, behavior: "instant" });
  if (typeof updateCockpitNavigation === "function") updateCockpitNavigation();
}

// —— 经纬网：跟着瓦片走的网格，缩放越大网格越密，格线旁边带度注 ——
function graticuleStep(zoom) {
  let step = 10;
  for (const [z, value] of GRATICULE_STEPS) if (zoom >= z) step = value;
  return step;
}

// —— 经纬网：整张图一块画布，随地图平移缩放重绘；度注只标在地图边缘 ——
const GraticuleOverlay = L.Layer.extend({
  onAdd(map) {
    this._map = map;
    const canvas = this._canvas = L.DomUtil.create("canvas", "graticule-canvas");
    canvas.setAttribute("aria-hidden", "true");
    map.getPane("base-grid").appendChild(canvas);
    map.on("move zoom viewreset resize", this._draw, this);
    this._draw();
    return this;
  },
  onRemove(map) {
    map.off("move zoom viewreset resize", this._draw, this);
    L.DomUtil.remove(this._canvas);
    this._canvas = null;
    return this;
  },
  _draw() {
    const map = this._map;
    const canvas = this._canvas;
    if (!map || !canvas) return;
    const size = map.getSize();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(size.x * ratio) || canvas.height !== Math.round(size.y * ratio)) {
      canvas.width = Math.round(size.x * ratio);
      canvas.height = Math.round(size.y * ratio);
      canvas.style.width = size.x + "px";
      canvas.style.height = size.y + "px";
    }
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    const step = graticuleStep(map.getZoom());
    const bounds = map.getBounds();
    ctx.lineWidth = 1;
    ctx.font = "10px KaiTi, STKaiti, serif";
    ctx.fillStyle = "rgba(122,98,66,.62)";
    ctx.textBaseline = "top";
    for (let lon = Math.ceil(bounds.getWest() / step) * step; lon <= bounds.getEast(); lon += step) {
      const x = Math.round(map.latLngToContainerPoint([0, lon]).x) + .5;
      const major = Math.abs(((lon % (step * 3)) + step * 3) % (step * 3)) < 1e-6;
      ctx.strokeStyle = major ? "rgba(120,96,64,.42)" : "rgba(136,116,84,.22)";
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, size.y); ctx.stroke();
      const label = Math.abs(lon) + "°" + (lon >= 0 ? "E" : "W");
      ctx.fillText(label, x + 3, 3);
      ctx.fillText(label, x + 3, size.y - 14);
    }
    for (let lat = Math.ceil(bounds.getSouth() / step) * step; lat <= bounds.getNorth(); lat += step) {
      const y = Math.round(map.latLngToContainerPoint([lat, 0]).y) + .5;
      const major = Math.abs(((lat % (step * 3)) + step * 3) % (step * 3)) < 1e-6;
      ctx.strokeStyle = major ? "rgba(120,96,64,.42)" : "rgba(136,116,84,.22)";
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size.x, y); ctx.stroke();
      ctx.fillText(lat + "°N", 4, y - 12);
    }
  }
});

// —— 瓦片编号：把当前 z/x/y 的瓦片边界画出来，说明每块都是独立请求的栅格 ——
const TileIndexLayer = L.GridLayer.extend({
  createTile(coords) {
    const size = this.getTileSize();
    const div = L.DomUtil.create("div", "tile-index");
    div.style.width = `${size.x}px`;
    div.style.height = `${size.y}px`;
    const span = L.DomUtil.create("span", "", div);
    span.textContent = `${coords.z}/${coords.x}/${coords.y}`;
    return div;
  }
});

function scaleDenominator(lat, zoom) {
  const metersPerPixel = 156543.03392 * Math.cos(lat * Math.PI / 180) / 2 ** zoom;
  return metersPerPixel * 3779.5275;
}

function setAtlasMode(map, mode) {
  const layers = map._atlasBaseLayers || {};
  map._atlasMode = mode;
  if (layers.terrain) {
    if (mode === "vector") { if (map.hasLayer(layers.terrain)) map.removeLayer(layers.terrain); }
    else if (!map.hasLayer(layers.terrain)) layers.terrain.addTo(map);
  }
  const vector = mode === "vector";
  layers.lakes?.setStyle({ fillOpacity: vector ? 0 : .85, weight: vector ? 1 : .5, color: vector ? "#6d8b96" : "#a3b8ae" });
  layers.rivers?.setStyle({ weight: vector ? 1.25 : .85, opacity: vector ? .95 : .8, color: vector ? "#5f8492" : "#8fa9b5" });
  layers.countries?.setStyle({ opacity: vector ? 1 : .75, weight: vector ? 1.1 : .8 });
  map.getContainer().dataset.atlasMode = mode;
  for (const button of map.getContainer().querySelectorAll(".map-mode-toggle button")) {
    button.classList.toggle("active", button.dataset.mode === mode);
  }
}

function attachAtlasHud(map) {
  const container = map.getContainer();
  const hud = L.DomUtil.create("div", "map-hud", container);

  const toggle = L.DomUtil.create("div", "map-mode-toggle", hud);
  toggle.innerHTML = '<button type="button" data-mode="raster" class="active">栅格</button><button type="button" data-mode="vector">矢量</button>';
  toggle.setAttribute("role", "group");
  toggle.setAttribute("aria-label", "底图显示方式");
  L.DomEvent.disableClickPropagation(toggle);
  toggle.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (button) setAtlasMode(map, button.dataset.mode);
  });

  const readout = L.DomUtil.create("div", "map-coord-readout", hud);
  readout.textContent = "移动鼠标查看坐标";
  const update = (latlng) => {
    if (!latlng) return;
    const zoom = map.getZoom();
    // 瓦片编号按标准 XYZ 公式算，不受地图像素原点影响
    const tileZoom = Math.round(zoom);
    const tileSpan = 2 ** tileZoom;
    const tileX = Math.floor((latlng.lng + 180) / 360 * tileSpan);
    const latRad = latlng.lat * Math.PI / 180;
    const tileY = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * tileSpan);
    const scale = Math.round(scaleDenominator(latlng.lat, zoom));
    readout.textContent = `${Math.abs(latlng.lng).toFixed(2)}°${latlng.lng >= 0 ? "E" : "W"}  ${Math.abs(latlng.lat).toFixed(2)}°${latlng.lat >= 0 ? "N" : "S"}  1:${scale.toLocaleString("zh-CN")}`;
    readout.title = `瓦片 ${tileZoom}/${tileX}/${tileY} · 图幅 G-${tileZoom}-${tileX}-${tileY} · 比例尺 1:${scale.toLocaleString("zh-CN")}`;
  };
  map.on("mousemove", event => update(event.latlng));
  map.on("zoomend", () => update(map.getCenter()));
  update(map.getCenter());

  window.addEventListener("resize", () => map.invalidateSize());
  map._coordReadout = readout;
  map._modeToggle = toggle;
  map._hud = hud;
}

function mapWithGrid(elementId, center = [35, 105], zoom = 3.7) {
  const map = L.map(elementId, { zoomControl: false, attributionControl: true, preferCanvas: true, minZoom: 3, maxZoom: 9, zoomSnap: .25, maxBounds: [[0, 40], [64, 165]], maxBoundsViscosity: .8 }).setView(center, zoom);
  L.control.zoom({ position: "bottomright", zoomInTitle: "放大地图", zoomOutTitle: "缩小地图" }).addTo(map);
  for (const [name, zIndex] of [["base-terrain", 140], ["base-land", 200], ["base-territory", 210], ["base-territory-edge", 212], ["base-zhou", 214], ["base-water", 220], ["base-grid", 230]]) {
    map.createPane(name);
    map.getPane(name).style.zIndex = String(zIndex);
  }
  map.getPane("base-grid").style.pointerEvents = "none";
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.attributionControl.addAttribution("地形：SRTM / GMTED2010（公有领域）· 三国疆域：Cliopatria（CC BY 4.0）· 水系：Natural Earth");

  // 地形底图：本地瓦片金字塔（z4–z6 是切好的瓦片，z7 以上浏览器放大），每块瓦片独立请求
  const terrain = L.tileLayer(TERRAIN_TILE_URL, {
    pane: "base-terrain",
    bounds: TERRAIN_BOUNDS,
    minZoom: 3,
    maxZoom: 9,
    minNativeZoom: TERRAIN_TILE_MIN,
    maxNativeZoom: TERRAIN_TILE_MAX,
    tileSize: 256,
    noWrap: true,
    keepBuffer: 2,
    updateWhenIdle: false,
    className: "terrain-tiles",
    // 瓦片请求失败时铺一张透明图，避免浏览器把空图渲染成黑块
    errorTileUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
  }).addTo(map);

  const surroundingCountries = { ...state.basemap.countries, features: state.basemap.countries.features.filter(feature => feature.properties.admin !== "China") };
  const countries = L.geoJSON(surroundingCountries, {
    pane: "base-land",
    style: () => ({ color: "#b9ac92", weight: .8, opacity: .75, fillOpacity: 0 }),
    onEachFeature: (feature, layer) => {
      const name = feature.properties.name_zh || feature.properties.name;
      if (name) layer.bindTooltip(name, { sticky: true, className: "map-label" });
    }
  }).addTo(map);
  const lakes = L.geoJSON(state.basemap.lakes, {
    pane: "base-water",
    style: { color: "#a3b8ae", weight: .5, opacity: .85, fillColor: "#cfdcd5", fillOpacity: .85 },
    onEachFeature: (feature, layer) => {
      const name = feature.properties.name_zh || feature.properties.name;
      if (name) layer.bindTooltip(name, { sticky: true, className: "map-label water-label" });
    }
  }).addTo(map);
  const rivers = L.geoJSON(state.basemap.rivers, {
    pane: "base-water",
    style: { color: "#8fa9b5", weight: .85, opacity: .8 },
    onEachFeature: (feature, layer) => {
      const name = feature.properties.name_zh || feature.properties.name;
      if (name) layer.bindTooltip(name, { sticky: true, className: "map-label water-label" });
    }
  }).addTo(map);

  // 疆域图层：按年份换面，内容由 refreshTerritory() 填充
  const territory = L.geoJSON(null, {
    pane: "base-territory",
    style: feature => territoryStyle(feature, 1, false),
    onEachFeature: (feature, layer) => {
      const prop = feature.properties;
      layer.bindTooltip(`${prop.label} · ${prop.from}–${prop.to} 年`, { sticky: true, className: "map-label territory-label" });
    }
  }).addTo(map);
  const territoryEdge = L.geoJSON(null, {
    pane: "base-territory-edge",
    interactive: false,
    style: feature => territoryStyle(feature, 1, true)
  }).addTo(map);

  // 州界示意：细虚线 + 楷体州名，只在放大到 4 级以上显示
  const zhou = L.geoJSON(state.zhou || { type: "FeatureCollection", features: [] }, {
    pane: "base-zhou",
    interactive: false,
    style: { color: "#9c7647", weight: 1, opacity: .45, dashArray: "7 5", fill: false }
  }).addTo(map);
  const zhouLabels = L.layerGroup();
  if (state.zhou) {
    for (const feat of state.zhou.features) {
      const p = feat.properties;
      L.marker([p.label_y, p.label_x], {
        interactive: false,
        icon: L.divIcon({ className: "zhou-label", html: `<span>${p.name}</span>`, iconSize: null })
      }).addTo(zhouLabels);
    }
  }
  const syncZhouLabels = () => {
    const on = map.getZoom() >= 5;
    if (on && !map.hasLayer(zhouLabels)) zhouLabels.addTo(map);
    if (!on && map.hasLayer(zhouLabels)) map.removeLayer(zhouLabels);
  };
  map.on("zoomend", syncZhouLabels);
  syncZhouLabels();
  // 缩放后重算点位大小
  let zoomTimer = null;
  map.on("zoomend", () => {
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => {
      if (map === state.maps.overview && state.page === "overview") drawOverviewMap();
    }, 140);
  });

  // 2024 现代行政界：默认不显示，只留开关
  const adminGroup = L.layerGroup();
  let activeAdminLevel = null;
  let adminVisible = false;
  let adminRequest = null;
  // 现代省界/郡界体积很大（合计 6 MB），默认收起，勾选这个图层时才去下载
  const ensureAdminData = () => {
    if (state.basemap.adminProvince && state.basemap.adminCounty) return Promise.resolve();
    if (!adminRequest) {
      adminRequest = Promise.all([
        loadOptional(DATA_BASE + "basemap-admin.json"),
        loadOptional(DATA_BASE + "basemap-county.json")
      ]).then(([admin, county]) => {
        if (admin) { state.basemap.adminProvince = admin.adminProvince; state.basemap.adminCity = admin.adminCity; }
        if (county) state.basemap.adminCounty = county.adminCounty;
        adminRequest = null;
      }).catch(() => { adminRequest = null; });
    }
    return adminRequest;
  };
  const drawAdminLevel = () => {
    if (!adminVisible) return;
    const zoom = map.getZoom();
    const level = zoom < 5 ? "province" : zoom < 7 ? "city" : "county";
    const data = state.basemap[`admin${level[0].toUpperCase()}${level.slice(1)}`];
    if (!data) return;
    if (level === activeAdminLevel) return;
    activeAdminLevel = level;
    adminGroup.clearLayers();
    const style = level === "province"
      ? { color: "#9ea98f", weight: .85, opacity: .75, fillOpacity: 0 }
      : level === "city"
        ? { color: "#aab49b", weight: .6, opacity: .7, fillOpacity: 0 }
      : { color: "#b4bca7", weight: .45, opacity: .6, fillOpacity: 0 };
    L.geoJSON(data, { pane: "base-land", style, interactive: false }).addTo(adminGroup);
    map._adminBoundaryLevel = level;
    map.getContainer().dataset.adminBoundaryLevel = level;
    map.getContainer().dataset.adminBoundaryFeatureCount = String(data.features.length);
  };
  const setAdminBoundaries = on => {
    adminVisible = Boolean(on);
    if (adminVisible) {
      map.addLayer(adminGroup);
      ensureAdminData().then(() => { if (adminVisible) drawAdminLevel(); });
    } else {
      map.removeLayer(adminGroup);
      adminGroup.clearLayers();
      activeAdminLevel = null;
    }
    map.getContainer().dataset.adminVisible = String(adminVisible);
  };
  setAdminBoundaries(false);
  map.on("zoomend", drawAdminLevel);
  map.on("zoomend", () => { if (territory) territory.bringToFront?.(); });

  map._atlasBaseLayers = { terrain, countries, lakes, rivers, adminGroup, territory, territoryEdge, zhou };
  map.setAdminBoundaries = setAdminBoundaries;
  const overlayEntries = { "疆域（随章节变化）": territory, "现代省界（2024）": adminGroup, "河流": rivers, "湖泊": lakes };
  L.control.layers(null, overlayEntries, { collapsed: true }).addTo(map);
  // 比例尺放左下、紧贴信息条上方，避免压住图例与时间轴
  L.control.scale({ imperial: false, maxWidth: 90, position: 'bottomleft' }).addTo(map);
  // 经纬网（瓦片化绘制，随缩放变密）
  const graticule = new GraticuleOverlay().addTo(map);
  // 瓦片编号图层：默认关闭，勾选后显示 z/x/y 边界，用来证明底图是瓦片拼的
  const tileIndex = new TileIndexLayer({ pane: "base-grid", interactive: false, minZoom: 5 });
  map._atlasBaseLayers.graticule = graticule;
  map._atlasBaseLayers.tileIndex = tileIndex;
  attachAtlasHud(map);
  setAtlasMode(map, "raster");

  // 瓦片编号开关：勾上就画出 z/x/y 网格，直观说明底图是分块瓦片而不是一张大图
  const indexToggle = L.DomUtil.create("label", "map-tile-toggle", map._hud);
  indexToggle.innerHTML = '<input type="checkbox"><span>瓦片编号</span>';
  L.DomEvent.disableClickPropagation(indexToggle);
  indexToggle.querySelector("input").addEventListener("change", event => {
    if (event.target.checked) tileIndex.addTo(map);
    else map.removeLayer(tileIndex);
  });
  if (typeof applyAtlasMapTheme === "function") applyAtlasMapTheme(map);
  return map;
}
function setupMaps() {
  state.maps.overview = mapWithGrid("overview-map", MAP_HOME.center, MAP_HOME.zoom);
  state.maps.tracks = mapWithGrid("track-map", [35, 105], 3.7);
  state.maps.analysis = mapWithGrid("analysis-map", [35, 105], 3.7);
  state.layers.overview = L.layerGroup().addTo(state.maps.overview);
  state.layers.tracks = L.layerGroup().addTo(state.maps.tracks);
  state.layers.analysis = L.layerGroup().addTo(state.maps.analysis);
  state.maps.overview.on("moveend", drawOverviewMap);
  if (typeof setupVgi === "function") setupVgi(state.maps.overview);
  state.maps.tracks.on("moveend", refreshTrackLabels);
  drawOverviewMap();
}

function metricCard(label, value, note, symbol) {
  return `<div class="stat-card"><span>${escapeHTML(label)}${icon(symbol)}</span><strong>${escapeHTML(value)}</strong><small>${escapeHTML(note || "")}</small></div>`;
}
function renderSummary() {
  const ex = state.build.extraction;
  const geo = state.build.geocoding;
  const db = state.build.database.counts;
  const resolved = geo.coordinate_status_counts?.OK || 0;
  const ambiguous = geo.coordinate_status_counts?.MULTIPLE_MATCHES || 0;
  const failed = (geo.coordinate_status_counts?.NO_MATCH || 0) + (geo.coordinate_status_counts?.COORDINATE_FAILURE || 0);
  $("overview-stats").innerHTML = [
    metricCard("原文章节", String(state.chapters.length), "119 / 119 章 · 完整载入", "book"),
    metricCard("原文段落", number(ex.paragraph_count_processed), "每一段，皆有出处", "file"),
    metricCard("事件候选", number(ex.event_candidate_count), "规则提取 · 待核验", "swords"),
    metricCard("唯一坐标地名", number(resolved), `含 ${number(geo.coordinate_source_period_counts?.modern||0)} 个现代参照`, "pin"),
    metricCard("人物提及", number(ex.character_mention_count), `覆盖 ${state.people.length} 位种子人物`, "people")
  ].join("");
  renderChapterList();
  fillPeopleSelectors();
  renderChapterEvents();
  renderReaderChapter(1);
  renderPlaces();
  renderFindings();
  renderBufferCards();
  renderAnalysisAccounting({ resolved, ambiguous, failed, db });
  updateChapterPresentation();
}

function renderChapterList() {
  const list = $("chapter-list");
  list.replaceChildren();
  const query = ($("chapter-search").value || "").trim().toLowerCase();
  const chapters = state.chapters.filter(chapter => `${String(chapter.source_ordinal).padStart(3,"0")} ${chapter.original_title}`.toLowerCase().includes(query));
  $("reader-chapter-count").textContent = `${chapters.length} / ${state.chapters.length} 章`;
  for (const chapter of chapters) {
    const button = document.createElement("button");
    button.className = `chapter-item${chapter.source_ordinal === state.selectedChapter ? " active" : ""}`;
    button.dataset.chapterOrder = String(chapter.source_ordinal);
    button.title = chapter.original_title;
    button.setAttribute("aria-current", chapter.source_ordinal === state.selectedChapter ? "true" : "false");
    button.innerHTML = `<span>${String(chapter.source_ordinal).padStart(3,"0")}</span><span class="chapter-item-title">${escapeHTML(chapter.original_title.replace(/^第[^\s章回]+[章回]\s*/, ""))}</span>`;
    button.addEventListener("click", () => {
      selectChapter(chapter.source_ordinal); showPage("reader");
      document.querySelector(".reader-toolbar").scrollIntoView({block:"start"});
    });
    list.append(button);
  }
  if (!chapters.length) list.innerHTML = `<div class="empty-state compact-empty"><p>没有找到这个章节。<br>试试序号或章名中的词语。</p></div>`;
}
function selectChapter(ordinal) {
  state.selectedChapter = Math.min(119, Math.max(1, Number(ordinal)));
  $("chapter-range").value = String(state.selectedChapter);
  $("chapter-value").textContent = `第 ${state.selectedChapter} 章 · ${chapterYear(state.selectedChapter)} 年`;
  refreshTerritory(chapterYear(state.selectedChapter));
  updateChapterPresentation();
  document.querySelectorAll(".chapter-item").forEach(node => {
    const selected = Number(node.dataset.chapterOrder) === state.selectedChapter;
    node.classList.toggle("active", selected); node.setAttribute("aria-current", String(selected));
  });
  renderChapterEvents();
  if (state.page === "reader") renderReaderChapter(state.selectedChapter);
  drawOverviewMap();
}
function updateChapterPresentation() {
  $("timeline-chapter-title").textContent = state.chapters.find(chapter => chapter.source_ordinal === state.selectedChapter)?.original_title || "";
  $("chapter-range").style.setProperty("--progress", `${(state.selectedChapter - 1) / 118 * 100}%`);
  $("chapter-prev").disabled = state.selectedChapter <= 1;
  $("chapter-next").disabled = state.selectedChapter >= 119;
}
function stopChapterPlayback() {
  state.chapterPlaying = false;
  if (state.chapterTimer) clearInterval(state.chapterTimer);
  state.chapterTimer = null;
  const button = $("chapter-play");
  if (button) { button.textContent = "▶ 逐章播放"; button.setAttribute("aria-pressed", "false"); }
}
function toggleChapterPlayback() {
  if (state.chapterPlaying) { stopChapterPlayback(); return; }
  if (state.selectedChapter >= 119) selectChapter(1);
  state.chapterPlaying = true;
  const button = $("chapter-play");
  button.textContent = "Ⅱ 暂停";
  button.setAttribute("aria-pressed", "true");
  state.chapterTimer = setInterval(() => {
    if (state.selectedChapter >= 119) { stopChapterPlayback(); return; }
    selectChapter(state.selectedChapter + 1);
  }, Number($("chapter-speed").value));
}
function renderChapterEvents() {
  const list = $("chapter-event-list");
  const type = $("event-filter").value, personId = $("person-filter").value;
  const rows = byChapter(state.events, state.selectedChapter).filter(event =>
    (type === "all" || event.event_type_candidate === type) && (personId === "all" || event.candidate_person_ids.includes(personId)));
  $("overview-clear-filters").hidden = type === "all" && personId === "all";
  $("chapter-event-count").textContent = `${number(rows.length)} 条候选`;
  list.replaceChildren();
  rows.slice(0, 80).forEach((event, index) => {
    const row = document.createElement("div");
    row.className = "list-row event-list-row";
    row.dataset.eventId = event.event_id;
    row.classList.toggle("active", ui.selectedEvent === event.event_id);
    row.setAttribute("aria-pressed", String(ui.selectedEvent === event.event_id));
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute("aria-label", `查看${event.trigger_surface || EVENT_LABELS[event.event_type_candidate] || event.event_type_candidate}原文证据`);
    row.innerHTML = `<span class="list-row-index">${String(index + 1).padStart(2,"0")}</span><div class="list-row-body"><div class="list-row-title">${escapeHTML(event.trigger_surface || EVENT_LABELS[event.event_type_candidate] || event.event_type_candidate)}<span class="event-type">${escapeHTML(EVENT_LABELS[event.event_type_candidate] || event.event_type_candidate)}</span></div><div class="list-row-meta" title="${escapeHTML(event.paragraph_id)}">第 ${event.chapter_order} 章 · 原文可查</div><div class="list-row-excerpt">${escapeHTML(event.candidate_summary)}</div></div>`;
    row.addEventListener("click", () => selectEvent(event));
    row.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectEvent(event); } });
    list.append(row);
  });
  if (!rows.length) list.innerHTML = `<div class="empty-state compact-empty">${type !== "all" || personId !== "all" ? "本章没有符合筛选的事件线索。可清除筛选，或切换章节。" : "本章暂无规则识别的事件线索。仍可点击地图地名，查看原文出处。"}</div>`;
}
function renderReaderChapter(ordinal, targetParagraph = null) {
  const chapter = state.chapters.find(row => row.source_ordinal === Number(ordinal));
  if (!chapter) return;
  state.selectedChapter = chapter.source_ordinal;
  $("chapter-range").value = String(state.selectedChapter);
  $("chapter-value").textContent = `第 ${state.selectedChapter} 章 / 共 ${state.chapters.length} 章`;
  updateChapterPresentation();
  $("reader-chapter-id").textContent = `原文序号 ${String(chapter.source_ordinal).padStart(3,"0")} / ${state.chapters.length} · 保留源章名`;
  $("reader-source-file").textContent = chapter.source_filename;
  $("reader-position").textContent = `${chapter.source_ordinal} / ${state.chapters.length}`;
  $("reader-prev").disabled = chapter.source_ordinal <= 1;
  $("reader-next").disabled = chapter.source_ordinal >= state.chapters.length;
  $("reader-prev").title = state.chapters[chapter.source_ordinal - 2]?.original_title || "已到第一章";
  $("reader-next").title = state.chapters[chapter.source_ordinal]?.original_title || "已到最后一章";
  $("reader-title").textContent = chapter.original_title;
  const article = $("reader-text");
  article.replaceChildren();
  if (typeof chapter.body !== "string" || !chapter.body) {
    const pending = document.createElement("p");
    pending.className = "reader-pending";
    pending.textContent = "正文正在载入，稍候会自动显示…";
    article.append(pending);
    return;
  }
  chapter.body.split(/\n[\t ]*\n+/).filter(text => text.length).forEach((text, index) => {
    const p = document.createElement("p");
    p.dataset.paragraphOrder = String(index + 1);
    p.id = `${chapter.chapter_id}_p_${String(index + 1).padStart(4,"0")}`;
    appendHighlighted(p, text, state.selectedText);
    article.append(p);
  });
  document.querySelectorAll(".chapter-item").forEach(node => {
    const selected = Number(node.dataset.chapterOrder) === chapter.source_ordinal;
    node.classList.toggle("active", selected); node.setAttribute("aria-current", String(selected));
  });
  if (targetParagraph) {
    const target = $(targetParagraph);
    if (target) { target.classList.add("target-paragraph"); target.scrollIntoView({ behavior: "smooth", block: "center" }); }
  }
}
function appendHighlighted(parent, text, term) {
  if (!term) { parent.textContent = text; return; }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(escaped, "gi");
  let cursor = 0, match;
  while ((match = regex.exec(text)) !== null) {
    parent.append(document.createTextNode(text.slice(cursor, match.index)));
    const mark = document.createElement("mark"); mark.textContent = match[0]; parent.append(mark);
    cursor = match.index + match[0].length;
    if (!match[0].length) regex.lastIndex++;
  }
  parent.append(document.createTextNode(text.slice(cursor)));
}
function searchText() {
  const term = $("text-search").value.trim();
  if (!term) { clearTextSearch(); return; }
  if (!state.chapters.some(chapter => typeof chapter.body === "string" && chapter.body)) {
    toast("正文正在载入，请稍候再搜索");
    return;
  }
  $("clear-text-search").disabled = false;
  state.selectedText = term;
  const hits = [];
  for (const chapter of state.chapters) {
    const at = chapter.body.indexOf(term);
    if (at >= 0) hits.push({ chapter, at, excerpt: chapter.body.slice(Math.max(0, at - 45), Math.min(chapter.body.length, at + term.length + 70)).replace(/\s+/g, " ") });
  }
  const target = $("search-results");
  target.replaceChildren();
  const label = document.createElement("p"); label.className = "eyebrow"; label.textContent = `命中 ${hits.length} 个章节`; target.append(label);
  hits.forEach(hit => {
    const row = document.createElement("div"); row.className = "search-hit";
    row.innerHTML = `<strong>${String(hit.chapter.source_ordinal).padStart(3,"0")} · ${escapeHTML(hit.chapter.original_title)}</strong><div>${escapeHTML(hit.excerpt)}</div>`;
    bindRecordAction(row, () => {
      selectChapter(hit.chapter.source_ordinal);
      const p = $("reader-text").querySelector("mark")?.closest("p");
      if (p) { p.classList.add("target-paragraph"); p.scrollIntoView({behavior:"smooth",block:"center"}); }
    });
    target.append(row);
  });
  if (!hits.length) target.insertAdjacentHTML("beforeend", `<div class="empty-state compact-empty">原文中没有找到“${escapeHTML(term)}”。试试人物的其他称谓，或缩短关键词。</div>`);
}
function clearTextSearch() {
  state.selectedText = ""; $("text-search").value = ""; $("search-results").replaceChildren();
  $("clear-text-search").disabled = true; renderReaderChapter(state.selectedChapter);
}
function setReaderFont(value, persist = true) {
  ui.readerFont = Math.max(16, Math.min(24, Number(value) || 18));
  $("reader-text").style.setProperty("--reader-font", `${ui.readerFont}px`);
  $("reader-font-value").textContent = String(ui.readerFont);
  $("reader-font-smaller").disabled = ui.readerFont <= 16;
  $("reader-font-larger").disabled = ui.readerFont >= 24;
  if (persist) { try { localStorage.setItem("sanguo-reader-font", String(ui.readerFont)); } catch (_) { /* Preference is optional. */ } }
}

function popupNode(title, subtitle, excerpt, action, placeNames = []) {
  const box = document.createElement("div");
  const h = document.createElement("strong"); h.textContent = title; box.append(h);
  const small = document.createElement("div"); small.textContent = subtitle; box.append(small);
  const p = document.createElement("p"); p.textContent = excerpt || "无可展示的原文摘要"; box.append(p);
  const button = document.createElement("button"); button.textContent = "查看原文证据"; button.className = "primary-button"; button.addEventListener("click", action); box.append(button);
  for (const name of placeNames) {
    const detail = document.createElement("button"); detail.className = "text-button"; detail.textContent = `${name} · 地点介绍`; detail.addEventListener("click", () => openPlaceProfile(name)); box.append(detail);
  }
  return box;
}
function selectEvent(event) {
  if (typeof openCockpitEvidence === "function") openCockpitEvidence();
  ui.selectedEvent = event.event_id;
  $("chapter-event-list").querySelectorAll("[data-event-id]").forEach(node => {
    const selected = node.dataset.eventId === event.event_id;
    node.classList.toggle("active", selected);
    node.setAttribute("aria-pressed", String(selected));
  });
  $("selection-kind").textContent = `${EVENT_LABELS[event.event_type_candidate] || event.event_type_candidate} · 候选`;
  const content = $("selection-content");
  content.className = "selection-content";
  content.innerHTML = `<h3>${escapeHTML(event.trigger_surface || EVENT_LABELS[event.event_type_candidate] || event.event_type_candidate)} <span class="pill" title="${escapeHTML(event.event_review_status)}">待核验</span></h3><div class="evidence-meta"><span>第 ${event.chapter_order} 章</span><span>${escapeHTML(event.paragraph_id)}</span></div><p>${escapeHTML(event.source_excerpt)}</p><div class="evidence-note">叙事候选；未进行人工事件切分或历史核验。</div><button id="read-selected" class="primary-button">跳转原文段落 ${icon("arrow")}</button>`;
  $("read-selected").addEventListener("click", () => jumpToParagraph(event.chapter_id, event.paragraph_id));
}
function selectPlace(geocode) {
  if (typeof openCockpitEvidence === "function") openCockpitEvidence();
  const content = $("selection-content");
  content.className = "selection-content";
  const features = state.placeMentions.filter(row => row.historical_toponym === geocode.historical_toponym);
  $("selection-kind").textContent = `${STATUS_LABELS[geocode.geocode_status] || geocode.geocode_status} · ${features.length} 处原文`;
  const hs=geocode.historical_screen_status||"NOT_RUN", hp=geocode.historical_screen_period_status||"UNKNOWN";
  const hx=geocode.historical_screen_longitude==null?"未得到唯一历史库坐标":`${Number(geocode.historical_screen_longitude).toFixed(5)}, ${Number(geocode.historical_screen_latitude).toFixed(5)} · MED ${geocode.historical_screen_med_km==null?"?":Number(geocode.historical_screen_med_km).toFixed(2)+" km"}`;
  const period = { historic: "历史地名志", modern: "现代地名志参照" }[geocode.matched_period] || "来源时期未确定";
  const periods = { OVERLAPS_PROJECT_ANALYSIS_WINDOW: "与研究年代范围重叠", HISTORIC_PERIOD_UNKNOWN: "地名志年代未知", OUTSIDE_PROJECT_ANALYSIS_WINDOW: "不在研究年代范围内", NO_HISTORIC_GAZETTEER_MATCH: "历史库未匹配", MULTIPLE_HISTORIC_CANDIDATES: "历史库存在多候选" };
  const paragraphs = [...new Map(features.map(row => [row.paragraph_id, row])).values()];
  content.innerHTML = `<h3>${escapeHTML(geocode.historical_toponym)}</h3><div class="evidence-meta"><span>${escapeHTML(period)}</span><span>${features.length} 处提及 · ${paragraphs.length} 段原文</span></div><dl class="place-detail-grid"><div><dt>匹配坐标 · 经度 / 纬度</dt><dd>${geocode.longitude == null ? "尚无唯一坐标" : `${Number(geocode.longitude).toFixed(5)}, ${Number(geocode.latitude).toFixed(5)}`}</dd></div><div><dt>最大误差距离（MED）</dt><dd>${geocode.maximum_error_distance_km == null ? "未确定" : `${Number(geocode.maximum_error_distance_km).toFixed(2)} km`}</dd></div></dl><div class="evidence-note">历史库独立筛查：${escapeHTML(STATUS_LABELS[hs] || "未取得唯一结果")}；${escapeHTML(periods[hp] || "年代状态待核验")}。${escapeHTML(hx)}。地名含义仍待核验。</div><details class="evidence-technical"><summary>地名志候选与原始审核状态</summary><p>${escapeHTML((geocode.matched_gazetteer || []).join("、") || "无候选编号")}</p><code>${escapeHTML(geocode.match_status || "UNKNOWN")} · ${escapeHTML(hs)} · ${escapeHTML(hp)}</code></details><h4 class="evidence-section-label">原文出处 <span>展示 ${Math.min(6, paragraphs.length)} / ${paragraphs.length} 段</span></h4><div class="source-preview-list">${paragraphs.slice(0,6).map(row=>`<div class="list-row" data-paragraph="${escapeHTML(row.paragraph_id)}" data-chapter="${escapeHTML(row.chapter_id)}"><div class="list-row-meta">第 ${row.chapter_order} 章 · ${escapeHTML(row.paragraph_id)}</div><div class="list-row-excerpt">${escapeHTML(paragraphText(row.paragraph_id).slice(0,160) || row.source_file)}</div></div>`).join("")}</div>`;
  const profile = document.createElement("button"); profile.className="secondary-button"; profile.textContent="地点介绍与叙事档案"; profile.addEventListener("click",()=>openPlaceProfile(geocode.historical_toponym)); content.prepend(profile);
  content.querySelectorAll("[data-paragraph]").forEach(node => bindRecordAction(node, () => jumpToParagraph(node.dataset.chapter, node.dataset.paragraph)));
}
function jumpToParagraph(chapterId, paragraphId) {
  const chapter = findChapter(chapterId);
  if (!chapter) return;
  const ordinal = chapter.source_ordinal;
  showPage("reader");
  renderReaderChapter(ordinal, paragraphId);
}

function territoryFeatures(year) {
  if (!state.timeline) return [];
  return state.timeline.features.filter(f => year >= f.properties.from && year <= f.properties.to);
}
let territoryToken = 0;
function territoryStyle(feature, alpha, edge) {
  // 填充层只填色不描边；界线单独一层画在最上面，避免同色描边在边界外侧留下浅色光晕
  if (edge) {
    return { color: TERRITORY_LINE[feature.properties.key] || "#5c5c50", weight: 1.4, opacity: 0.9 * alpha, fill: false };
  }
  return { stroke: false, fillColor: feature.properties.color || "#8b8b7a", fillOpacity: 0.5 * alpha };
}
function paintTerritory(fills, edges, alpha) {
  for (const layer of fills) layer.setStyle(feature => territoryStyle(feature, alpha, false));
  for (const layer of edges) layer.setStyle(feature => territoryStyle(feature, alpha, true));
}
function tweenTerritory(fills, edges, from, to, ms) {
  return new Promise(resolve => {
    const start = performance.now();
    const step = now => {
      const t = Math.min(1, (now - start) / ms);
      paintTerritory(fills, edges, from + (to - from) * t);
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}
function refreshTerritory(year, instant = false) {
  state.territoryYear = year;
  const features = territoryFeatures(year);
  // 同一个时间段内拖动章节，疆域不变，直接跳过（也就不会每章闪一下）
  const periodKey = features.map(f => f.properties.from + "-" + f.properties.to).sort().join(",");
  if (periodKey && periodKey === state.territoryPeriod) {
    updateCartoucheYear(year);
    syncEraStrip(year);
    return;
  }
  const token = ++territoryToken;
  const maps = Object.values(state.maps);
  const fills = maps.map(m => m._atlasBaseLayers?.territory).filter(Boolean);
  const edges = maps.map(m => m._atlasBaseLayers?.territoryEdge).filter(Boolean);
  const swap = () => {
    if (token !== territoryToken) return;
    state.territoryPeriod = periodKey;
    syncEraStrip(year);
    for (const layer of [...fills, ...edges]) {
      layer.clearLayers();
      layer.addData({ type: "FeatureCollection", features });
    }
    paintTerritory(fills, edges, 0);
    renderTerritoryLabels(features, year);
    if (!instant) tweenTerritory(fills, edges, 0, 1, 320);
    else paintTerritory(fills, edges, 1);
  };
  if (!instant && fills.length) tweenTerritory(fills, edges, 1, 0, 180).then(swap);
  else swap();
}
function updateCartoucheYear(year) {
  const yr = $("cartouche-year");
  if (yr) yr.textContent = `${year} 年 · 边界为示意`;
}
function renderTerritoryLabels(features, year) {
  const box = $("cartouche-items");
  if (box) {
    box.innerHTML = features.map(f => `<p class="row"><i style="background:${f.properties.color}"></i>${f.properties.label}</p>`).join("");
  }
  updateCartoucheYear(year);
}

function zoomRadius(zoom, kind) {
  const z = Math.max(3, Math.min(9, zoom));
  // 以 200 比例尺（6 级）为基准：放大方向沿用原来的逐级缩小；缩小方向额外压一档，到 1000 级几乎不可见
  const t = Math.max(0, Math.min(1, (z - 4) / 5));
  let scale = 1 - 0.6 * t;
  if (z < 6) scale *= Math.max(0.04, Math.pow((z - 3) / 3, 1.6));
  const base = kind === "war" ? 6.2 : kind === "event" ? 4 : kind === "modern" ? 3.4 : 2.8;
  const floor = kind === "war" ? 2.6 : kind === "event" ? 2 : kind === "modern" ? 2 : 1.5;
  return Math.max(floor * Math.min(1, scale), base * scale);
}
function drawOverviewMap() {
  const map = state.maps.overview, group = state.layers.overview;
  if (!map || !state.eventGeo) return;
  group.eachLayer(layer => {
    const tooltip = layer.getTooltip?.();
    if (tooltip?.options?.className === "historical-place-label") {
      layer.closeTooltip();
      layer.unbindTooltip();
    }
  });
  map.getContainer().querySelectorAll(".historical-place-label").forEach(node=>node.remove());
  group.clearLayers();
  const zoom = map.getZoom();
  // 同一屏幕格子里的事件合成一个点，避免低缩放时糊成一团
  const px = 360 / (256 * Math.pow(2, zoom));
  const cell = Math.max(0.02, 14 * px);        // 事件：14px 一格
  const placeCell = Math.max(0.015, 9 * px);   // 地名：9px 一格，保留更细的分布
  const type = $("event-filter").value;
  const personId = $("person-filter").value;
  let visibleEventCount = 0;
  const eventBuckets = new Map();
  state.eventGeo.features.forEach(feature => {
    if ($("layer-events")?.checked === false) return;
    const props = feature.properties;
    if (props.chapter_order > state.selectedChapter || (type !== "all" && props.event_type_candidate !== type)) return;
    const participants = JSON.parse(props.candidate_person_ids || "[]");
    if (personId !== "all" && !participants.includes(personId)) return;
    visibleEventCount += 1;
    const [lon, lat] = feature.geometry.coordinates;
    const war = props.event_type_candidate === "war";
    const key = `${Math.round(lat / cell)}_${Math.round(lon / cell)}_${war ? "w" : "e"}`;
    if (!eventBuckets.has(key)) eventBuckets.set(key, { war, lat: 0, lon: 0, items: [] });
    const bucket = eventBuckets.get(key);
    bucket.lat += lat;
    bucket.lon += lon;
    bucket.items.push(feature);
  });
  for (const bucket of eventBuckets.values()) {
    const n = bucket.items.length;
    const lat = bucket.lat / n, lon = bucket.lon / n;
    const props = bucket.items[0].properties;
    const tone = EVENT_COLORS[props.event_type_candidate] || ["#3b4a40", "#22302a"];
    const radius = zoomRadius(zoom, bucket.war ? "war" : "event") * (n > 1 ? Math.min(1.6, 1 + 0.22 * Math.log2(n)) : 1);
    const marker = L.circleMarker([lat, lon], { radius, color: tone[1], weight: n > 1 ? 1.1 : .8, fillColor: tone[0], fillOpacity: n > 1 ? .92 : .88 });
    if (n === 1) {
      marker.bindPopup(popupNode(`${EVENT_LABELS[props.event_type_candidate] || props.event_type_candidate} · ${props.historical_toponym}`, `第 ${props.chapter_order} 章 · ${props.paragraph_id}`, props.source_excerpt, () => jumpToParagraph(props.chapter_id, props.paragraph_id), [props.historical_toponym]));
      marker.on("click", () => {
        const event = state.events.find(row => row.event_id === props.event_id);
        if (event) selectEvent(event);
      });
    } else {
      const names = bucket.items.slice(0, 8).map(item => `${item.properties.historical_toponym}（第 ${item.properties.chapter_order} 章）`);
      marker.bindPopup(popupNode(`${n} 条事件候选`, names.join("、") + (n > 8 ? " 等" : ""), "点一下放大查看具体条目。", () => map.setView([lat, lon], Math.min(9, zoom + 1)), []));
      marker.bindTooltip(`${n} 条`, { direction: "top", className: "map-label cluster-label" });
    }
    marker.addTo(group);
  }

  const visibleNames = new Set(state.placeMentions.filter(row=>row.chapter_order<=state.selectedChapter).map(row=>row.historical_toponym));
  const placeBuckets = new Map();
  for (const result of state.geocodes) {
    if (result.geocode_status !== "OK" || result.longitude == null || !visibleNames.has(result.historical_toponym)) continue;
    if (result.matched_period === "modern" && $("layer-modern")?.checked === false) continue;
    if (result.matched_period !== "modern" && $("layer-historic")?.checked === false) continue;
    const key = `${Math.round(result.latitude / placeCell)}_${Math.round(result.longitude / placeCell)}`;
    if (!placeBuckets.has(key)) placeBuckets.set(key, []);
    placeBuckets.get(key).push(result);
  }
  const placeGroups = [...placeBuckets.values()].map(rows => rows.sort((a,b)=>(b.project_source_occurrence_count||0)-(a.project_source_occurrence_count||0)));
  placeGroups.sort((a,b)=>(b[0].project_source_occurrence_count||0)-(a[0].project_source_occurrence_count||0));
  const labelLimit = zoom < 4.1 ? 12 : zoom < 5.1 ? 36 : zoom < 6.4 ? 70 : 110;
  const showLabels = $("place-label-toggle")?.checked !== false;
  const viewBounds = map.getBounds();
  let labelCount = 0;
  const labelBoxes = mapLabelObstacles(map);
  placeGroups.forEach(rows => {
    const result = rows[0];
    const names = rows.map(row=>row.historical_toponym);
    const modern = result.matched_period === "modern";
    const lat = rows.reduce((sum,row)=>sum+row.latitude,0) / rows.length;
    const lon = rows.reduce((sum,row)=>sum+row.longitude,0) / rows.length;
    const clustered = rows.length > 1;
    const radius = zoomRadius(zoom, modern ? "modern" : "place") * (clustered ? Math.min(1.5, 1 + 0.2 * Math.log2(rows.length)) : 1);
    const marker = L.circleMarker([lat, lon], { radius, color: modern ? "#8a7554" : "#3a3a30", weight: modern ? 1 : 0, fillColor: modern ? "#fbf4e4" : "#3a3a30", fillOpacity: modern ? .4 : .85 });
    if (clustered) {
      marker.bindPopup(popupNode(names.slice(0,5).join("、") + (names.length>5? ` 等 ${names.length} 处` : ""), `${rows.length} 处地名/候选坐标`, "放大后可以看到每个点位。", () => map.setView([lat, lon], Math.min(9, zoom + 1)), names.slice(0,5)));
    } else {
      const ancientLabel = names.join(" · ");
      marker.bindPopup(popupNode(names.join("、"),`${result.matched_period||"unknown"} Gazetteer 候选 · ${rows.reduce((sum,row)=>sum+(row.project_source_occurrence_count||0),0)} 次原文命中`,modern?"现代地名志候选坐标；不代表三国地名的历史位置。":"历史地名志候选坐标；地名含义与年代仍需核验。",()=>selectPlace(result)));
      const inView = viewBounds.contains([lat, lon]);
      const placement = showLabels && inView && labelCount < labelLimit ? findLabelPlacement(map, [lat, lon], ancientLabel, labelBoxes) : null;
      if (placement) {
        bindHistoricalPlaceLabel(marker, ancientLabel, placement, names);
        labelCount += 1;
      }
      marker.on("click",()=>openPlaceProfile(result.historical_toponym, names));
    }
    marker.addTo(group);
  });
  $("map-dynamic-status").textContent = `第 ${state.selectedChapter} 章及以前 · ${number(visibleEventCount)} 条事件候选 · ${number(placeGroups.reduce((sum,rows)=>sum+rows.length,0))} 处有坐标的原文地名${showLabels ? ` · 当前视野标注 ${number(labelCount)} 个古地名` : " · 地名标签已关闭"}`;
}
function mapLabelObstacles(map) {
  const rect = map.getContainer().getBoundingClientRect();
  const controls = [...map.getContainer().querySelectorAll(".leaflet-control")];
  const stage = map.getContainer().closest(".map-stage");
  if (stage) controls.push(...stage.querySelectorAll(".map-inscription, .map-compass"));
  const world = map.getContainer().closest(".cockpit-world");
  if (world) controls.push(...world.querySelectorAll("[data-map-obstacle]"));
  return controls.map(node => node.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0).map(box => ({ left: box.left-rect.left-5, right: box.right-rect.left+5, top: box.top-rect.top-5, bottom: box.bottom-rect.top+5 }));
}

// Reserve screen rectangles for labels; candidate coordinates and identities stay untouched.
function findLabelPlacement(map, latlng, text, occupied) {
  const point = map.latLngToContainerPoint(latlng), size = map.getSize();
  const width = [...text].reduce((sum, char) => sum + (/[\u2e80-\u9fff]/.test(char) ? 12 : 6.5), 16);
  const height = 27, gap = 10;
  const candidates = [
    {direction:"right", offset:[7,0], x:point.x+gap, y:point.y-height/2},
    {direction:"left", offset:[-7,0], x:point.x-gap-width, y:point.y-height/2},
    {direction:"top", offset:[0,-7], x:point.x-width/2, y:point.y-gap-height},
    {direction:"bottom", offset:[0,7], x:point.x-width/2, y:point.y+gap}
  ];
  for (const item of candidates) {
    const box = {left:item.x-4, top:item.y-4, right:item.x+width+4, bottom:item.y+height+4};
    if (box.left < 9 || box.right > size.x-9 || box.top < 8 || box.bottom > size.y-18) continue;
    if (occupied.some(other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
    occupied.push(box);
    return {direction:item.direction,offset:item.offset};
  }
  return null;
}

function fillPeopleSelectors() {
  const personOptions = state.people.map(row => `<option value="${escapeHTML(row.character_id)}">${escapeHTML(row.canonical_name)}</option>`).join("");
  for (const id of ["person-filter","track-person"]) {
    const el = $(id); if (!el) continue;
    el.innerHTML = id === "person-filter" ? `<option value="all">所有人物</option>${personOptions}` : personOptions;
  }
}
function collectTrackNodes(personId) {
  const person = state.people.find(row => row.character_id === personId);
  const mentions = state.peopleMentions.filter(row => row.character_ids.includes(personId));
  const occurrences = new Map();
  for (const personMention of mentions) {
    const placeRows = state.placeMentionsByParagraph.get(personMention.paragraph_id) || [];
    for (const row of placeRows) {
      const source = geocodeByName(row.historical_toponym);
      if (source?.historical_screen_longitude == null || source?.historical_screen_latitude == null) continue;
      const lon = Number(source.historical_screen_longitude), lat = Number(source.historical_screen_latitude);
      const validPeriod = ["OVERLAPS_PROJECT_ANALYSIS_WINDOW", "HISTORIC_PERIOD_UNKNOWN"].includes(source?.historical_screen_period_status);
      if (source?.historical_screen_status !== "OK" || !validPeriod || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) continue;
      // Keep one node per named place in each source paragraph; repeated lexical spans
      // otherwise create duplicate points and zero-length line segments.
      const key = `${row.chapter_id}|${row.paragraph_id}|${row.historical_toponym}`;
      if (!occurrences.has(key)) occurrences.set(key, {
        person: person?.canonical_name || personMention.canonical_names[0] || personId,
        row, longitude: lon, latitude: lat,
        med: source.historical_screen_med_km,
        periodStatus: source.historical_screen_period_status
      });
    }
  }
  const nodes = [...occurrences.values()].sort((a,b) =>
    a.row.chapter_order - b.row.chapter_order ||
    a.row.paragraph_order - b.row.paragraph_order ||
    (a.row.source_char_start || 0) - (b.row.source_char_start || 0) ||
    a.row.historical_toponym.localeCompare(b.row.historical_toponym, "zh-CN")
  );
  return nodes.map(node => ({...node, personId}));
}
function drawTracks() { resetTrackPlayback(); }
function refreshTrackLabels() {
  const map = state.maps.tracks;
  if (!map || !map.getContainer().clientWidth) return;
  const boxes = mapLabelObstacles(map);
  for (const {marker,text} of ui.trackLabels) {
    marker.unbindTooltip();
    if (!map.getBounds().contains(marker.getLatLng())) continue;
    const placement = findLabelPlacement(map, marker.getLatLng(), text, boxes);
    if (placement) bindHistoricalPlaceLabel(marker, text, placement, marker._placeNames || [text]);
  }
}

function renderAnalysisMap() {
  const group = state.layers.analysis, map = state.maps.analysis;
  if (!group || !map || !state.analysis.kde) return;
  group.clearLayers();
  const values = state.kdeGeo.features.map(feature => feature.properties.density || 0);
  const max = Math.max(...values, 1);
  if ($("analysis-density").checked && state.kdeGeo.features.length) {
    L.geoJSON(state.kdeGeo, { style: feature => {
      const ratio = Math.max(0, Math.min(1, (feature.properties.density || 0) / max));
      const color = ratio > .65 ? "#b86b54" : ratio > .3 ? "#cfb279" : "#8eac8d";
      return { color, weight: .12, opacity: .2, fillColor: color, fillOpacity: .14 + ratio * .56 };
    }}).addTo(group);
  }
  if ($("analysis-buffers").checked) L.geoJSON(state.bufferGeo, { style: feature => ({ color: "#a38a5d", weight: 1.1, fillColor: "#d9bd81", fillOpacity: .10, dashArray: "4 4" }) }).addTo(group);
  if ($("analysis-events").checked) state.eventGeo.features.filter(row => row.properties.event_type_candidate === "war").forEach(feature => {
    const props = feature.properties;
    L.circleMarker([feature.geometry.coordinates[1],feature.geometry.coordinates[0]],{radius:4,color:"#fffaf0",weight:1,fillColor:"#b96f55",fillOpacity:.9})
      .bindPopup(popupNode(`战争候选 · ${props.historical_toponym}`, `第 ${props.chapter_order} 章 · ${props.paragraph_id}`, props.source_excerpt, () => jumpToParagraph(props.chapter_id, props.paragraph_id), [props.historical_toponym])).addTo(group);
  });
  $("kde-status").textContent = state.kdeGeo.features.length ? "已计算 · 历史含义待核验" : "暂无可显示的核密度";
  $("kde-status").title = state.analysis.kde.status;
  $("kde-caption").textContent = `输入 ${number(state.analysis.war_candidate_point_features)} 个战争段落—地名共现点 · 高斯带宽 ${state.analysis.kde.bandwidth_km} km · 网格 ${state.analysis.kde.cell_size_km} km · 共 ${number(state.analysis.kde.grid_cell_count || 0)} 格。等积网格用于比较候选密度，不能解释为真实战场范围或行军路线。`;
}
function renderBufferCards() {
  const groups = new Map();
  state.bufferGeo.features.forEach(feature => {
    const p = feature.properties; if (!groups.has(p.battlefield_name)) groups.set(p.battlefield_name, []); groups.get(p.battlefield_name).push(p);
  });
  const status = state.analysis.battlefield_buffers || {};
  const names=[...groups.keys()];
  const known=["赤壁","官渡","夷陵"].filter(name=>!groups.has(name));
  $("buffer-list").innerHTML = [...names,...known].map(name => {
    const rows = groups.get(name) || [];
    if (!rows.length) return `<div class="buffer-card"><h3>${name}</h3><div class="caption">未在历史库唯一筛查结果中匹配；未使用其他项目坐标替代。</div></div>`;
    return `<div class="buffer-card"><h3>${name} <span class="status-tag">MED ${rows[0].origin_med_km == null ? "UNKNOWN" : Number(rows[0].origin_med_km).toFixed(1)+" km"}</span></h3><div class="buffer-radii">${rows.sort((a,b)=>a.buffer_km-b.buffer_km).map(row=>`<span class="radius-pill"><b>${row.buffer_km} km</b> · ${row.event_candidate_count_geodesic} 条候选</span>`).join("")}</div></div>`;
  }).join("");
}
function renderAnalysisAccounting(counts) {
  const items = [
    ["战争段落候选", state.build.extraction.event_candidates_by_type?.war || 0],
    ["具唯一坐标的战争共现", state.analysis.war_candidate_point_features],
    ["已编码表面地名", counts.resolved], ["多候选地名", counts.ambiguous],
    ["未匹配 / 定位失败", counts.failed], ["未运行（限额外）", state.build.geocoding.distinct_toponyms_not_run],
    ["文本事件候选", state.analysis.event_candidate_point_features], ["人物叙事轨迹", state.analysis.character_narrative_track_count]
  ];
  $("analysis-accounting").innerHTML = items.map(([label,value])=>`<div class="accounting-item"><span>${escapeHTML(label)}</span><strong>${number(value)}</strong></div>`).join("");
}

function renderPlaces(filter = state.placeFilter) {
  state.placeFilter = filter;
  const query = ($("place-search")?.value || "").trim().toLowerCase();
  const values = state.places.map(place => ({...place, geo: geocodeByName(place.historical_toponym)})).filter(place => {
    const status = place.geo?.geocode_status || "NOT_RUN_LIMIT";
    if (filter !== "all" && status !== filter) return false;
    if (query && !`${place.historical_toponym} ${status} ${STATUS_LABELS[status] || ""} ${(place.geo?.matched_gazetteer || []).join(" ")}`.toLowerCase().includes(query)) return false;
    return true;
  });
  const pages = Math.max(1, Math.ceil(values.length / ui.pageSize));
  ui.placePage = Math.max(1, Math.min(ui.placePage, pages));
  const start = (ui.placePage-1)*ui.pageSize;
  $("place-result-summary").textContent = `共 ${number(values.length)} 个地名${query ? ` · 关键词“${query}”` : " · 保留地名清单顺序"}`;
  $("place-page-summary").textContent = values.length ? `${start+1}–${Math.min(start+ui.pageSize,values.length)} / ${number(values.length)} 条 · 第 ${ui.placePage} / ${pages} 页` : "暂无匹配记录";
  $("place-page-prev").disabled = ui.placePage <= 1;
  $("place-page-next").disabled = ui.placePage >= pages;
  document.querySelectorAll("[data-place-filter]").forEach(button => {
    button.classList.toggle("active",button.dataset.placeFilter === filter);
    button.setAttribute("aria-pressed",String(button.dataset.placeFilter === filter));
  });
  const head = `<div class="place-row header"><span>原文地名</span><span>出现段落</span><span>匹配状态</span><span>坐标 / 最大误差距离</span><span>地名志候选编号</span></div>`;
  const rows = values.slice(start,start+ui.pageSize).map(place => {
    const geo = place.geo || {};
    const status = geo.geocode_status || "NOT_RUN_LIMIT";
    const cls = status === "OK" ? "ok" : status === "MULTIPLE_MATCHES" ? "multi" : status === "NO_MATCH" ? "fail" : "";
    const coords = geo.longitude == null ? `<span class="cell-placeholder">尚无唯一坐标</span>` : `<span class="coordinate-value">${Number(geo.longitude).toFixed(3)}, ${Number(geo.latitude).toFixed(3)}</span><small>${geo.point_basis ? escapeHTML(geo.point_basis) : `MED ${geo.maximum_error_distance_km == null ? "未知" : Number(geo.maximum_error_distance_km).toFixed(1)+" km"} · ${geo.matched_period === "modern" ? "现代参照" : "历史地名志"}`}</small>`;
    return `<div class="place-row" role="button" tabindex="0" data-place="${escapeHTML(place.historical_toponym)}"><span class="place-name">${escapeHTML(place.historical_toponym)}</span><span>${number(place.paragraph_count || 0)} 段</span><span class="status-tag ${cls}" title="${escapeHTML(status)}">${escapeHTML(STATUS_LABELS[status] || status)}</span><span class="coordinate-cell">${coords}</span><span class="candidate-cell" title="${escapeHTML((geo.matched_gazetteer || []).join(", "))}">${escapeHTML((geo.matched_gazetteer || []).slice(0,3).join(", ") || "—")}</span></div>`;
  }).join("");
  $("place-table").innerHTML = values.length ? head + rows : `<div class="empty-state table-empty">${icon("search")}<h3>没有找到符合条件的地名</h3><p>可以尝试较短的关键词，或重置匹配状态。</p><button id="place-clear" class="secondary-button">清除搜索与筛选</button></div>`;
  $("place-clear")?.addEventListener("click",()=> { $("place-search").value = ""; ui.placePage=1; renderPlaces("all"); });
  $("place-table").querySelectorAll("[data-place]").forEach(node => {
    const select = () => {
    const row = geocodeByName(node.dataset.place);
    if (row) {
      showPage("overview");
      if (row.geocode_status === "OK" && row.longitude != null) state.maps.overview.setView([row.latitude,row.longitude],6);
      selectPlace(row);
      if (window.matchMedia("(max-width: 1080px)").matches) $("selection-content").scrollIntoView({block:"center"});
    } else openPlaceProfile(node.dataset.place);
    };
    node.addEventListener("click", select);
    node.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(); } });
  });
}

function drawNetwork() {
  const host = $("network-graph");
  if (!host || !state.events.length) return;
  const personCounts = new Map(), placeCounts = new Map(), events = [];
  for (const row of state.peopleMentions) for (const id of row.character_ids) personCounts.set(id,(personCounts.get(id)||0)+1);
  for (const row of state.placeMentions) placeCounts.set(row.historical_toponym,(placeCounts.get(row.historical_toponym)||0)+1);
  const people = [...personCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,18);
  const places = [...placeCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,18);
  const eventRows = state.events.map(event => ({event, score:event.candidate_person_ids.length+event.candidate_place_mention_ids.length})).sort((a,b)=>b.score-a.score).slice(0,36);
  const nodes = [];
  const personSet = new Set(people.map(row=>row[0]));
  const placeSet = new Set(places.map(row=>row[0]));
  const eventSet = new Set(eventRows.map(row=>row.event.paragraph_id));
  people.forEach(([id,count],i)=>nodes.push({id:`p:${id}`,type:"person",label:state.people.find(row=>row.character_id===id)?.canonical_name||id,count,x:115,y:49+i*35,raw:id}));
  eventRows.forEach(({event},i)=>nodes.push({id:`e:${event.event_id}`,type:"event",label:`第 ${event.chapter_order} 章 · ${event.trigger_surface||EVENT_LABELS[event.event_type_candidate]||event.event_type_candidate}`,count:1,x:365,y:38+i*18,raw:event}));
  places.forEach(([name,count],i)=>nodes.push({id:`l:${name}`,type:"place",label:name,count,x:635,y:49+i*35,raw:name}));
  const edges = [];
  for (const event of state.events) {
    if (!eventSet.has(event.paragraph_id)) continue;
    const enode = `e:${event.event_id}`;
    const aliasesInPara = state.peopleMentionsByParagraph.get(event.paragraph_id) || [];
    for (const mention of aliasesInPara) for (const id of mention.character_ids) if (personSet.has(id)) edges.push([enode,`p:${id}`]);
    const placesInPara = state.placeMentionsByParagraph.get(event.paragraph_id) || [];
    for (const mention of placesInPara) if (placeSet.has(mention.historical_toponym)) edges.push([enode,`l:${mention.historical_toponym}`]);
  }
  const nodeMap = new Map(nodes.map(node=>[node.id,node]));
  const edgeSvg = edges.map(([a,b])=>{const x=nodeMap.get(a),y=nodeMap.get(b);return x&&y?`<line class="graph-edge" data-source="${escapeHTML(a)}" data-target="${escapeHTML(b)}" x1="${x.x}" y1="${x.y}" x2="${y.x}" y2="${y.y}"/>`:""}).join("");
  const colors={person:"#b18b55",event:"#6a9274",place:"#8199a0"};
  const nodeSvg = nodes.map(node=>`<g class="graph-node" tabindex="0" role="button" aria-label="${escapeHTML(node.label)}，查看原文关联" aria-pressed="false" data-node="${escapeHTML(node.id)}"><title>${escapeHTML(node.label)}</title><circle cx="${node.x}" cy="${node.y}" r="${Math.max(4,Math.min(10,4+Math.sqrt(node.count||1)))}" fill="${colors[node.type]}"/><text x="${node.x+14}" y="${node.y+4}" class="${node.type}">${escapeHTML(node.label.slice(0,18))}</text></g>`).join("");
  host.innerHTML = `<svg viewBox="0 0 780 700" role="group" aria-label="人物事件地点文本共现图"><text x="95" y="19" fill="#75806b" font-size="11">人物</text><text x="345" y="19" fill="#75806b" font-size="11">事件段落候选</text><text x="615" y="19" fill="#75806b" font-size="11">原文地名</text>${edgeSvg}${nodeSvg}</svg>`;
  document.querySelector(".graph-guide").textContent = `高频样本：${people.length} 位人物 · ${eventRows.length} 段事件 · ${places.length} 个地名。选择节点查看相邻关系，非完整知识图谱。`;
  host.querySelectorAll("[data-node]").forEach(node=>bindRecordAction(node,()=>showNetworkDetail(node.dataset.node)));
  highlightGraph(ui.graphSelection);
}
function highlightGraph(id) {
  const host = $("network-graph"), connected = new Set(id ? [id] : []);
  host.classList.toggle("has-selection", Boolean(id));
  host.querySelectorAll(".graph-edge").forEach(edge => {
    const selected = Boolean(id) && (edge.dataset.source === id || edge.dataset.target === id);
    edge.classList.toggle("related", selected);
    if (selected) { connected.add(edge.dataset.source); connected.add(edge.dataset.target); }
  });
  host.querySelectorAll(".graph-node").forEach(node => {
    node.classList.toggle("related", connected.has(node.dataset.node));
    node.classList.toggle("selected", node.dataset.node === id);
    node.setAttribute("aria-pressed", String(node.dataset.node === id));
  });
  $("network-clear").hidden = !id;
}
function showNetworkDetail(id) {
  ui.graphSelection = id; highlightGraph(id);
  const [type, key] = id.split(":",2);
  let title=key, mentions=[];
  if (type === "p") {
    const character=state.people.find(row=>row.character_id===key); title=character?.canonical_name||key;
    mentions=[...new Map(state.peopleMentions.filter(row=>row.character_ids.includes(key)).map(row=>[row.paragraph_id,row])).values()].slice(0,20).map(row=>({chapter_id:row.chapter_id,paragraph_id:row.paragraph_id,text:paragraphText(row.paragraph_id)||row.surface_form}));
  } else if (type === "l") {
    title=key; mentions=[...new Map(state.placeMentions.filter(row=>row.historical_toponym===key).map(row=>[row.paragraph_id,row])).values()].slice(0,20).map(row=>({chapter_id:row.chapter_id,paragraph_id:row.paragraph_id,text:paragraphText(row.paragraph_id)||row.historical_toponym}));
  } else {
    const event=state.events.find(row=>row.event_id===key); if(event){title=`${EVENT_LABELS[event.event_type_candidate] || "事件"} · ${event.trigger_surface}`;mentions=[{chapter_id:event.chapter_id,paragraph_id:event.paragraph_id,text:event.source_excerpt}];}
  }
  const host=$("network-detail"); host.className="compact-list"; host.innerHTML=`<h3>${escapeHTML(title)}</h3><p class="evidence-note">高亮连线仅表示事件段落共现。下方展示最多 20 段原文出处，点击可阅读。</p>${mentions.map(row=>`<div class="list-row" data-chapter="${escapeHTML(row.chapter_id)}" data-paragraph="${escapeHTML(row.paragraph_id)}"><div class="list-row-meta">第 ${findChapter(row.chapter_id)?.source_ordinal || "?"} 章 · ${escapeHTML(row.paragraph_id)}</div><div class="list-row-excerpt">${escapeHTML(row.text.slice(0,180))}</div></div>`).join("")}`;
  host.querySelectorAll("[data-paragraph]").forEach(node=>bindRecordAction(node,()=>jumpToParagraph(node.dataset.chapter,node.dataset.paragraph)));
}

function renderFindings() {
  const e=state.build.extraction,g=state.build.geocoding,analysis=state.analysis;
  const resolved=g.coordinate_status_counts?.OK||0, multi=g.coordinate_status_counts?.MULTIPLE_MATCHES||0, noMatch=g.coordinate_status_counts?.NO_MATCH||0;
  const cards=[
    ["候选战争段落",number(e.event_candidates_by_type?.war||0),"触发词规则，不是人工事件集"],
    ["主路径唯一匹配",number(resolved),`${number(g.coordinate_source_period_counts?.historic||0)} 历史库 / ${number(g.coordinate_source_period_counts?.modern||0)} 现代`],
    ["多候选保留",number(multi),"未强制选址"],
    ["核密度输入点",number(analysis.war_candidate_point_features),"战争段落与地名同段共现"]
  ];
  $("findings-summary").innerHTML=cards.map(row=>`<div class="finding-card"><strong>${row[1]}</strong><span>${row[0]} · ${row[2]}</span></div>`).join("");
  $("supported-questions").innerHTML=[
    `指定 EPUB 转换文本包含 ${state.chapters.length} 个章节，正文与整合版逐章通过对比。`,
    `哪些地名表面形式在何章何段落出现，并对应哪些现代或历史 CHGIS 候选。`,
    `规则战争段落候选中，有多少与唯一历史地名志候选同段共现；其有效年代可能未知。`,
    `主要人物名与地名在小说叙事顺序中的段落共现。`
  ].map(text=>`<li>${escapeHTML(text)}</li>`).join("");
  $("unsupported-questions").innerHTML=[
    "不能据此确认小说事件确曾发生、叙事年份等于史实年代，或角色确实走过连线。",
    "不能将自动地名志匹配当作同名历史地点身份核验；CHGIS 坐标 datum 有来源假设。",
    "不能声称精确道路最短路径、历史政区边界、人物出生地、生卒年或寿命分布。",
    "规则候选未经过人工标注评测，不能把抽取数量当作准确率或完整人物/事件目录。"
  ].map(text=>`<li>${escapeHTML(text)}</li>`).join("");
  const source=$("source-snapshot");
  const entries=[
    ["His-Geo 独立实现版本",g.hisgeo_commit], ["作者官方代码版本",g.hisgeo_official_commit],
    ["CHGIS 地名志 SHA-256",g.historic_tgaz_source_sha256], ["坐标系来源声明",g.historic_crs_statement],
    ["地理编码模式",g.geocoder_mode], ["原始语料来源",state.build.corpus.source_root],
    ["付费推理调用",String(g.paid_api_calls===0?"0 次 · 全程离线":"详见构建清单")], ["原文章节数",`${state.build.corpus.chapter_count} 章`]
  ];
  source.innerHTML=entries.map(([key,value])=>`<div class="source-value"><span>${escapeHTML(key)}<button class="copy-value" data-copy-value="${escapeHTML(value)}" title="复制${escapeHTML(key)}" aria-label="复制${escapeHTML(key)}">${icon("copy")}</button></span><code>${escapeHTML(value)}</code></div>`).join("");
  source.querySelectorAll("[data-copy-value]").forEach(button=>button.addEventListener("click",async()=>{
    try { await navigator.clipboard.writeText(button.dataset.copyValue); toast("已复制来源信息"); }
    catch (_) { toast("当前浏览器无法写入剪贴板，可直接选中该值复制"); }
  }));
}

function selectMapResult(feature) {
  const props=feature.properties;
  const event=state.events.find(row=>row.event_id===props.event_id);
  if(event) selectEvent(event);
}
function bindControls() {
  try { setReaderFont(localStorage.getItem("sanguo-reader-font"), false); } catch (_) { setReaderFont(18, false); }
  $("reader-font-smaller").addEventListener("click",()=>setReaderFont(ui.readerFont-1));
  $("reader-font-larger").addEventListener("click",()=>setReaderFont(ui.readerFont+1));
  $("chapter-search").addEventListener("input",renderChapterList);
  $("clear-text-search").addEventListener("click",clearTextSearch);
  $("text-search").addEventListener("input",()=> { if (!$("text-search").value) clearTextSearch(); });
  for (const [id,delta] of [["reader-prev",-1],["reader-next",1]]) $(id).addEventListener("click",()=> {
    selectChapter(state.selectedChapter+delta); document.querySelector(".reader-toolbar").scrollIntoView({block:"start"});
  });
  setupTrackControls();
  setupMapAssistant();
  $("track-reset").addEventListener("click",()=> {
    setTrackChapter(state.chapters.length);
    if (ui.trackBounds?.isValid()) state.maps.tracks.fitBounds(ui.trackBounds,{padding:[36,36],maxZoom:5.6,animate:false});
    refreshTrackLabels();
  });
  $("track-prev-record").addEventListener("click",()=>focusTrackRecord(ui.trackIndex-1));
  $("track-next-record").addEventListener("click",()=>focusTrackRecord(ui.trackIndex+1));
  $("network-clear").addEventListener("click",()=> {
    ui.graphSelection=null; highlightGraph(null);
    $("network-detail").className="empty-state";
    $("network-detail").innerHTML=`${icon("network")}<h3>从一个节点开始</h3><p>选择人物、事件或地名，查看它们的原文关联。</p>`;
  });
  for (const id of ["analysis-density","analysis-buffers","analysis-events"]) $(id).addEventListener("change",renderAnalysisMap);
  $("overview-reset").addEventListener("click", () => state.maps.overview.setView(MAP_HOME.center, MAP_HOME.zoom));
  $("overview-clear-filters").addEventListener("click",()=> {
    $("event-filter").value="all"; $("person-filter").value="all"; renderChapterEvents(); drawOverviewMap();
  });
  $("chapter-range").addEventListener("input",event=>selectChapter(event.target.value));
  $("chapter-play").addEventListener("click",toggleChapterPlayback);
  $("chapter-speed").addEventListener("change",()=> { if (state.chapterPlaying) { stopChapterPlayback(); toggleChapterPlayback(); } });
  $("chapter-prev").addEventListener("click",()=>selectChapter(state.selectedChapter-1));
  $("chapter-next").addEventListener("click",()=>selectChapter(state.selectedChapter+1));
  $("place-label-toggle").addEventListener("change",drawOverviewMap);
  $("event-filter").addEventListener("change",()=> {renderChapterEvents();drawOverviewMap();});
  $("person-filter").addEventListener("change",()=> {renderChapterEvents();drawOverviewMap();});
  $("search-button").addEventListener("click",searchText);
  $("text-search").addEventListener("keydown",event=>{if(event.key==="Enter")searchText()});
  $("track-person").addEventListener("change",()=>{ trackPlayback.mode="single"; drawTracks(); });
  $("place-search").addEventListener("input",()=> {ui.placePage=1;renderPlaces();});
  document.querySelectorAll("[data-place-filter]").forEach(button=>button.addEventListener("click",()=>{
    ui.placePage=1; renderPlaces(button.dataset.placeFilter); $("place-table").scrollTop=0;
  }));
  for (const [id,delta] of [["place-page-prev",-1],["place-page-next",1]]) $(id).addEventListener("click",()=> {
    ui.placePage+=delta;renderPlaces(); $("place-table").scrollTop=0;
  });
  window.addEventListener("scroll",()=> {$("back-top").hidden=window.scrollY<500;},{passive:true});
  $("back-top").addEventListener("click",()=>window.scrollTo({top:0,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"}));
}

async function main() {
  $("load-retry").addEventListener("click",()=>location.reload());
  try {
    await loadData();
    setupNavigation();
    setupMaps();
    refreshTerritory(chapterYear(state.selectedChapter), true);
    renderSummary();
    bindControls();
    const initial=location.hash.slice(1);
    showPage(PAGE_LABELS[initial] ? initial : "overview", false);
    if (state.chapters.length !== 119) throw new Error(`Expected 119 chapters, loaded ${state.chapters.length}`);
    $("app-loading").hidden = true;
    if (typeof cockpitReady === "function") cockpitReady();
    // 地图已经画出来了，剩下的数据在后台补，不挡首屏
    setTimeout(() => {
      loadDeferredData().catch(error => console.error("[后台补数据]", error));
    }, 80);
  } catch (error) {
    console.error(error);
    $("load-status").textContent = "站点数据加载失败";
    $("load-status").style.color = "#d27761";
    $("app-loading").classList.add("load-error");
    $("app-loading").querySelector("strong").textContent="站点数据暂未载入";
    $("loading-message").textContent="请刷新页面重试；本地预览时请确认本地服务仍在运行。";
    $("load-retry").hidden=false;
    toast(`数据加载失败：${error.message}`);
  }
}
document.addEventListener("DOMContentLoaded", main);
