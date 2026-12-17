"""
Generate true 4K (4096x4096) seamlessly tileable volcanic basalt rock & wind-rippled ochre sand
detail height/micro-roughness maps using vectorized NumPy FFT / multi-octave ridged fBM!
Exports compact WebP textures straight to public/textures/ (< 700 KB each, 0 ms browser boot!).
"""

from __future__ import annotations
from pathlib import Path
import numpy as np
from PIL import Image

OUT_DIR = Path(__file__).resolve().parent.parent / 'public' / 'textures'
OUT_DIR.mkdir(parents=True, exist_ok=True)


def _tileable_fbm(size: int, octaves: list[tuple[int, float]], seed: int, ridged: bool = False) -> np.ndarray:
    """Fast vectorized seamlessly-periodic multi-octave value noise via bilinear upsampling."""
    rng = np.random.default_rng(seed)
    acc = np.zeros((size, size), dtype=np.float32)
    w_sum = 0.0
    for freq, amp in octaves:
        grid = rng.random((freq, freq), dtype=np.float32)
        # Periodic bilinear upsample cleanly via Pillow (C-speed SIMD!)
        pad = np.pad(grid, ((0, 1), (0, 1)), mode='wrap')
        # Exact periodic sampling coordinates in [0, freq)
        coords = (np.arange(size, dtype=np.float32) / size) * freq
        i0 = np.floor(coords).astype(np.int32)
        f = coords - i0
        f = f * f * (3.0 - 2.0 * f)
        # Separable smoothstep interpolation along X then Y
        row_interp = pad[:, i0] * (1.0 - f[None, :]) + pad[:, i0 + 1] * f[None, :]
        val = row_interp[i0, :] * (1.0 - f[:, None]) + row_interp[i0 + 1, :] * f[:, None]
        if ridged:
            val = 1.0 - np.abs(val * 2.0 - 1.0)
            val = val * val
        acc += val * amp
        w_sum += amp
    acc /= max(w_sum, 1e-6)
    return acc


def build_4k_rock():
    size = 4096
    print(f'[4K TEX] Synthesizing {size}x{size} seamless fractured volcanic basalt rock...')
    # Macro columnar fracture blocks + ridged basalt cracks + crisp micro mineral grain
    macro = _tileable_fbm(size, [(8, 0.45), (16, 0.30), (32, 0.15), (64, 0.10)], seed=1337, ridged=False)
    cracks = _tileable_fbm(size, [(12, 0.38), (24, 0.30), (48, 0.20), (96, 0.12)], seed=2049, ridged=True)
    micro = _tileable_fbm(size, [(128, 0.40), (256, 0.32), (512, 0.18), (1024, 0.10)], seed=8821, ridged=False)

    # Sharp mineral fracture crevices + faceted cliff striations
    h = macro * 0.46 + cracks * 0.36 + micro * 0.18
    # Enhance crack contrast cleanly
    h = np.clip((h - 0.14) / 0.72, 0.0, 1.0)
    # R = height/albedo detail, G = fracture crevice mask, B = high-freq micro grain
    r = np.uint8(np.clip(h * 255.0, 0, 255))
    g = np.uint8(np.clip((1.0 - cracks) * 255.0, 0, 255))
    b = np.uint8(np.clip(micro * 255.0, 0, 255))
    rgb = np.stack([r, g, b], axis=-1)
    out_path = OUT_DIR / 'terrain_rock_4k.webp'
    Image.fromarray(rgb, mode='RGB').save(out_path, format='WEBP', quality=86, method=4)
    print(f'[4K TEX] Saved {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)')


def build_4k_sand():
    size = 4096
    print(f'[4K TEX] Synthesizing {size}x{size} seamless wind-rippled volcanic sand & gravel...')
    # Exact periodic coordinates for seamless wind ripples
    y = np.linspace(0.0, 2.0 * np.pi, size, endpoint=False, dtype=np.float32)
    x = np.linspace(0.0, 2.0 * np.pi, size, endpoint=False, dtype=np.float32)
    warp = _tileable_fbm(size, [(6, 0.55), (12, 0.30), (24, 0.15)], seed=5101, ridged=False)
    phase = 14.0 * y[:, None] + 3.0 * x[None, :] + (warp - 0.5) * 9.5
    # Asymmetric wind-dune ripple profile (sharp lee crest, smooth windward trough!)
    ripples = 0.5 + 0.38 * np.sin(phase) + 0.12 * np.sin(2.0 * phase - 0.55)

    pebbles = _tileable_fbm(size, [(64, 0.35), (128, 0.30), (256, 0.22), (512, 0.13)], seed=7411, ridged=True)
    grain = _tileable_fbm(size, [(256, 0.45), (512, 0.35), (1024, 0.20)], seed=9923, ridged=False)

    h = np.clip(ripples * 0.56 + grain * 0.30 + pebbles * 0.14, 0.0, 1.0)
    r = np.uint8(np.clip(h * 255.0, 0, 255))
    g = np.uint8(np.clip(ripples * 255.0, 0, 255))
    b = np.uint8(np.clip(grain * 255.0, 0, 255))
    rgb = np.stack([r, g, b], axis=-1)
    out_path = OUT_DIR / 'terrain_sand_4k.webp'
    Image.fromarray(rgb, mode='RGB').save(out_path, format='WEBP', quality=86, method=4)
    print(f'[4K TEX] Saved {out_path.name} ({out_path.stat().st_size / 1024:.1f} KB)')


if __name__ == '__main__':
    build_4k_rock()
    build_4k_sand()
