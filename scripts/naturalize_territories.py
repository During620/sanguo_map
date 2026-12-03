"""把疆域边界「自然化」：加密顶点 + 用同一套噪声场整体抖动。

为什么要做：
1. 现在很多边是直尺画出来的长直线（Voronoi 分区、地图裁切都会留下直边）；
2. 国界之间会出现直角缺口、尖刺，看着像贴图没对齐。

做法：
- 每条边按 0.06° 加密，保证直线中段也有顶点可动；
- 位移量只由经纬度决定（值噪声），所以相邻国家共享的那条边会被推成同一条曲线，
  不会裂开；固定种子，每次生成结果一致。
- 最后用 shapely 修拓扑（buffer(0)），丢掉面积过小的碎片。

输出覆盖：frontend/data/historical/kingdoms_timeline.geojson
           frontend/data/historical/three_kingdoms_250.geojson
"""
from __future__ import annotations

import json
import math
import os
import sys

from shapely.geometry import MultiPolygon, Polygon, shape
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HIST = os.path.join(ROOT, "frontend", "data", "historical")
TARGETS = ["kingdoms_timeline.geojson", "three_kingdoms_250.geojson"]

MAX_STEP = 0.05      # 加密步长（度）
AMP = 0.05           # 抖动幅度（度），约 5 公里
LATTICE = 0.45       # 低频噪声网格（度）
LATTICE2 = 0.13      # 高频噪声网格（度）
SEED = 20261203


def _hash01(ix: int, iy: int, salt: int) -> float:
    n = (ix * 374761393 + iy * 668265263 + salt * 2654435761 + SEED) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    n = n ^ (n >> 16)
    return n / 0xFFFFFFFF


def _value_noise(x: float, y: float, salt: int) -> float:
    gx, gy = x / LATTICE, y / LATTICE
    ix, iy = math.floor(gx), math.floor(gy)
    fx, fy = gx - ix, gy - iy
    sx, sy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    n00 = _hash01(ix, iy, salt)
    n10 = _hash01(ix + 1, iy, salt)
    n01 = _hash01(ix, iy + 1, salt)
    n11 = _hash01(ix + 1, iy + 1, salt)
    nx0 = n00 + (n10 - n00) * sx
    nx1 = n01 + (n11 - n01) * sx
    return (nx0 + (nx1 - nx0) * sy) * 2 - 1


def displace(lon: float, lat: float) -> tuple[float, float]:
    # 低纬度经度方向的实际距离更短，按 cos(lat) 补偿，避免形状被拉扁
    scale = max(0.35, math.cos(math.radians(lat)))
    low_x = _value_noise(lon, lat, 1)
    low_y = _value_noise(lon, lat, 2)
    high_x = _value_noise(lon * LATTICE / LATTICE2, lat * LATTICE / LATTICE2, 3)
    high_y = _value_noise(lon * LATTICE / LATTICE2, lat * LATTICE / LATTICE2, 4)
    dx = (0.68 * low_x + 0.32 * high_x) * AMP / scale
    dy = (0.68 * low_y + 0.32 * high_y) * AMP
    return (lon + dx, lat + dy)


def densify(ring: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out = []
    for (x1, y1), (x2, y2) in zip(ring[:-1], ring[1:]):
        out.append((x1, y1))
        span = max(abs(x2 - x1), abs(y2 - y1))
        steps = int(span / MAX_STEP)
        if steps > 1:
            for i in range(1, steps):
                t = i / steps
                out.append((x1 + (x2 - x1) * t, y1 + (y2 - y1) * t))
    out.append(ring[-1])
    return out


def naturalize_ring(ring) -> list[tuple[float, float]]:
    pts = [(float(x), float(y)) for x, y in ring]
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    pts = densify(pts)
    return [displace(x, y) for x, y in pts]


def naturalize_geometry(geom):
    g = shape(geom).simplify(0.012, preserve_topology=True)
    if g.is_empty:
        return geom
    parts = [g] if isinstance(g, Polygon) else list(g.geoms)
    fixed = []
    for part in parts:
        if part.area < 0.004:
            continue
        shell = naturalize_ring(part.exterior.coords)
        holes = [naturalize_ring(r.coords) for r in part.interiors]
        poly = Polygon(shell, holes)
        if not poly.is_valid:
            poly = poly.buffer(0)
        if poly.is_empty:
            continue
        if isinstance(poly, MultiPolygon):
            fixed.extend([p for p in poly.geoms if p.area >= 0.004])
        elif poly.area >= 0.004:
            fixed.append(poly)
    if not fixed:
        return geom
    merged = unary_union(fixed)
    return orient(merged, 1.0).__geo_interface__


def main() -> None:
    for name in TARGETS:
        path = os.path.join(HIST, name)
        data = json.load(open(path, encoding="utf-8"))
        before = sum(len(json.dumps(f["geometry"])) for f in data["features"])
        for feature in data["features"]:
            feature["geometry"] = naturalize_geometry(feature["geometry"])
        after = sum(len(json.dumps(f["geometry"])) for f in data["features"])
        json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        size = os.path.getsize(path)
        print(f"{name}: 几何 {before/1024:.0f} KB → {after/1024:.0f} KB，文件 {size/1048576:.2f} MB")


if __name__ == "__main__":
    main()
