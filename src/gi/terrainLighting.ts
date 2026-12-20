import { SRGBColorSpace, Texture } from 'three';

const maps = new Map([
  ['cobalt-twilight', new URL('./cobalt-twilight.webp', import.meta.url)],
  ['overcast-steppe', new URL('./overcast-steppe.webp', import.meta.url)],
]);

// Keep the two optional files compressed until selected. Only one additional
// texture should ever be resident on the GPU alongside the default GI/AO map.
export function terrainLighting(apply: (map: Texture | null) => void) {
  const cache = new Map<string, Promise<Blob>>();
  let generation = 0;
  let active: Texture | null = null;

  function download(id: string, url: URL, priority: RequestPriority) {
    const pending = cache.get(id);
    if (pending) return pending;
    const request = fetch(url, { priority, signal: AbortSignal.timeout(30000) })
      .then(response => {
        if (!response.ok) throw new Error(id + ' returned ' + response.status);
        return response.blob();
      }).catch(error => {
        cache.delete(id);
        throw error;
      });
    cache.set(id, request);
    return request;
  }

  return {
    async warm() {
      if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
      for (const [id, url] of maps) {
        try { await download(id, url, 'low'); }
        catch { /* Selection will retry. Optional maps never block play. */ }
      }
    },
    async select(id: string) {
      const token = ++generation;
      apply(null);
      active?.dispose();
      active = null;
      const url = maps.get(id);
      if (!url) return;
      let src: string | undefined;
      try {
        const blob = await download(id, url, 'high');
        if (token !== generation) return;
        const image = new Image();
        image.src = src = URL.createObjectURL(blob);
        await image.decode();
        if (token !== generation) return;
        active = new Texture(image);
        active.colorSpace = SRGBColorSpace;
        active.anisotropy = 8;
        active.needsUpdate = true;
        apply(active);
      } catch (error) {
        if (token === generation) {
          cache.delete(id);
          console.warn('Using default terrain lighting for', id, error);
        }
      } finally {
        if (src) URL.revokeObjectURL(src);
      }
    },
  };
}
