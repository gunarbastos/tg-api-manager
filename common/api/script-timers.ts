type Job = () => unknown;
interface Timer {
  run: Job;
  due: number;
  repeat: number | null;
}

export function scheduler(pump: (delay?: number) => void) {
  const timers = new Map<number, Timer>();
  const now = Date.now;
  let counter = 0,
    pending = 0;

  function schedule(repeat: boolean) {
    return (
      fn: (...args: unknown[]) => unknown,
      ms = 0,
      ...args: unknown[]
    ) => {
      if (typeof fn !== "function") throw Error("Expected a timer callback");
      if (!Number.isFinite(ms) || ms > 2147483647)
        throw Error("Invalid timer delay");
      const delay = Math.max(0, Math.trunc(ms));
      const id = ++counter;
      timers.set(id, {
        run: () => fn(...args),
        due: now() + delay,
        repeat: repeat ? delay : null,
      });
      return id;
    };
  }
  const timeout = schedule(false);
  const clear = (id: number) => {
    timers.delete(id);
  };
  Object.assign(globalThis, {
    setTimeout: timeout,
    clearTimeout: clear,
    setInterval: schedule(true),
    clearInterval: clear,
    setImmediate: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) =>
      timeout(fn, 0, ...args),
    clearImmediate: clear,
  });
  function sleep(ms: number) {
    return new Promise<void>((resolve) => {
      timeout(() => {
        resolve();
      }, ms);
    });
  }
  function track(result: unknown) {
    if (!(result instanceof Promise)) return;
    pending++;
    void result.then(() => {
      pending--;
    });
  }
  function finish(result: unknown, flush?: () => boolean) {
    track(result);
    for (;;) {
      pump();
      if (flush?.()) continue;
      let first: [number, Timer] | undefined;
      for (const entry of timers)
        if (!first || entry[1].due < first[1].due) first = entry;
      if (!first) break;
      const [id, timer] = first;
      const delay = timer.due - now();
      if (delay > 0) {
        pump(Math.min(1000, delay));
        continue;
      }
      if (timer.repeat === null) timers.delete(id);
      else timer.due = now() + timer.repeat;
      track(timer.run());
    }
    if (pending) throw Error("Pending promise with no scheduled work");
  }
  return { sleep, track, finish };
}
