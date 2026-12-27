import { SkyBlend } from './skyBlend.ts';
import { SUN_PRESETS } from './bounceGI.ts';
import { SRGBColorSpace, Texture } from 'three';

const maps = new Map([
  ['cobalt-twilight', new URL('./cobalt-twilight.webp', import.meta.url)],
  ['overcast-steppe', new URL('./overcast-steppe.webp', import.meta.url)],
]);

/** Chooses the file for a map by name: the full one, or the copy this device brought along. */
export type PickMap = (name: string, full: URL) => URL | string;

// Only retain decoded maps while contributing to the visible blend.
export function terrainLighting(apply: (cobalt: Texture | null, steppe: Texture | null, weights: readonly number[]) => void,
  pick: PickMap = (_, full) => full) {
  const cache = new Map<string, Promise<Blob>>();
  let generation = 0;
  const blend = new SkyBlend();
  const textures = new Map<number, Texture>();
  const abort = new AbortController();
  let waiting = false;
  let disposed = false;

  function download(id: string, url: URL, priority: RequestPriority) {
    const pending = cache.get(id);
    if (pending) return pending;
    // Link teardown to the request manually: AbortSignal.any is missing on older iOS Safari.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    abort.signal.addEventListener('abort', () => controller.abort(), { once: true });
    const request = fetch(pick(id + '.webp', url), { priority, signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error(id + ' returned ' + response.status);
        return response.blob();
      }).catch(error => {
        cache.delete(id);
        throw error;
      }).finally(() => clearTimeout(timeout));
    cache.set(id, request);
    return request;
  }

  return {
    async warm() {
      if (disposed) return;
      if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
      for (const [id, url] of maps) {
        if (disposed) return;
        try { await download(id, url, 'low'); }
        catch { /* Selection will retry. Optional maps never block play. */ }
      }
    },
    update(dt: number) {
      if (disposed || waiting || !blend.advance(dt)) return;
      const w = blend.weights;
      for (const [index, map] of textures) {
        if (w[index] === 0) {
          textures.delete(index);
          map.dispose();
        }
      }
      apply(textures.get(1) ?? null, textures.get(2) ?? null, w);
    },
    async select(id: string) {
      if (disposed) return;
      const token = ++generation;
      const index = SUN_PRESETS.findIndex(p => p.id === id);
      const url = maps.get(id);
      waiting = false;
      if (!url || textures.has(index)) {
        blend.start(url ? index : 0);
        return;
      }
      waiting = true;
      let src: string | undefined;
      try {
        const blob = await download(id, url, 'high');
        if (disposed || token !== generation) return;
        const image = new Image();
        image.src = src = URL.createObjectURL(blob);
        await image.decode();
        if (disposed || token !== generation) return;
        const active = new Texture(image);
        active.colorSpace = SRGBColorSpace;
        active.anisotropy = 8;
        active.needsUpdate = true;
        textures.set(index, active);
        blend.start(index);
      } catch (error) {
        if (!disposed && token === generation) {
          cache.delete(id);
          blend.start(0);
          console.warn('Using default terrain lighting for', id, error);
        }
      } finally {
        if (!disposed && token === generation) waiting = false;
        if (src) URL.revokeObjectURL(src);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation++;
      waiting = false;
      abort.abort();
      for (const map of textures.values()) {
        map.dispose();
      }
      textures.clear();
      cache.clear();
    },
  };
}
