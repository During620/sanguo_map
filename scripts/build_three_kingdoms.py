"""重建三国疆域面（250 年）：把三块独立多边形合成一个互不重叠、无缝的划分。

做法：
1. 取 Cliopatria 里 250 年的曹魏 / 蜀汉 / 东吴三块记录；
2. 三块先求并集，消除它们之间的缝隙与重叠（源头数据是各自独立绘制的，接缝对不上）；
3. 再用两条示意分界线切开：
   - 魏/蜀：秦岭—大巴山一线
   - 蜀/吴：三峡—武陵—南岭一线
   分界线先做中点位移扰动，避免出现直线；
4. Chaikin 平滑去掉栅格化的锯齿台阶，并轻微外扩，防止相邻面之间出现发丝缝。

依赖：shapely（`pip install shapely`）。仅用于重新生成数据，不进网页运行时。
输入：data/historical/_incoming/cliopatria.geojson（原始数据集，未入库）
输出：frontend/data/historical/three_kingdoms_250.geojson
"""
import json
import math
import os
import random

from shapely.geometry import LineString, MultiPolygon, Polygon, mapping, shape
from shapely.ops import split, unary_union

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "historical", "_incoming", "cliopatria.geojson")
OUT = os.path.join(ROOT, "frontend", "data", "historical", "three_kingdoms_250.geojson")

YEAR = 250
NAMES = {"Cao Wei": ("魏", "Cao Wei"), "Shu Han": ("蜀", "Shu Han"), "Eastern Wu": ("吴", "Eastern Wu")}

# 示意分界线：两端伸出图外，保证能完整切开
WEI_SHU = [(88.0, 38.5), (96.0, 36.8), (102.0, 35.4), (104.8, 34.4), (106.6, 33.9),
           (108.2, 33.6), (109.6, 33.0), (110.9, 32.3), (112.8, 32.9), (114.8, 33.2),
           (116.6, 32.8), (118.4, 32.2), (120.0, 31.7), (121.4, 31.2), (122.8, 30.9)]
SHU_WU = [(111.3, 32.6), (110.0, 31.0), (109.2, 29.2), (108.8, 27.6), (107.8, 26.0),
          (106.8, 24.4), (105.2, 22.8), (103.6, 21.4), (101.0, 19.4), (97.0, 16.8)]


def jitter_line(coords, amplitude=0.45, levels=6, seed=7):
    """中点位移 + 平滑，让分界线不是直线。"""
    rnd = random.Random(seed)
    pts = [list(map(float, c)) for c in coords]
    for level in range(levels):
        amp = amplitude / (2 ** level)
        new = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            dx, dy = b[0] - a[0], b[1] - a[1]
            length = math.hypot(dx, dy) or 1.0
            nx, ny = -dy / length, dx / length
            off = rnd.uniform(-amp, amp)
            new.extend([[mx + nx * off, my + ny * off], b])
        pts = new
    for _ in range(2):
        sm = [pts[0]]
        for a, b, c in zip(pts, pts[1:], pts[2:]):
            sm.append([(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4])
        sm.append(pts[-1])
        pts = sm
    return LineString(pts)


def split_geom(geom, line):
    if not line.intersects(geom):
        return [geom]
    try:
        parts = [g for g in split(geom, line).geoms if g.geom_type == "Polygon" and g.area > 0.02]
        return parts or [geom]
    except Exception:
        return [geom]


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


def smooth_polygons(geom, iters=2, grow=0.004):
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
    return out


def area_km2(poly):
    return poly.area * 111.32 ** 2 * math.cos(math.radians(poly.centroid.y))


def main():
    data = json.load(open(SRC, encoding="utf-8"))
    polys = {}
    for feat in data["features"]:
        prop = feat["properties"]
        if prop.get("Name") in NAMES and prop["FromYear"] <= YEAR <= prop["ToYear"]:
            polys[prop["Name"]] = shape(feat["geometry"])
    if len(polys) != 3:
        raise SystemExit("没有找到三国的三条记录，请检查输入数据")

    land = unary_union(list(polys.values()))
    parts = list(land.geoms) if land.geom_type == "MultiPolygon" else [land]

    parts = [p for piece in parts for p in split_geom(piece, jitter_line(WEI_SHU, seed=11))]
    final = []
    for piece in parts:
        if piece.intersection(polys["Shu Han"]).area > 0.35 * piece.area:
            final.extend(split_geom(piece, jitter_line(SHU_WU, seed=23)))
        else:
            final.append(piece)

    assigned = {cn: [] for cn, _ in NAMES.values()}
    for piece in final:
        best = max(polys, key=lambda k: piece.intersection(polys[k]).area)
        assigned[NAMES[best][0]].append(piece)

    features = []
    for cn, pieces in assigned.items():
        if not pieces:
            continue
        geom = unary_union(smooth_polygons(unary_union(pieces))).simplify(0.002, preserve_topology=True)
        features.append({
            "type": "Feature",
            "properties": {
                "name": cn,
                "name_en": [en for c, en in NAMES.values() if c == cn][0],
                "year": YEAR,
                "area_km2": round(area_km2(geom) / 1000) * 1000,
                "source": "Cliopatria (CC BY 4.0)；分界线按史书示意重绘",
            },
            "geometry": mapping(geom),
        })
        print(cn, round(area_km2(geom) / 1e4), "万 km²")

    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": features}, fh, ensure_ascii=False, separators=(",", ":"))
    print("输出", OUT, round(os.path.getsize(OUT) / 1024, 1), "KB")


if __name__ == "__main__":
    main()
