import { CanvasTexture, SRGBColorSpace } from 'three';
import { REMIX } from '../remix.config.ts';

let stamp: CanvasTexture | undefined;

// One outboard stamp for all four wheels. The texture is planar in wheel
// coordinates so the lettering follows spin, steering, camber and squash.
export function sidewallStamp(): CanvasTexture {
  if (stamp) return stamp;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d')!;
  // Store ink coverage in the colour channels for mip filtering.
  c.fillStyle = '#000';
  c.fillRect(0,0,1024,1024);
  c.translate(512, 512);
  c.scale(320, 320); // 3.2 m square, 1.56 m outer tyre radius
  const white = '#dfd6b9';
  const accent = '#' + REMIX.colors.hullAccent.toString(16).padStart(6, '0');
  c.textBaseline = 'middle';
  c.textAlign = 'center';
  function type(text: string, center: number, size: number, step: number) {
    c.save();
    c.rotate(center - step * (text.length - 1) / 2);
    c.fillStyle = white;
    c.font = '900 100px Arial, sans-serif';
    for (const letter of text) {
      c.save();
      c.translate(0, -1.076);
      c.scale(size / 100, size / 100);
      c.fillText(letter, 0, .5);
      c.restore();
      c.rotate(step);
    }
    c.restore();
  }
  // The twelve shoulder blocks start at 1.169 m. Keep lettering
  // between the raised bead and the inner edge of those blocks.
  type('CALDERA', 0, .18, .146);
  type('3120 × 1240', Math.PI, .136, .1);
  for (const radius of [.968, 1.156]) {
    c.strokeStyle = '#aa9c84';
    c.lineWidth = .008;
    c.beginPath();
    c.arc(0, 0, radius, 0, 2*Math.PI);
    c.stroke();
  }
  for (const side of [-1, 1]) {
    c.save();
    c.rotate(side*Math.PI/2);
    c.fillStyle = accent;
    // An unpaired witness mark makes wheelspin easy to read.
    if (side > 0) c.fillRect(-.084, -1.135, .168, .14);
    else type('CR 07', 0, .116, .084);
    for (let i = 0; i < 10; ++i) {
      for (const edge of [-1, 1]) {
        c.save();
        c.rotate(edge * (.35 + i*.055));
        c.fillStyle = i < 2 ? white : '#a59c8f';
        c.fillRect(-.009, -1.13, .018, i < 2 ? .121 : .046);
        c.restore();
      }
    }
    c.restore();
  }
  stamp = new CanvasTexture(canvas);
  stamp.colorSpace = SRGBColorSpace;
  stamp.anisotropy = 16;
  return stamp;
}
