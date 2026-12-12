"""把地形晕渲切成真正的瓦片金字塔（z4–z6），供 Leaflet L.tileLayer 使用。

输入：data/historical/_incoming/terrain_tiles（AWS Terrain Tiles z6，公有领域，已缓存）
输出：frontend/data/tiles/{z}/{x}/{y}.webp

做法：先把 228 张 z6 瓦片拼成一块大图，在整块图上算坡度和晕渲
（避免逐块计算在瓦片边缘出现接缝），再按 z5、z4 逐级降采样切回瓦片。
"""
from __future__ import annotations

import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "historical", "_incoming", "terrain_tiles")
OUT = os.path.join(ROOT, "frontend", "data", "tiles")

Z = 6
X0, X1 = 41, 59      # 覆盖 50.6°E — 157.5°E
Y0, Y1 = 19, 30      # 覆盖 58.4°N — 7.9°N
MIN_Z = 4
QUALITY = 76
# 瓦片水印：文字会被烧进像素，改这里就能换字样；设成空字符串则不加水印
WATERMARK_TEXT = os.environ.get("TILE_WATERMARK", "")  # 默认不烧水印；需要时设 TILE_WATERMARK=文字
WATERMARK_FONT = r"C:\Windows\Fonts\simkai.ttf"
WATERMARK_ALPHA = 40          # 0-255，越大越显眼
WATERMARK_PATTERN = 640       # 图案周期（像素），决定水印疏密

CONTRAST = 2.0
LOW = np.array([243, 232, 210], np.float32)
HIGH = np.array([201, 189, 168], np.float32)
SEA = np.array([205, 214, 208], np.float32)
SEA_LEVEL = 2.0


def tile_lon(x: int) -> float:
    return x / 2 ** Z * 360.0 - 180.0


def tile_lat(y: int) -> float:
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** Z))))


def build_mosaic() -> np.ndarray:
    width = (X1 - X0 + 1) * 256
    height = (Y1 - Y0 + 1) * 256
    mosaic = Image.new("RGB", (width, height))
    for j, y in enumerate(range(Y0, Y1 + 1)):
        for i, x in enumerate(range(X0, X1 + 1)):
            path = os.path.join(CACHE, f"{Z}_{x}_{y}.png")
            if not os.path.exists(path):
                raise FileNotFoundError(f"缺少地形瓦片：{path}")
            mosaic.paste(Image.open(path).convert("RGB"), (i * 256, j * 256))
    return np.asarray(mosaic).astype(np.float32)


def style(a: np.ndarray) -> np.ndarray:
    h, w = a.shape[:2]
    dem = a[:, :, 0] * 256.0 + a[:, :, 1] + a[:, :, 2] / 256.0 - 32768.0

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
    return rgb


def _watermark_pattern() -> Image.Image:
    """造一块可平铺的水印图案：斜向排列的文字。周期固定，保证跨瓦片连续。"""
    size = WATERMARK_PATTERN
    tile = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tile)
    font = ImageFont.truetype(WATERMARK_FONT, 20)
    step = 200
    for i in range(-1, size // step + 2):
        draw.text((size / 2, i * step + size / 2), WATERMARK_TEXT, font=font,
                  fill=(120, 60, 40, WATERMARK_ALPHA), anchor="mm")
    return tile.rotate(-24, resample=Image.BICUBIC, expand=False)


def apply_watermark(tile: Image.Image, tx: int, ty: int, pattern: Image.Image) -> Image.Image:
    """按瓦片的世界坐标取图案，保证相邻瓦片上的水印能连起来。"""
    period = pattern.size[0]
    big = Image.new("RGBA", (period * 2, period * 2), (0, 0, 0, 0))
    for ox in (0, period):
        for oy in (0, period):
            big.paste(pattern, (ox, oy))
    offset_x = (-(tx * 256)) % period
    offset_y = (-(ty * 256)) % period
    patch = big.crop((offset_x, offset_y, offset_x + 256, offset_y + 256))
    base = tile.convert("RGBA")
    return Image.alpha_composite(base, patch).convert("RGB")


def write_levels(rgb: np.ndarray) -> list[str]:
    base = Image.fromarray(rgb)
    # 大图宽度不一定正好是整块瓦片（z5 是 9.5 块、z4 是 4.75 块），
    # 边缘那块空白如果留黑就会在地图上显示成黑块，所以用边缘平均色补齐。
    right_edge = rgb[:, -8:, :].reshape(-1, 3).mean(axis=0)
    bottom_edge = rgb[-8:, :, :].reshape(-1, 3).mean(axis=0)
    edge_color = tuple(int(v) for v in (right_edge + bottom_edge) / 2)
    watermark_pattern = _watermark_pattern() if WATERMARK_TEXT else None
    files = []
    for z in range(Z, MIN_Z - 1, -1):
        step = 2 ** (Z - z)
        w = base.width // step
        h = base.height // step
        level = base if step == 1 else base.resize((w, h), Image.LANCZOS)
        x_start, x_end = X0 // step, (X1 + 1) // step
        y_start, y_end = Y0 // step, (Y1 + 1) // step
        folder = os.path.join(OUT, str(z))
        os.makedirs(folder, exist_ok=True)
        padded = 0
        for ty in range(y_start, y_end):
            for tx in range(x_start, x_end):
                left = (tx - x_start) * 256
                top = (ty - y_start) * 256
                tile = Image.new("RGB", (256, 256), edge_color)
                crop = level.crop((left, top, min(left + 256, level.width), min(top + 256, level.height)))
                tile.paste(crop, (0, 0))
                if crop.size != (256, 256):
                    padded += 1
                sub = os.path.join(folder, str(tx))
                os.makedirs(sub, exist_ok=True)
                path = os.path.join(sub, f"{ty}.webp")
                if WATERMARK_TEXT:
                    tile = apply_watermark(tile, tx, ty, watermark_pattern)
                tile.save(path, "WEBP", quality=QUALITY, method=4)
                files.append(path)
        print(f"z{z}: {x_end - x_start} x {y_end - y_start} = {(x_end - x_start) * (y_end - y_start)} 张（补齐 {padded} 张）")
    return files


def main() -> None:
    if not os.path.isdir(CACHE):
        raise SystemExit(f"找不到地形瓦片缓存：{CACHE}")
    os.makedirs(OUT, exist_ok=True)
    rgb = style(build_mosaic())
    files = write_levels(rgb)
    total = sum(os.path.getsize(f) for f in files)
    bounds = {
        "north": round(tile_lat(Y0), 4),
        "south": round(tile_lat(Y1 + 1), 4),
        "west": round(tile_lon(X0), 4),
        "east": round(tile_lon(X1 + 1), 4),
    }
    manifest = {
        "minZoom": MIN_Z,
        "maxNativeZoom": Z,
        "bounds": [[bounds["south"], bounds["west"]], [bounds["north"], bounds["east"]]],
        "tileSize": 256,
        "format": "webp",
        "count": len(files),
        "bytes": total,
    }
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
    print(f"共 {len(files)} 张瓦片，{total / 1048576:.2f} MB")
    print("bounds:", bounds)


if __name__ == "__main__":
    main()
