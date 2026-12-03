/**
 * 生成零水印登记值：对随站点发布的矢量数据做凸包分层，抽出 Zheng 2025 的 bit 串，
 * 写进 frontend/data/historical/watermark_baseline.json。
 *
 * 用的是和网页端同一个 JS 实现（frontend/zero-watermark.js），所以登记值和页面
 * 重新提取的结果可以逐位比对，不会出现"两套实现算出不同指纹"的问题。
 *
 * 用法：node scripts/build_watermark_baseline.mjs
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const watermark = require(path.join(root, "frontend", "zero-watermark.js"));

const source = path.join(root, "frontend", "data", "historical", "three_kingdoms_250.geojson");
const target = path.join(root, "frontend", "data", "historical", "watermark_baseline.json");

const raw = fs.readFileSync(source);
const geojson = JSON.parse(raw.toString("utf8"));
const points = watermark.extractPoints(geojson);

const started = Date.now();
const result = watermark.convexLayerWatermark(points);
const elapsed = Date.now() - started;

const baseline = {
  algorithm: "convex-layer zero watermark (Zhou et al. 2025, Computers & Geosciences 196:105861)",
  source: "three_kingdoms_250.geojson",
  sourceSha256: crypto.createHash("sha256").update(raw).digest("hex"),
  registeredAt: new Date().toISOString().slice(0, 10),
  points: points.length,
  layers: result.layers,
  length: result.bits.length,
  ones: result.bits.reduce((sum, bit) => sum + bit, 0),
  bits: result.bits.join(""),
  hex: watermark.bitsToHex(result.bits),
  layerVertices: result.q,
  layerAreas: result.a.map(value => Number(value.toFixed(6)))
};

fs.writeFileSync(target, JSON.stringify(baseline, null, 1), "utf8");
console.log(`点数 ${baseline.points}，凸包层数 ${baseline.layers}，水印长度 ${baseline.length}（1 的个数 ${baseline.ones}）`);
console.log(`计算耗时 ${elapsed} ms，登记值写入 ${path.relative(root, target)}`);
console.log(`指纹前 64 位：${baseline.bits.slice(0, 64)}`);
