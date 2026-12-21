"""Centralized Official Logo & Multi-Platform Icon/Splash Generator.

Preserves the exact supplied ANURAG VISUALS & GRAPHICS logo without stretching,
cropping, or redesigning. Removes ONLY the outer white margin via border flood-fill
so all internal white typography/artwork remains 100% intact.
"""
import os
from collections import deque
import numpy as np
from PIL import Image

SRC_LOGO = r"C:/Users/GCS/.gemini/antigravity/brain/f1c3c03f-8f7c-44f9-aa61-be8e4750790b/.user_uploaded/media_1797839045546_ace577bd.png"
PROJ = r"I:\ANURAG_VISUALS_AI_STUDIO\Project"


def clean_outer_white_margin(src_path: str) -> Image.Image:
    img = Image.open(src_path).convert("RGBA")
    arr = np.array(img, dtype=np.float32)
    h, w, _ = arr.shape
    rgb = arr[:, :, :3]
    alpha = arr[:, :, 3]

    is_bg = (rgb[:, :, 0] > 236) & (rgb[:, :, 1] > 236) & (rgb[:, :, 2] > 236)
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

    alpha[visited] = 0.0
    arr[:, :, 3] = alpha
    out = Image.fromarray(arr.astype(np.uint8), "RGBA")
    bbox = out.getbbox()
    if bbox:
        p = 8
        out = out.crop((max(0, bbox[0] - p), max(0, bbox[1] - p), min(w, bbox[2] + p), min(h, bbox[3] + p)))
    return out


def fit_on_square(logo: Image.Image, size: int, bg_rgba=(13, 9, 8, 255), pad_ratio=0.06) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), bg_rgba)
    inner = int(size * (1.0 - 2 * pad_ratio))
    cp = logo.copy()
    cp.thumbnail((inner, inner), Image.Resampling.LANCZOS)
    ox = (size - cp.width) // 2
    oy = (size - cp.height) // 2
    canvas.alpha_composite(cp, (ox, oy))
    return canvas


def main():
    logo = clean_outer_white_margin(SRC_LOGO)
    pub_assets = os.path.join(PROJ, "public", "assets")
    pub_icons = os.path.join(PROJ, "public", "icons")
    cap_assets = os.path.join(PROJ, "assets")
    os.makedirs(pub_assets, exist_ok=True)
    os.makedirs(pub_icons, exist_ok=True)
    os.makedirs(cap_assets, exist_ok=True)

    # 1. Master transparent logo (exact proportions, untouched design)
    brand_png = os.path.join(pub_assets, "brand_logo.png")
    logo.save(brand_png, "PNG")

    # 2. PWA & Web icons
    for sz in (192, 512):
        fit_on_square(logo, sz).convert("RGB").save(os.path.join(pub_icons, f"icon-{sz}.png"), "PNG")

    # 3. Windows .ico & favicon.ico (transparent background preserved!)
    ico_sq = fit_on_square(logo, 256, bg_rgba=(0, 0, 0, 0), pad_ratio=0.04)
    ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    ico_sq.save(os.path.join(pub_icons, "app_icon.ico"), format="ICO", sizes=ico_sizes)
    ico_sq.save(os.path.join(PROJ, "public", "favicon.ico"), format="ICO", sizes=[(16, 16), (32, 32), (48, 48)])

    # 4. Capacitor Android/iOS source icon (1024x1024) & splash (2732x2732)
    fit_on_square(logo, 1024, bg_rgba=(13, 9, 8, 255), pad_ratio=0.08).save(os.path.join(cap_assets, "icon.png"), "PNG")
    fit_on_square(logo, 2732, bg_rgba=(13, 9, 8, 255), pad_ratio=0.28).save(os.path.join(cap_assets, "splash.png"), "PNG")

    print(f"DONE! Master logo ({logo.size[0]}x{logo.size[1]}), PWA icons, Windows .ico, favicon.ico, & Capacitor 1024/2732 assets generated.")


if __name__ == "__main__":
    main()
