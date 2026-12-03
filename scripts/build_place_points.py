"""给每个历史地名挑一个「年代对得上」的点位。

问题：原来地名的坐标用的是现代行政区几何中心（地级市/县的多边形重心），
      和真正的城池位置差几十公里——洛阳偏了 52 km，长安干脆没有坐标。

做法：places.json 里每个地名都带了 CHGIS 历史地名候选，每个候选有起止年代和点位。
      汉末三国取 184–280 年，按「年代覆盖 → 重叠长度 → 层级更细（县 > 郡 > 州）」排序，
      选出最贴近当时的那个点位，写成 place_points.json，构建时覆盖原坐标。

输出：data/extracted/place_points.json
"""
from __future__ import annotations

import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PLACES = os.path.join(ROOT, "data", "extracted", "places.json")
EXCLUSIONS = os.path.join(ROOT, "data", "extracted", "place_exclusions.json")
OUT = os.path.join(ROOT, "data", "extracted", "place_points.json")

ERA_START, ERA_END = 184, 280
LEVEL_RANK = {"county": 0, "prefecture": 1, "province": 2}


def span(candidate):
    start = candidate.get("valid_from")
    end = candidate.get("valid_to")
    return (start if isinstance(start, (int, float)) else -9999,
            end if isinstance(end, (int, float)) else 9999)


def score(candidate, name):
    start, end = span(candidate)
    overlap = max(0, min(end, ERA_END) - max(start, ERA_START))
    covers = 1 if (start <= ERA_START and end >= ERA_END) else 0
    # 距离三国最近（年代空档）
    if end < ERA_START:
        gap = ERA_START - end
    elif start > ERA_END:
        gap = start - ERA_END
    else:
        gap = 0
    exact_name = 0 if candidate.get("name") == name else 1
    level = LEVEL_RANK.get(candidate.get("level") or "", 3)
    return (-covers, -overlap, gap, exact_name, level)


def main():
    places = json.load(open(PLACES, encoding="utf-8"))
    excluded = {row["name"] for row in json.load(open(EXCLUSIONS, encoding="utf-8"))["removed"]}
    result = {}
    stats = {"covers": 0, "partial": 0, "nearest": 0, "none": 0}
    for place in places:
        name = place["historical_toponym"]
        if name in excluded:
            continue
        candidates = [c for c in place.get("gazetteer_candidates", [])
                      if c.get("longitude") is not None and c.get("latitude") is not None]
        if not candidates:
            stats["none"] += 1
            continue
        best = min(candidates, key=lambda c: score(c, name))
        start, end = span(best)
        if start <= ERA_START and end >= ERA_END:
            stats["covers"] += 1
            basis = "年代覆盖 184–280"
        elif end >= ERA_START and start <= ERA_END:
            stats["partial"] += 1
            basis = f"年代与三国部分重叠（{int(start)}–{int(end)}）"
        else:
            stats["nearest"] += 1
            basis = f"无同时代候选，取最近年代（{int(start)}–{int(end)}）"
        result[name] = {
            "lon": round(float(best["longitude"]), 5),
            "lat": round(float(best["latitude"]), 5),
            "level": best.get("level"),
            "valid_from": best.get("valid_from"),
            "valid_to": best.get("valid_to"),
            "gazetteer_id": best.get("gazetteer_id"),
            "gazetteer_name": best.get("name"),
            "basis": basis,
        }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    payload = {
        "era": [ERA_START, ERA_END],
        "source": "His-Geo / CHGIS 历史地名库（项目内缓存，仅取点位与年代字段）",
        "count": len(result),
        "stats": stats,
        "points": result,
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=1)
    print(f"共 {len(result)} 个地名有历史点位；年代覆盖 {stats['covers']}，部分重叠 {stats['partial']}，跨代近似 {stats['nearest']}")
    print("输出：", OUT)


if __name__ == "__main__":
    main()
