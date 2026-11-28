"""按年份生成三国政权演变的快照（184–280），供网页"随章节变色"使用。

数据源：Cliopatria（Seshat Global History Databank，CC BY 4.0）按年份分段的政权记录。
有些年份的数据只有"汉"一个大块（曹操控制的朝廷），这里用蜀汉益州把它减去，
以便表现刘备入蜀后益州单独成色。

输出：frontend/data/historical/kingdoms_timeline.geojson
"""
import json
import os

from shapely.geometry import Polygon, mapping, shape
from shapely.ops import unary_union

from territory_texture import roughen
from territory_partition import make_partition

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "historical", "_incoming", "cliopatria.geojson")
OUT = os.path.join(ROOT, "frontend", "data", "historical", "kingdoms_timeline.geojson")

COLORS = {"han": "#c9b183", "wei": "#6b8cae", "shu": "#b25b4a", "wu": "#5d7e5a", "jin": "#8a7aa0"}

# (起始年, 结束年, [(几何来源, 显示名, 颜色键, 叠放次序)])
# 几何来源可用：Han Dynasty / Cao Wei / Shu Han / Eastern Wu / Western Jin
# 特殊值 han_minus_shu：用"汉"减去益州，表示曹操控制区
PERIODS = [
    (184, 206, [("Han Dynasty", "汉", "han", 1)]),
    (207, 213, [("Han Dynasty", "汉（曹操）", "han", 1),
                ("Eastern Wu", "吴（孙权）", "wu", 2)]),
    (214, 219, [("Han Dynasty", "汉（曹操）", "han", 1),
                ("Eastern Wu", "吴（孙权）", "wu", 2),
                ("Shu Han", "蜀（刘备）", "shu", 3)]),
    (220, 223, [("han_minus_shu", "魏（曹丕）", "wei", 1),
                ("Eastern Wu", "吴（孙权）", "wu", 2),
                ("Shu Han", "蜀（刘备）", "shu", 3)]),
    (224, 237, [("Cao Wei", "魏", "wei", 1),
                ("Eastern Wu", "吴", "wu", 2),
                ("Shu Han", "蜀", "shu", 3)]),
    (238, 262, [("Cao Wei", "魏", "wei", 1),
                ("Eastern Wu", "吴", "wu", 2),
                ("Shu Han", "蜀", "shu", 3)]),
    (263, 264, [("Cao Wei", "魏", "wei", 1),
                ("Eastern Wu", "吴", "wu", 2)]),
    (265, 279, [("Western Jin", "晋", "jin", 1),
                ("Eastern Wu", "吴", "wu", 2)]),
    (280, 290, [("Western Jin", "晋", "jin", 1)]),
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


def smooth(geom, iters=2, grow=0.004, despeckle=0.18):
    # 先做一次开闭运算，抹掉源数据 0.1° 网格留下的锯齿台阶
    geom = geom.simplify(0.12, preserve_topology=True)  # 先抹掉 0.1° 网格台阶
    if despeckle:
        geom = geom.buffer(despeckle, join_style=1).buffer(-despeckle, join_style=1)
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


def main():
    data = json.load(open(SRC, encoding="utf-8"))
    rows = {}
    for feat in data["features"]:
        p = feat["properties"]
        rows.setdefault((p["Name"], p["FromYear"], p["ToYear"]), shape(feat["geometry"]))

    def pick(name, year):
        best = None
        for (nm, fy, ty), geom in rows.items():
            if nm == name and fy <= year <= ty:
                if best is None or (ty - fy) < (best[1] - best[0]):
                    best = (fy, ty, geom)
        return best[2] if best else None

    shu_ref = pick("Shu Han", 250)

    def geometry_for(source, year):
        if source == "han_minus_shu":
            han = pick("Han Dynasty", year)
            return han.difference(shu_ref.buffer(0.02)) if han is not None and shu_ref is not None else han
        geom = pick(source, year)
        if geom is None and source == "Shu Han" and year >= 214:
            # Cliopatria 的蜀汉记录从 224 年才有，214–223 用 250 年的益州范围代替
            geom = shu_ref
        return geom

    features = []
    for frm, to, items in PERIODS:
        entries = []
        for source, label, key, order in items:
            geom = geometry_for(source, frm)
            if geom is None:
                print("缺数据:", source, frm)
                continue
            geom = smooth(geom, iters=4)
            geom = roughen(geom, amp=0.09, step=0.055).simplify(0.02, preserve_topology=True)
            geom = geom.buffer(0.02, join_style=1).buffer(-0.02, join_style=1)  # 磨掉尖刺
            if geom is None or geom.is_empty:
                continue
            entries.append((order, geom, {"name": label, "label": label, "key": key, "color": COLORS[key],
                                          "from": frm, "to": to, "order": order}))
        # 同一时间段内整理成无缝、不重叠的拼图
        for order, geom, props in make_partition(entries):
            if geom.is_empty:
                continue
            geom = geom.simplify(0.02, preserve_topology=True)
            features.append({"type": "Feature", "properties": props, "geometry": mapping(geom)})

    features.sort(key=lambda f: (f["properties"]["from"], f["properties"]["order"]))
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": features}, fh, ensure_ascii=False, separators=(",", ":"))
    print("输出", OUT, round(os.path.getsize(OUT) / 1024, 1), "KB", "要素", len(features))
    for f in features:
        print(" ", f["properties"]["from"], "-", f["properties"]["to"], f["properties"]["label"])


if __name__ == "__main__":
    main()
