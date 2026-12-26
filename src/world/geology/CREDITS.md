# Caldera Run terrain textures

Poly Haven supplies the following materials under [CC0](https://polyhaven.com/license), separately from the game's MIT code.

| Surface | Credit | Tile width | [geology.bin](geology.bin) array layer |
| --- | --- | --- | --- |
| [Rock Face 03](https://polyhaven.com/a/rock_face_03) | Dario Barresi, photography. Rico Cilliers, processing. | 2.7 m | 0 |
| [Rocks Ground 05](https://polyhaven.com/a/rocks_ground_05) | Rob Tuytel | 3 m | 1 |

The stone is projected over the canyon walls, arch, exposed ground and drillable outcrops. Gravel uses its native scale and a second, rotated layer at 4.3 m for coarser scree. Both textures cover a few metres at 1024 × 1024. The original 4K rock and sand fields supply broad variation over 14–26 m.

Each RGBA texture stores the OpenGL tangent normal's X and Y, contrast-adjusted luminance from the linearized diffuse map, and linear roughness from the green channel of the ARM map. The shader reconstructs the normal's Z and tints the surface according to local weathering. The texture contains no ambient occlusion or baked light. The existing Cycles atlas and probes continue to supply indirect lighting.

## Rebuild

From the game root, point `SCAN` at [fetch_scan.py](https://github.com/marginsystems/threejs-game-rendering/blob/6b16ab34074e8734af07e922902036e57d7391d7/skills/threejs-photogrammetry/scripts/fetch_scan.py). Use a fresh staging directory outside the build.

```sh
uv run "$SCAN" rock_face_03 ../scans/rock_face_03 --size 4k
uv run "$SCAN" rocks_ground_05 ../scans/rocks_ground_05 --size 4k
node blender/pack_geology.mjs ../scans
```

[scan.json](scan.json) records the provider URLs, authors, sizes, source and output digests. The packer checks each input, box-filters 4 × 4 texel footprints, flips the rows for OpenGL and verifies a lossless gzip round trip. The two array layers wrap and mip independently.
