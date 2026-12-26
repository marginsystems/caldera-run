/** Only contacts that start on the scene participate. A pedal or stick
 * finger can remain down throughout an orbit, pinch or tap. */
export function bindGestures(canvas: HTMLCanvasElement, orbit: (x: number, y: number) => void,
  zoom: (factor: number) => void, tap: (e: PointerEvent) => void) {
  const pointers = new Map<number, PointerEvent>();
  let origin: PointerEvent | undefined;
  let dragging = false;
  function span() {
    const [a, b] = pointers.values();
    return Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 || pointers.size >= 2) return;
    canvas.setPointerCapture(e.pointerId);
    origin = pointers.size === 0 ? e : undefined;
    dragging = !origin;
    pointers.set(e.pointerId, e);
  });
  function moved(e: PointerEvent) {
    return !origin || Math.hypot(e.clientX - origin.clientX, e.clientY - origin.clientY)
      > (e.pointerType === 'touch' ? 9 : 5);
  }
  canvas.addEventListener('pointermove', e => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    if (pointers.size === 2) {
      const before = span();
      pointers.set(e.pointerId, e);
      zoom(before / span());
    } else {
      dragging ||= moved(e);
      if (dragging) orbit(e.clientX - last.clientX, e.clientY - last.clientY);
      pointers.set(e.pointerId, e);
    }
  });
  const lift = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (e.type === 'pointerup' && !dragging && !moved(e)) tap(e);
    origin = undefined;
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) canvas.addEventListener(type, lift);
  const clear = () => { pointers.clear(); origin = undefined; };
  window.addEventListener('blur', clear);
  document.addEventListener('visibilitychange', clear);
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    zoom(1 + Math.sign(e.deltaY) * .08);
  }, { passive: false });
  return clear;
}
