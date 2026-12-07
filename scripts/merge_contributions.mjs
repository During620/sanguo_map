/**
 * 把志愿者提交的修正文件合并进 data/contributions.json。
 *
 * 流程（不需要 GitHub）：
 *   1. 用户在网页上点「下载提交文件」，得到一个 .json；
 *   2. 把文件放进 data/inbox/；
 *   3. 运行发布（发布.cmd 会先跑本脚本），或手动执行
 *        node scripts/merge_contributions.mjs
 *   4. 脚本校验字段、编号、追加到 contributions.json，把已处理的文件移到 data/inbox/done/。
 *
 * 提交文件格式（网页自动生成）：
 *   { "title": "...", "note": "...", "evidence": "official_history",
 *     "kind": "地名位置", "lon": 115.974, "lat": 39.486, "link": "https://..." }
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const inbox = path.join(root, "data", "inbox");
const done = path.join(inbox, "done");
const target = path.join(root, "data", "contributions.json");
const EVIDENCE = new Set(["official_history", "gazetteer", "fieldwork", "speculation", "web"]);

if (!fs.existsSync(inbox)) { console.log("没有 data/inbox，跳过"); process.exit(0); }
const files = fs.readdirSync(inbox).filter(name => name.toLowerCase().endsWith(".json"));
if (!files.length) { console.log("inbox 里没有待合并的提交"); process.exit(0); }

const store = JSON.parse(fs.readFileSync(target, "utf8"));
store.items = store.items || [];
let sequence = store.items.reduce((max, item) => {
  const match = /^vgi-(\d+)$/.exec(item.id || "");
  return Math.max(max, match ? Number(match[1]) : 0);
}, 0);

fs.mkdirSync(done, { recursive: true });
let merged = 0;
for (const file of files) {
  const full = path.join(inbox, file);
  let payload;
  try {
    // 记事本另存的 UTF-8 会带 BOM，先去掉再解析
    payload = JSON.parse(fs.readFileSync(full, "utf8").replace(/^\uFEFF/, ""));
  } catch { console.warn(`跳过 ${file}：不是合法 JSON`); continue; }

  const title = String(payload.title || "").trim();
  const lon = Number(payload.lon);
  const lat = Number(payload.lat);
  const evidence = String(payload.evidence || "speculation");
  if (!title || !Number.isFinite(lon) || !Number.isFinite(lat) || !EVIDENCE.has(evidence)) {
    console.warn(`跳过 ${file}：缺少标题或坐标，或依据类型不在允许值内`);
    continue;
  }

  sequence += 1;
  store.items.push({
    id: `vgi-${String(sequence).padStart(4, "0")}`,
    status: "pending",
    target: { kind: String(payload.kind || "其他"), name: String(payload.name || title).slice(0, 40) },
    lon: Number(lon.toFixed(5)),
    lat: Number(lat.toFixed(5)),
    title: title.slice(0, 60),
    note: String(payload.note || "").slice(0, 800),
    evidence,
    link: String(payload.link || "").slice(0, 300),
    submitted_by: String(payload.submitted_by || "匿名志愿者").slice(0, 40),
    submitted_at: new Date(payload.time || Date.now()).toISOString().slice(0, 10),
    review: null
  });
  fs.renameSync(full, path.join(done, file));
  merged += 1;
  console.log(`已合并 ${file} → vgi-${String(sequence).padStart(4, "0")}`);
}

fs.writeFileSync(target, JSON.stringify(store, null, 2) + "\n", "utf8");
console.log(`本次合并 ${merged} 条，contributions.json 现有 ${store.items.length} 条（状态均为 pending，审核后改成 accepted 再发布）`);
