import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputArg = process.argv.indexOf("--out");
const dist = outputArg >= 0 ? path.resolve(process.argv[outputArg + 1]) : path.join(root, "dist");
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const readJsonl = file => fs.readFileSync(path.join(root, file), "utf8")
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));

if (fs.existsSync(dist)) throw new Error(`Output already exists; choose a new --out directory: ${dist}`);
fs.mkdirSync(path.join(dist, "data"), { recursive: true });
fs.mkdirSync(path.join(dist, "docs"), { recursive: true });

fs.copyFileSync(path.join(root, "frontend", "index.html"), path.join(dist, "index.html"));
fs.cpSync(path.join(root, "frontend"), path.join(dist, "frontend"), {
  recursive: true,
  filter: source => {
    const relative = path.relative(path.join(root, "frontend"), source);
    if (relative === "index.html") return false;
    // data/basemap 已经打进 data/*.json 分片了，但 data/historical 是网页直接请求的，必须带上
    if (relative === "data") return true; // 目录本身要保留，否则下面没法递归
    if (relative.startsWith("data")) {
      // data/historical 是网页直接请求的矢量数据，data/tiles 是切好的地形瓦片，都要带上
      return relative.startsWith(path.join("data", "historical")) || relative.startsWith(path.join("data", "tiles"));
    }
    return true;
  }
});
fs.copyFileSync(path.join(root, "docs", "FINAL_PROJECT_REPORT.md"), path.join(dist, "docs", "FINAL_PROJECT_REPORT.md"));

// 首屏只给"地图要用"的部分：章节正文、地名清单都拆出去，等地图出来再补
const chapters = readJson("data/processed/chapters.json");
const bodies = chapters.map(chapter => ({ chapter_id: chapter.chapter_id, body: chapter.body || "" }));
const chaptersMeta = chapters.map(({ body, ...rest }) => rest);

// 历史地名清洗：Aho-Corasick 切词会把「上马」「万岁」这类普通词当成地名，
// 人工复核后的删除清单写在 data/extracted/place_exclusions.json。
const placeExclusions = readJson("data/extracted/place_exclusions.json");
const excludedNames = new Set(placeExclusions.removed.map(item => item.name));
const allPlaces = readJson("data/extracted/places.json");
const keptPlaces = allPlaces.filter(place => !excludedNames.has(place.historical_toponym));
const keptPlaceIds = new Set(keptPlaces.map(place => place.place_id));
const keptPlaceMentions = readJsonl("data/extracted/place_mentions.jsonl")
  .filter(row => keptPlaceIds.has(row.place_id) && !excludedNames.has(row.historical_toponym));
const keptGeocodes = readJsonl("data/extracted/geocoding_results.jsonl")
  .filter(row => !excludedNames.has(row.historical_toponym));
// 点位换成「年代对得上」的 CHGIS 历史点位（184–280 年），不用现代行政区几何中心
const placePoints = readJson("data/extracted/place_points.json").points;
const geoByName = new Map(keptGeocodes.map(row => [row.historical_toponym, row]));
const mergedGeocodes = keptPlaces.map(place => {
  const name = place.historical_toponym;
  const base = geoByName.get(name) || { historical_toponym: name };
  const point = placePoints[name];
  if (!point) {
    return base.longitude == null ? null : { ...base, point_basis: "现代行政区中心（精度较低）" };
  }
  return {
    ...base,
    historical_toponym: name,
    longitude: point.lon,
    latitude: point.lat,
    match_status: "PERIOD_POINT",
    geocode_status: "OK",
    matched_gazetteer: point.gazetteer_id ? [point.gazetteer_id] : [],
    matched_administrative_level: point.level,
    matched_period: `${point.valid_from}–${point.valid_to}`,
    maximum_error_distance_km: null,
    point_basis: point.basis,
    point_name: point.gazetteer_name
  };
}).filter(Boolean);
console.log(`地名清洗 ${allPlaces.length} → ${keptPlaces.length}（删 ${excludedNames.size}）；有点位 ${mergedGeocodes.length}`);

const chunks = {
  bodies: { chapters: bodies },
  places: { places: keptPlaces },
  core: {
    chapters: chaptersMeta,
    people: readJson("data/extracted/characters.json"),
    times: readJsonl("data/extracted/time_expressions.jsonl"),
    build: readJson("outputs/logs/build_manifest.json"),
    analysis: readJson("outputs/analysis/analysis_summary.json"),
    contributions: readJson("data/contributions.json").items,
    eventGeo: readJson("outputs/geojson/event_candidates_resolved.geojson"),
    bufferGeo: readJson("outputs/geojson/battlefield_buffers.geojson"),
    trackGeo: readJson("outputs/geojson/character_narrative_tracks.geojson")
  },
  events: {
    events: readJsonl("data/extracted/event_candidates.jsonl"),
    kdeGeo: readJson("outputs/geojson/war_candidate_kde.geojson")
  },
  mentions: {
    characterMentions: readJsonl("data/extracted/character_mentions.jsonl"),
    placeMentions: keptPlaceMentions
  },
  geocodes: {
    geocodes: mergedGeocodes
  },
  "basemap-admin": {
    adminProvince: readJson("frontend/data/basemap/china_admin_2024/province.geojson"),
    adminCity: readJson("frontend/data/basemap/china_admin_2024/city.geojson")
  },
  "basemap-county": {
    adminCounty: readJson("frontend/data/basemap/china_admin_2024/county.geojson")
  },
  "basemap-world": {
    countries: readJson("frontend/data/basemap/countries.geojson"),
    rivers: readJson("frontend/data/basemap/rivers.geojson"),
    lakes: readJson("frontend/data/basemap/lakes.geojson")
  }
};

for (const [name, payload] of Object.entries(chunks)) {
  const file = path.join(dist, "data", `${name}.json`);
  const body = JSON.stringify(payload);
  fs.writeFileSync(file, body, "utf8");
  console.log(`${name.padEnd(16)} ${(Buffer.byteLength(body) / 1048576).toFixed(2)} MB`);
}

const files = [];
(function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push(full);
  }
})(dist);
const bytes = files.reduce((sum, file) => sum + fs.statSync(file).size, 0);
console.log(`dist: ${files.length} files, ${(bytes / 1048576).toFixed(2)} MB`);
