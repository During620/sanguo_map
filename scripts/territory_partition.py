"""把同一个时间段的几块疆域整理成真正的"拼图"：无重叠、无缝隙。

做法：
1. 按叠放次序，后面的政权从前面那块里挖掉（消除重叠）；
2. 对并集做一次闭运算，把相邻两块之间窄缝补上，缺口按"最近的政权"归属；
3. 再挖一次重叠，保证最后是干净的分区。
"""
from shapely.ops import unary_union


def _polys(geom):
    return list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]


def carve(entries):
    """entries: [(order, geom, props)]，返回同样结构、互不重叠的列表。"""
    entries = sorted(entries, key=lambda e: e[0])
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            if entries[i][1].intersects(entries[j][1]):
                entries[i] = (entries[i][0], entries[i][1].difference(entries[j][1]), entries[i][2])
    return entries


def fill_gaps(entries, radius=0.18):
    if len(entries) < 2:
        return entries
    union = unary_union([e[1] for e in entries])
    filled = union.buffer(radius, join_style=1).buffer(-radius, join_style=1)
    missing = filled.difference(union)
    if missing.is_empty:
        return entries
    for piece in _polys(missing):
        if piece.is_empty or piece.area <= 0:
            continue
        idx = min(range(len(entries)), key=lambda k: entries[k][1].distance(piece.centroid))
        entries[idx] = (entries[idx][0], entries[idx][1].union(piece), entries[idx][2])
    return entries


def make_partition(entries):
    entries = carve(entries)
    entries = fill_gaps(entries)
    entries = carve(entries)
    return entries
