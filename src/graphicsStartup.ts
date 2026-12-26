// Use the game's own canvas. WebGL returns the same context to Three.js
// when it initializes, so the check never consumes a second context slot.
export async function acquireGraphics(
  canvas: HTMLCanvasElement,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
) {
  const preferences = ['high-performance', 'default', 'low-power'] as const;
  for (const powerPreference of preferences) {
    if (powerPreference !== 'high-performance') await wait(powerPreference === 'default' ? 300 : 1100);
    // The canvas only receives the final fullscreen composite. The HDR
    // scene target owns the multisample color and depth attachments.
    const context = canvas.getContext('webgl2', { powerPreference, antialias: false, depth: false });
    if (!context) continue;
    if (!context.isContextLost()) return context;
    // A lost context stays bound to its canvas. Before main mounts any
    // controls, replace only that viewport so a retry can get a fresh one.
    if (powerPreference !== 'low-power') {
      const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
      canvas.replaceWith(replacement);
      canvas = replacement;
    }
  }
  return null;
}
