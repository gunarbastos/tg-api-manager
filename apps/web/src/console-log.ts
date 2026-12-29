import type { EventLine } from "../../../common/api/scripts";

export interface ConsoleOptions {
  persist: boolean;
  original?: boolean;
  days: number;
  kib: number;
}
interface Entry extends Omit<EventLine, "result"> {
  at: number;
  send: string;
  request: string;
  requestId: string | null;
  environment: string | null;
}
interface Storage {
  getItem: (key: string) => string | null;
  setItem: (key: string, data: string) => void;
  removeItem: (key: string) => void;
}
const encoder = new TextEncoder();
const size = (row: Entry) => encoder.encode(JSON.stringify(row)).length + 1;
export class ConsoleLog {
  private variants = new WeakMap<Entry, { masked: Entry; original: Entry }>();
  output(rows: Entry[], original = false) {
    return rows.map(
      (row) =>
        this.variants.get(row)?.[original ? "original" : "masked"] ?? row,
    );
  }
  private retainedSize(row: Entry) {
    const pair = this.variants.get(row);
    return (
      size(pair?.masked ?? row) +
      (this.options.original ? size(pair?.original ?? row) : 0)
    );
  }
  rows: Entry[] = [];
  options: ConsoleOptions = { persist: false, days: 7, kib: 512 };
  failed = false;
  private edited = false;
  private listeners = new Set<() => void>();
  private version = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private bytes = 0;
  readonly key: string;
  readonly store: Storage;
  constructor(key: string, store: Storage) {
    this.key = key;
    this.store = store;
    try {
      this.restore(store.getItem(key));
    } catch {
      this.failed = true;
    }
  }
  restore(data: string | null) {
    if (!data || this.edited) return;
    const saved = JSON.parse(data) as {
      options: ConsoleOptions;
      rows: Entry[];
      originals?: Entry[];
    };
    if (saved.options.persist && Array.isArray(saved.rows)) {
      this.options = saved.options;
      saved.rows.forEach((row, index) => {
        const original = saved.originals?.[index];
        if (original) this.variants.set(row, { masked: row, original });
      });
      this.rows = [...saved.rows, ...this.rows];
      this.bytes = this.rows.reduce(
        (total, row) => total + this.retainedSize(row),
        0,
      );
      this.prune();
      this.update();
    }
  }
  unavailable() {
    this.failed = true;
    this.version++;
    this.listeners.forEach((f) => {
      f();
    });
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  private update() {
    this.version++;
    this.listeners.forEach((f) => {
      f();
    });
    if (this.options.persist) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        this.flush();
      }, 150);
    }
  }
  flush() {
    clearTimeout(this.timer);
    const old = this.failed;
    try {
      if (this.options.persist)
        this.store.setItem(
          this.key,
          JSON.stringify({
            options: this.options,
            rows: this.output(this.rows),
            ...(this.options.original
              ? { originals: this.output(this.rows, true) }
              : {}),
          }),
        );
      else this.store.removeItem(this.key);
      this.failed = false;
    } catch {
      this.failed = true;
    }
    if (this.failed !== old) {
      this.version++;
      this.listeners.forEach((f) => {
        f();
      });
    }
  }
  prune() {
    const cutoff = Date.now() - this.options.days * 86400000;
    const limit = this.options.kib * 1024;
    let count = 0;
    for (const row of this.rows) {
      if (row.at >= cutoff && this.bytes <= limit) break;
      this.bytes -= this.retainedSize(row);
      count++;
    }
    if (count) {
      this.rows.splice(0, count);
      this.update();
    }
  }
  configure(options: ConsoleOptions) {
    this.edited = true;
    this.options = options;
    this.bytes = this.rows.reduce((n, row) => n + this.retainedSize(row), 0);
    this.prune();
    this.update();
    this.flush();
  }
  clear() {
    this.edited = true;
    this.rows = [];
    this.bytes = 0;
    this.update();
    this.flush();
  }
  record(
    send: string,
    requestId: string | null,
    request: string,
    environment: string | null,
    e: EventLine,
    masked = e,
    original = e,
  ) {
    // Keep the same text the user sees in Results. Never collect response
    // bodies, variable contents, HTML or binary result payloads separately.
    const { message, kind, source, phase, sourceId, attempt } = e;
    const row = {
      at: Date.now(),
      send,
      requestId,
      request,
      environment,
      message,
      kind,
      source,
      phase,
      ...(attempt ? { attempt } : {}),
      ...(sourceId ? { sourceId } : {}),
    };
    this.variants.set(row, {
      masked: { ...row, message: masked.message, source: masked.source },
      original: { ...row, message: original.message, source: original.source },
    });
    this.rows.push(row);
    this.bytes += this.retainedSize(row);
    this.prune();
    this.update();
  }
}
