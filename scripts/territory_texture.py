"""给疆域边界加不规则起伏：让边缘像手绘/实测边界那样有细碎曲折，而不是平滑曲线。"""
import math

from shapely.geometry import Polygon
from shapely.ops import unary_union


def _noise(x, y):
    """确定性的多尺度噪声：同一坐标永远得到同一个偏移，相邻政权共用的边界才不会各走各的。

    频率取得比"毛刺"低一档——历史地图上的界线是大段弯曲、偶尔急折，不是锯齿。
    """
    return (math.sin(x * 5.7 + y * 4.3) * 0.46
            + math.sin(x * 13.9 - y * 10.7 + 2.1) * 0.34
            + math.sin(x * 31.0 + y * 24.0 + 5.3) * 0.20)


def _densify_ring(coords, step=0.04):
    pts = [(float(x), float(y)) for x, y in coords]
    if pts[0] != pts[-1]:
        pts.append(pts[0])
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        dist = math.hypot(dx, dy)
        n = max(1, int(dist / step))
        for i in range(1, n + 1):
            t = i / n
            out.append((a[0] + dx * t, a[1] + dy * t))
    return out


def _displace(ring, amp):
    out = []
    n = len(ring)
    for i in range(n - 1):
        a, b = ring[i], ring[i + 1]
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy) or 1.0
        nx, ny = -dy / length, dx / length
        off = amp * _noise(a[0], a[1])
        out.append((a[0] + nx * off, a[1] + ny * off))
    out.append(out[0])
    return out


def roughen(geom, amp=0.05, step=0.04, grow=0.006):
    """边界加噪声起伏，并轻微外扩，避免相邻面之间出现细缝。"""
    polys = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
    out = []
    for poly in polys:
        if poly.is_empty or poly.area <= 0:
            continue
        try:
            ext = _displace(_densify_ring(poly.exterior.coords, step), amp)
            holes = [_displace(_densify_ring(h.coords, step), amp) for h in poly.interiors]
            p = Polygon(ext, holes)
        except Exception:
            continue
        if not p.is_valid:
            p = p.buffer(0)
        if grow:
            p = p.buffer(grow, join_style=1)
        if p.is_valid and not p.is_empty:
            out.append(p)
    return unary_union(out) if out else None
