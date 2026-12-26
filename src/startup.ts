import { acquireGraphics } from './graphicsStartup.ts';
import { usesPhoneFiles } from './device.ts';
import payload from 'virtual:payload';

// Decided before the first download, so nobody fetches both sets.
const onPhone = usesPhoneFiles(location.search, matchMedia('(pointer: coarse)').matches);
const manifest = onPhone ? payload.phone : payload.computer;
const files = manifest.filter(file => !file.late);

const status = document.getElementById('boot-status')!;
const count = document.getElementById('boot-count')!;
const detail = document.getElementById('boot-detail')!;
const bar = document.querySelector<HTMLProgressElement>('#boot-progress')!;
const total = files.reduce((sum, file) => sum + file.bytes, 0);
const controller = new AbortController();
const urls = new Map<string, string>();
let received = 0;
let pendingFrame = 0;

function paint() {
  pendingFrame = 0;
  bar.max = total;
  bar.value = received;
  count.textContent = Math.floor(received * 100 / total) + '%';
  detail.textContent = (received / 1e6).toFixed(2) + ' / ' + (total / 1e6).toFixed(2) + ' MB';
}

async function download(file: typeof files[number]) {
  const response = await fetch(file.url, { signal: controller.signal });
  if (!response.ok || !response.body) throw new Error(`${file.url} returned ${response.status}`);
  // Fetch delivers decoded chunks. The build records the original lengths
  // because network Content-Length can include HTTP compression or be absent.
  const reader = response.body.getReader();
  const data = new Uint8Array(file.bytes);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    data.set(value, offset);
    offset += value.length;
    received += value.length;
    if (!pendingFrame) pendingFrame = requestAnimationFrame(paint);
  }
  if (offset !== file.bytes) throw new Error('Incomplete download of ' + file.url);
  if ('models' in file) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'));
    const pack = await new Response(stream).blob();
    let start = 0;
    for (const part of file.models) {
      urls.set('./' + part.path, URL.createObjectURL(pack.slice(start, start + part.bytes, 'model/gltf-binary')));
      start += part.bytes;
    }
    if (start !== pack.size) throw new Error('Invalid model archive');
  } else {
    const type = file.url.endsWith('.webp') ? 'image/webp' : file.url.endsWith('.png') ? 'image/png' : file.path.endsWith('.bin') ? 'application/octet-stream' : 'model/gltf-binary';
    urls.set('./' + file.path, URL.createObjectURL(new Blob([data], { type })));
  }
}

function graphicsFailed() {
  document.querySelector('.boot-error')!.textContent =
    'WebGL 2 unavailable. Enable graphics acceleration in browser settings, relaunch the browser, then retry.';
  document.getElementById('boot-overlay')!.classList.add('failed');
}

async function start() {
  status.textContent = 'Checking graphics';
  const graphics = await acquireGraphics(document.querySelector<HTMLCanvasElement>('#viewport')!);
  if (!graphics) return graphicsFailed();
  status.textContent = 'Downloading vehicle & terrain';
  paint();
  const runtime = import('./main.ts');
  const assets = Promise.all(files.map(download)).then(() => {
    status.textContent = 'Preparing simulation';
  });
  const [{ main }] = await Promise.all([runtime, assets]);
  cancelAnimationFrame(pendingFrame);
  paint();
  status.textContent = 'Assembling CR-07';
  if (graphics.isContextLost()) return graphicsFailed();
  const late = new Map<string, string>();
  for (const file of manifest) if ('path' in file && file.late) late.set(file.path, file.url);
  await main(url => urls.get(url) ?? url, () => import('./ui/archive.ts'), late, onPhone);
}

void start().catch(error => {
  controller.abort();
  console.error('Caldera Run startup failed', error);
  document.getElementById('boot-overlay')!.classList.add('failed');
}).finally(() => {
  cancelAnimationFrame(pendingFrame);
  for (const url of urls.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  urls.clear();
});
