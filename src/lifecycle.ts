export interface LifecycleEventTarget {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface LifecycleDocument extends LifecycleEventTarget {
  readonly hidden: boolean;
}

export interface PageTransitionEventLike {
  readonly persisted?: boolean;
}

export interface WebGLContextEventLike {
  preventDefault(): void;
}

export interface AppLifecycleOptions {
  document?: LifecycleDocument;
  window?: LifecycleEventTarget;
  canvas?: LifecycleEventTarget;
  requestAnimationFrame?: (cb: (now: number) => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  setTimeout?: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void;
  now?: () => number;
  onFrame: (now: number) => void;
  onClearInput?: () => void;
  onFlushArchive?: () => void;
  onPauseAudio?: () => void;
  onResetClock?: (now: number) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onDispose?: () => void;
}

/**
 * Owns the single requestAnimationFrame handle, tab visibility pause/resume,
 * WebGL context loss/restoration, and bfcache-safe pagehide/pageshow teardown.
 */
export class AppLifecycle {
  private rafId: number | null = null;
  private disposed = false;
  private started = false;
  private contextLost = false;
  private pageHidden = false;
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly pendingAuxRafs = new Set<number>();

  private readonly doc: LifecycleDocument | undefined;
  private readonly win: LifecycleEventTarget | undefined;
  private readonly canvas: LifecycleEventTarget | undefined;
  private readonly raf: (cb: (now: number) => void) => number;
  private readonly caf: (id: number) => void;
  private readonly scheduleTimerFn: (cb: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancelTimerFn: (id: ReturnType<typeof setTimeout>) => void;
  private readonly now: () => number;
  private readonly opts: AppLifecycleOptions;

  constructor(opts: AppLifecycleOptions) {
    this.opts = opts;
    this.doc = opts.document ?? (typeof document !== 'undefined' ? document : undefined);
    this.win = opts.window ?? (typeof window !== 'undefined' ? window : undefined);
    this.canvas = opts.canvas;
    this.raf = opts.requestAnimationFrame ?? (cb => globalThis.requestAnimationFrame(cb));
    this.caf = opts.cancelAnimationFrame ?? (id => globalThis.cancelAnimationFrame(id));
    this.scheduleTimerFn = opts.setTimeout ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
    this.cancelTimerFn = opts.clearTimeout ?? (id => globalThis.clearTimeout(id));
    this.now = opts.now ?? (() => performance.now());
  }

  get currentRafId(): number | null {
    return this.rafId;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get isContextLost(): boolean {
    return this.contextLost;
  }

  get isRunning(): boolean {
    return this.rafId !== null;
  }

  get isPageHidden(): boolean {
    return this.pageHidden;
  }

  private canRun(): boolean {
    return this.started && !this.disposed && !this.contextLost && !this.pageHidden && !(this.doc?.hidden ?? false);
  }

  private cancelMainRaf(): void {
    if (this.rafId !== null) {
      const id = this.rafId;
      this.rafId = null;
      this.caf(id);
    }
  }

  private scheduleMainRaf(): void {
    if (this.rafId !== null || !this.canRun()) return;
    this.rafId = this.raf(this.tick);
  }

  private readonly tick = (timestamp: number): void => {
    this.rafId = null;
    if (!this.canRun()) return;
    // Reschedule before onFrame so a throw inside the frame does not stop the loop.
    // Any state change that stops the loop cancels this handle via cancelMainRaf.
    this.rafId = this.raf(this.tick);
    this.opts.onFrame(timestamp);
  };

  private readonly onVisibilityChange = (): void => {
    if (this.disposed) return;
    if (this.doc?.hidden) {
      this.opts.onClearInput?.();
      this.opts.onFlushArchive?.();
      this.opts.onPauseAudio?.();
      this.cancelMainRaf();
      return;
    }
    if (!this.canRun()) return;
    this.opts.onClearInput?.();
    this.opts.onResetClock?.(this.now());
    this.scheduleMainRaf();
  };

  private readonly onWebGLContextLost = (event?: WebGLContextEventLike): void => {
    if (this.disposed) return;
    event?.preventDefault();
    this.contextLost = true;
    this.opts.onClearInput?.();
    this.opts.onPauseAudio?.();
    this.cancelMainRaf();
    this.opts.onContextLost?.();
  };

  private readonly onWebGLContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    this.opts.onContextRestored?.();
    if (!this.canRun()) return;
    this.opts.onResetClock?.(this.now());
    this.scheduleMainRaf();
  };

  private readonly onPageHide = (event?: PageTransitionEventLike): void => {
    if (this.disposed) return;
    this.opts.onFlushArchive?.();
    if (event?.persisted) {
      this.pageHidden = true;
      this.opts.onClearInput?.();
      this.opts.onPauseAudio?.();
      this.cancelMainRaf();
      return;
    }
    this.dispose();
  };

  private readonly onPageShow = (): void => {
    if (this.disposed) return;
    const wasPageHidden = this.pageHidden;
    this.pageHidden = false;
    if (!this.canRun()) return;
    if (wasPageHidden || this.rafId === null) {
      this.opts.onResetClock?.(this.now());
      this.scheduleMainRaf();
    }
  };

  start(): void {
    if (this.disposed || this.started) return;
    this.started = true;
    this.doc?.addEventListener('visibilitychange', this.onVisibilityChange);
    this.win?.addEventListener('pagehide', this.onPageHide);
    this.win?.addEventListener('pageshow', this.onPageShow);
    this.canvas?.addEventListener('webglcontextlost', this.onWebGLContextLost);
    this.canvas?.addEventListener('webglcontextrestored', this.onWebGLContextRestored);

    if (this.doc?.hidden) {
      this.opts.onPauseAudio?.();
      return;
    }
    this.opts.onResetClock?.(this.now());
    this.scheduleMainRaf();
  }

  scheduleTimeout(fn: () => void, delayMs: number): ReturnType<typeof setTimeout> | null {
    if (this.disposed) return null;
    let done = false;
    let id: ReturnType<typeof setTimeout> | undefined;
    id = this.scheduleTimerFn(() => {
      done = true;
      if (id !== undefined) this.pendingTimers.delete(id);
      if (this.disposed) return;
      fn();
    }, delayMs);
    if (!done) this.pendingTimers.add(id);
    return id;
  }

  scheduleAfterFrame(fn: () => void): number | null {
    if (this.disposed) return null;
    let done = false;
    let id: number | undefined;
    id = this.raf(() => {
      done = true;
      if (id !== undefined) this.pendingAuxRafs.delete(id);
      if (this.disposed) return;
      fn();
    });
    if (!done) this.pendingAuxRafs.add(id);
    return id;
  }

  scheduleTimeoutAfterFrame(fn: () => void, delayMs: number): void {
    this.scheduleAfterFrame(() => {
      this.scheduleTimeout(fn, delayMs);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelMainRaf();
    for (const id of this.pendingAuxRafs) {
      this.caf(id);
    }
    this.pendingAuxRafs.clear();
    for (const id of this.pendingTimers) {
      this.cancelTimerFn(id);
    }
    this.pendingTimers.clear();
    if (this.started) {
      this.doc?.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.win?.removeEventListener('pagehide', this.onPageHide);
      this.win?.removeEventListener('pageshow', this.onPageShow);
      this.canvas?.removeEventListener('webglcontextlost', this.onWebGLContextLost);
      this.canvas?.removeEventListener('webglcontextrestored', this.onWebGLContextRestored);
    }
    this.opts.onDispose?.();
  }
}
