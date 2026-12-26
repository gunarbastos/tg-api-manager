// One clock for all concurrent worker processes owned by this API instance.
// Keep the sequence independent of the user-selected epoch and node.
export function scriptClock(now: () => number = Date.now) {
  let previous = -1;
  let sequence = 0;
  return function tick(): bigint | null {
    const time = now();
    if (time < previous) return -1n;
    if (time === previous && sequence === 4095) return null;
    sequence = time === previous ? sequence + 1 : 0;
    previous = time;
    return BigInt(time) * 4096n + BigInt(sequence);
  };
}
export const nextTick = scriptClock();
