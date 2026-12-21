"""Cleanly removes ONLY the outer white background of a channel logo.

Uses border flood-fill + anti-aliased edge decontamination so internal white
artwork (such as the sacred white bhasma/tripundra on Treenetra Facts) stays
100% intact.
"""
import os
import sys
from collections import deque
import numpy as np
from PIL import Image


def remove_outer_white_bg(src_path: str, dst_path: str, tolerance: int = 58) -> dict:
    img = Image.open(src_path).convert("RGBA")
    arr = np.array(img, dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]

    dist_white = np.sqrt(((255.0 - rgb) ** 2).sum(axis=2))
    is_bg = (dist_white < tolerance) | (
        (rgb[:, :, 0] > 236) & (rgb[:, :, 1] > 236) & (rgb[:, :, 2] > 236)
    )

    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if is_bg[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))

    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx]:
                if is_bg[ny, nx]:
                    visited[ny, nx] = True
                    q.append((ny, nx))

    out_alpha = alpha.copy()
    out_alpha[visited] = 0.0

    # Smooth 2px outer fringe decontamination only touching visited border
    fringe = visited.copy()
    for _ in range(2):
        pad = np.pad(fringe, 1, mode="constant", constant_values=False)
        fringe = fringe | pad[:-2, 1:-1] | pad[2:, 1:-1] | pad[1:-1, :-2] | pad[1:-1, 2:]
    edge = fringe & (~visited)

    lum = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]
    sat = rgb.max(axis=2) - rgb.min(axis=2)
    ey, ex = np.where(edge & (lum > 165) & (sat < 40))
    for y, x in zip(ey, ex):
        t = float(np.clip((255.0 - lum[y, x]) / 90.0, 0.0, 1.0))
        out_alpha[y, x] = min(out_alpha[y, x], 255.0 * (t ** 1.6))

    arr[:, :, 3] = np.clip(out_alpha, 0, 255)
    out = Image.fromarray(arr.astype(np.uint8), "RGBA")
    bbox = out.getbbox()
    if bbox:
        p = 10
        out = out.crop((max(0, bbox[0] - p), max(0, bbox[1] - p), min(w, bbox[2] + p), min(h, bbox[3] + p)))

    os.makedirs(os.path.dirname(dst_path), exist_ok=True)
    out.save(dst_path, "PNG")
    a_np = np.array(out)[:, :, 3]
    return {
        "path": dst_path,
        "width": out.size[0],
        "height": out.size[1],
        "transparent_pct": round(float((a_np < 10).mean() * 100.0), 1),
    }


def make_pwa_icons(logo_path: str, icons_dir: str):
    os.makedirs(icons_dir, exist_ok=True)
    logo = Image.open(logo_path).convert("RGBA")
    for sz in (192, 512):
        bg = Image.new("RGBA", (sz, sz), (14, 10, 8, 255))
        pad = int(sz * 0.08)
        fit = logo.copy()
        fit.thumbnail((sz - pad * 2, sz - pad * 2), Image.Resampling.LANCZOS)
        ox = (sz - fit.width) // 2
        oy = (sz - fit.height) // 2
        bg.alpha_composite(fit, (ox, oy))
        bg.convert("RGB").save(os.path.join(icons_dir, f"icon-{sz}.png"), "PNG")


if __name__ == "__main__":
    if len(sys.argv) >= 3:
        res = remove_outer_white_bg(sys.argv[1], sys.argv[2])
        print(f"OK {res}")
    else:
        print("Usage: python remove_bg.py <input> <output>")
