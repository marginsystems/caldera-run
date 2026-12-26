import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import { lateMaps, payloadMaps, shrink } from './phone.mjs';

// Shared data belongs in the first download too. Include these bytes on the
// progress bar instead of leaving a slow connection at 100% during assembly.
export const sharedMaps = {
  'geology.bin': 'src/world/geology/geology.bin',
  'kloofendal.webp': 'src/render/kloofendal.webp',
};
const maps = ['spillway_lightmap.png', 'terrain_rock_4k.webp', 'terrain_sand_4k.webp', 'terrain_cycles_gi.webp'];
// The gallery is away from spawn. It streams in after play starts.
const late = 'textures/spillway_lightmap.png';

export async function lossless(png) {
  const webp = await sharp(png).webp({ lossless: true, effort: 4 }).toBuffer();
  if (webp.length >= png.length) return png;
  const pixels = data => sharp(data).ensureAlpha().raw().toBuffer();
  return (await pixels(png)).equals(await pixels(webp)) ? webp : png;
}

// A phone gets half the resolution of any baked contact shading above 512 px.
async function halfAo(png) {
  return (await sharp(png).metadata()).width > 512 ? shrink(png, 2, { lossless: true }) : lossless(png);
}

// Only rewrite the self-contained GLB layout exported by our CAD pipeline.
// Leave the BIN offsets intact. The outer gzip stream collapses zero padding.
export async function optimizeModel(glb, convert = lossless) {
  const end = 20 + glb.readUInt32LE(12);
  const json = JSON.parse(glb.toString('utf8', 20, end));
  if (json.images?.length !== 1 || json.images[0].mimeType !== 'image/png') return glb;
  const image = json.images[0];
  const view = json.bufferViews[image.bufferView];
  if (!view || view.buffer !== 0) return glb;
  const bin = Buffer.from(glb.subarray(end + 8));
  const start = view.byteOffset ?? 0;
  const png = bin.subarray(start, start + view.byteLength);
  const webp = await convert(png);
  if (webp === png) return glb;

  png.fill(0);
  webp.copy(bin, start);
  view.byteLength = webp.length;
  image.mimeType = 'image/webp';
  for (const texture of json.textures) {
    if (texture.source !== 0) continue;
    texture.extensions ??= {};
    texture.extensions.EXT_texture_webp = { source: 0 };
    delete texture.source;
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    json[key] = [...new Set([...(json[key] ?? []), 'EXT_texture_webp'])];
  }
  const body = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(body.length / 4) * 4, 32);
  body.copy(padded);
  const result = Buffer.concat([glb.subarray(0, 20), padded, glb.subarray(end, end + 8), bin]);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded.length, 12);
  return result;
}

export function startup() {
  let production;
  return {
    name: 'caldera-startup',
    configResolved(config) { production = config.command === 'build'; },
    async transformIndexHtml(html) {
      const photo = await sharp('cover.jpg').resize(1000).webp({ quality: 66 }).toBuffer();
      const css = readFileSync('src/ui/boot.css', 'utf8');
      const image = 'data:image/webp;base64,' + photo.toString('base64');
      return html.replace('<!-- boot-style -->', `<style>${css}</style>`)
        .replace('<!-- boot-landscape -->', `<style>#boot-overlay{--landscape:url("${image}")}</style>`);
    },
    resolveId(id) { if (id === 'virtual:payload') return '\0virtual:payload'; },
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const page = bundle['index.html'];
        if (!page) return; // Worker build
        const entry = Object.values(bundle).find(item => item.type === 'chunk' && item.isEntry);
        if (!entry || entry.fileName.includes('/') || entry.code.length > 32000) {
          this.error('Expected a small startup module next to index.html');
        }
        const tag = `<script type="module" crossorigin src="./${entry.fileName}"></script>`;
        if (!page.source.includes(tag)) this.error('Startup module tag missing from index.html');
        const code = entry.code.replace(/<\/script/gi, '<\\/script');
        page.source = page.source.replace(tag, () => `<script type="module">${code}</script>`);
        // The inline entry has no standalone URL after this step.
        for (const chunk of Object.values(bundle)) {
          if (chunk.type === 'chunk' && [...chunk.imports, ...chunk.dynamicImports].includes(entry.fileName)) {
            throw new Error(chunk.fileName + ' imports the inlined startup module');
          }
        }
        delete bundle[entry.fileName];
      },
    },
    async load(id) {
      if (id !== '\0virtual:payload') return;
      const files = [];
      const phone = [];
      const emit = (name, source) => {
        const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
        const fileName = 'assets/' + hash + '-' + name;
        this.emitFile({ type: 'asset', fileName, source });
        return { url: './' + fileName, bytes: source.length };
      };
      for (const [name, source] of Object.entries(sharedMaps)) {
        const data = readFileSync(source);
        if (!production) this.addWatchFile(resolve(source));
        files.push({ path: 'textures/' + name, ...(production ? emit(name, data) : { url: './' + source, bytes: data.length }) });
      }
      const models = readdirSync('public/models').filter(n => n.endsWith('.glb')).sort();
      if (!production) {
        const paths = [...models.map(n => 'models/' + n), ...maps.map(n => 'textures/' + n)];
        for (const path of paths) {
          this.addWatchFile(resolve('public/' + path)); // Vite takes a relative path for an import
          files.push({ path, url: './' + path, bytes: readFileSync('public/' + path).length, late: path === late });
        }
        phone.push(...files); // Development serves the originals to everyone.
      } else {
        phone.push(...files);
        const glbs = models.map(n => readFileSync('public/models/' + n));
        // Optional seated torso is included only in the playable payload.
        const cabin = process.env.CALDERA_CABIN_GLB && readFileSync(process.env.CALDERA_CABIN_GLB);
        if (cabin) models.push('cabin.glb');
        for (const [list, name, convert] of [[files, 'crawler.bin', lossless], [phone, 'phone-crawler.bin', halfAo]]) {
          const parts = await Promise.all(glbs.map(glb => optimizeModel(glb, convert)));
          if (cabin) parts.push(cabin);
          list.push({ ...emit(name, gzipSync(Buffer.concat(parts), { level: 9 })), models: models.map((n, i) => ({
            path: 'models/' + n, bytes: parts[i].length,
          })) });
        }
        for (const name of maps) {
          const path = 'textures/' + name;
          const raw = readFileSync('public/' + path);
          const data = name.endsWith('.png') ? await lossless(raw) : raw;
          const webp = name.replace('.png', '.webp');
          files.push({ path, ...emit(data === raw ? name : webp, data), late: path === late });
          phone.push({ path, ...emit('phone-' + webp, await shrink(raw, ...payloadMaps[name])), late: path === late });
        }
        for (const [name, [path, ...how]] of Object.entries(lateMaps)) {
          phone.push({ path: name, ...emit('phone-' + name, await shrink(readFileSync(path), ...how)), late: true });
        }
        for (const name of readdirSync('public/audio').filter(n => n.endsWith('.wav'))) {
          const fileName = 'audio/' + name;
          this.emitFile({ type: 'asset', fileName, source: readFileSync('public/' + fileName) });
        }
      }
      return 'export default ' + JSON.stringify({ computer: files, phone });
    },
  };
}
