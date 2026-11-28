"""生成三国州界示意面与州名标注位置。

做法：以各州治所为种子点做泰森多边形，裁到三国陆地范围，再做平滑与扰动，
让界线看起来像手绘的州界，而不是数学切出来的直线。

注意：这是**示意**州界，不是 CHGIS 的精确州郡边界（CHGIS 不允许再分发）。
输出：frontend/data/historical/zhou_boundaries.geojson
"""
import json
import os
import sys

from shapely.geometry import MultiPoint, Polygon, mapping, shape
from shapely.ops import unary_union, voronoi_diagram

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))

from territory_texture import roughen  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TIMELINE = os.path.join(ROOT, "frontend", "data", "historical", "kingdoms_timeline.geojson")
OUT = os.path.join(ROOT, "frontend", "data", "historical", "zhou_boundaries.geojson")

# 州名与州治（今地坐标，取通行说法的大致位置）
ZHOU = [
    ("司隶", 108.9, 34.3),   # 长安/洛阳一带
    ("冀州", 114.6, 36.4),   # 邺
    ("兖州", 115.2, 35.6),   # 鄄城
    ("豫州", 113.8, 34.0),   # 许
    ("青州", 118.3, 36.8),   # 临淄
    ("徐州", 117.9, 34.3),   # 下邳
    ("荆州", 112.2, 30.3),   # 江陵
    ("扬州", 118.8, 32.1),   # 建业
    ("益州", 104.1, 30.7),   # 成都
    ("凉州", 102.6, 37.9),   # 武威
    ("并州", 112.5, 37.9),   # 晋阳
    ("幽州", 116.4, 39.9),   # 蓟
    ("交州", 105.9, 21.0),   # 龙编
]


def chaikin(ring, iters=2):
    pts = [(float(x), float(y)) for x, y in ring]
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    for _ in range(iters):
        new = []
        for a, b in zip(pts, pts[1:]):
            new.append((0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]))
            new.append((0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]))
        new.append(new[0])
        pts = new
    return pts


def smooth_poly(geom, iters=2, grow=0.0):
    polys = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
    out = []
    for poly in polys:
        if poly.is_empty or poly.area <= 0:
            continue
        try:
            p = Polygon(chaikin(poly.exterior.coords, iters), [chaikin(h.coords, iters) for h in poly.interiors])
        except Exception:
            continue
        if not p.is_valid:
            p = p.buffer(0)
        if grow:
            p = p.buffer(grow, join_style=1)
        if p.is_valid and not p.is_empty:
            out.append(p)
    return unary_union(out) if out else None


SEATS = {name: (lon, lat) for name, lon, lat in ZHOU}


def main():
    data = json.load(open(TIMELINE, encoding="utf-8"))
    feats = [f for f in data["features"] if f["properties"]["from"] == 238]
    land = unary_union([shape(f["geometry"]) for f in feats])
    land = land.buffer(0.12, join_style=1).buffer(-0.12, join_style=1)

    seeds = MultiPoint([(lon, lat) for _, lon, lat in ZHOU])
    cells = voronoi_diagram(seeds, envelope=land.envelope.buffer(2))
    cells = [g for g in cells.geoms if g.geom_type == "Polygon"]

    assigned = {}
    for name, lon, lat in ZHOU:
        pt = Polygon([(lon, lat), (lon + 1e-4, lat), (lon, lat + 1e-4)])
        best, best_area = None, -1
        for cell in cells:
            inter = cell.intersection(pt).area
            if inter > best_area:
                best, best_area = cell, inter
        if best is None:
            continue
        region = best.intersection(land)
        if region.is_empty:
            continue
        assigned[name] = region

    entries = []
    for name, region in assigned.items():
        region = smooth_poly(region, iters=2)
        if region is None:
            continue
        region = roughen(region, amp=0.12, step=0.07).simplify(0.03, preserve_topology=True)
        entries.append([name, region])

    # 依次挖掉后面的，保证互不重叠
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            if entries[i][1].intersects(entries[j][1]):
                entries[i][1] = entries[i][1].difference(entries[j][1])

    features = []
    for name, region in entries:
        if region.is_empty:
            continue
        from shapely.geometry import Point
        seat = SEATS[name]
        pt = Point(seat) if region.contains(Point(seat)) else region.representative_point()
        features.append({
            "type": "Feature",
            "properties": {"name": name, "label_x": round(pt.x, 3), "label_y": round(pt.y, 3)},
            "geometry": mapping(region),
        })

    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": features}, fh, ensure_ascii=False, separators=(",", ":"))
    print("输出", OUT, round(os.path.getsize(OUT) / 1024, 1), "KB", "州", len(features))
    for f in features:
        print(" ", f["properties"]["name"], f["properties"]["label_x"], f["properties"]["label_y"])


if __name__ == "__main__":
    main()
