"""生成羊皮纸风格地形底图（Web Mercator，与 Leaflet 对齐）。

数据：AWS Terrain Tiles（SRTM/GMTED2010 合成，Terrarium 编码，公有领域）
      https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png

用法：
    python scripts/build_terrain_base.py

输出：
    frontend/data/historical/terrain_china.jpg   底图（约 1600px 宽）
    frontend/data/historical/terrain_bounds.json 经纬度范围，供 Leaflet imageOverlay 使用

改配色就改下面的 LOW / HIGH / SEA 三个颜色和 CONTRAST。
"""
import json
import math
import os
import time
import urllib.request
from io import BytesIO

import numpy as np
from PIL import Image

Z = 6
X0, X1 = 41, 59      # 覆盖 50.6°E – 157.5°E
Y0, Y1 = 19, 30      # 覆盖 58.4°N – 7.9°N
OUT_W = 1800

CONTRAST = 2.0
LOW = np.array([243, 232, 210], np.float32)   # 低地：米黄
HIGH = np.array([201, 189, 168], np.float32)  # 高原：灰褐
SEA = np.array([205, 214, 208], np.float32)   # 海：淡青灰
SEA_LEVEL = 2.0

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "historical", "_incoming", "terrain_tiles")
OUT_DIR = os.path.join(ROOT, "frontend", "data", "historical")

os.makedirs(CACHE, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)


def tile_lon(x):
    return x / 2 ** Z * 360.0 - 180.0


def tile_lat(y):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** Z))))


def fetch(x, y):
    path = os.path.join(CACHE, f"{Z}_{x}_{y}.png")
    if os.path.exists(path):
        return Image.open(path).convert("RGB")
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png"
    last = None
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=60) as resp:
                raw = resp.read()
            with open(path, "wb") as fh:
                fh.write(raw)
            return Image.open(BytesIO(raw)).convert("RGB")
        except Exception as exc:  # 网络偶发中断，重试
            last = exc
            time.sleep(1.0 + attempt)
    raise last


mosaic = Image.new("RGB", ((X1 - X0 + 1) * 256, (Y1 - Y0 + 1) * 256))
for j, y in enumerate(range(Y0, Y1 + 1)):
    for i, x in enumerate(range(X0, X1 + 1)):
        mosaic.paste(fetch(x, y), (i * 256, j * 256))

a = np.asarray(mosaic).astype(np.float32)
dem = a[:, :, 0] * 256.0 + a[:, :, 1] + a[:, :, 2] / 256.0 - 32768.0

w = OUT_W
h = int(dem.shape[0] / dem.shape[1] * w)
dem = np.asarray(Image.fromarray(dem, mode="F").resize((w, h), Image.BILINEAR))

k = 3
pad = np.pad(dem, k, mode="edge")
smooth = sum(pad[i:i + h, j:j + w] for i in range(2 * k + 1) for j in range(2 * k + 1)) / (2 * k + 1) ** 2
dy, dx = np.gradient(smooth)
mid_lat = (tile_lat(Y0) + tile_lat(Y1 + 1)) / 2
dx /= (tile_lon(X1 + 1) - tile_lon(X0)) * 111320 * math.cos(math.radians(mid_lat)) / w
dy /= (tile_lat(Y0) - tile_lat(Y1 + 1)) * 110540 / h

slope = np.pi / 2 - np.arctan(np.hypot(dx, dy))
aspect = np.arctan2(-dx, dy)
az, alt = math.radians(315), math.radians(40)
hs = np.clip(np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect), 0, 1)
hs = np.clip(0.5 + (hs - 0.5) * CONTRAST, 0, 1)

hh = dem - dem.min()
hh = (hh / max(hh.max(), 1.0)) ** 0.75
rgb = LOW * (1 - hh[..., None]) + HIGH * hh[..., None]
rgb[dem < SEA_LEVEL] = SEA
rgb = np.clip(rgb * (0.62 + 0.55 * hs[..., None]), 0, 255).astype(np.uint8)

out_img = os.path.join(OUT_DIR, "terrain_china.jpg")
Image.fromarray(rgb).save(out_img, quality=84, optimize=True, progressive=True)

bounds = {"north": tile_lat(Y0), "south": tile_lat(Y1 + 1), "west": tile_lon(X0), "east": tile_lon(X1 + 1)}
with open(os.path.join(OUT_DIR, "terrain_bounds.json"), "w", encoding="utf-8") as fh:
    json.dump(bounds, fh, ensure_ascii=False, indent=2)

print("image:", out_img, round(os.path.getsize(out_img) / 1024), "KB", rgb.shape)
print("bounds:", bounds)
