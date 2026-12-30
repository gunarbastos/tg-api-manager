import type { End } from "./scripts.js";

export type Frame = { stream: "upload" | "download"; data: string };
type Notification = {
  direction: Frame["stream"];
  bytes: Uint8Array;
  done: boolean;
  error: string | null;
  attempt: number;
};
type Listener = (event: Notification) => unknown;
export function streaming(finish: (result: unknown) => void) {
  const listeners: { direction: Frame["stream"]; listener: Listener }[] = [];
  let active = false;
  function onChunk(direction: Frame["stream"], listener: Listener) {
    if (
      !["upload", "download"].includes(direction) ||
      typeof listener !== "function"
    )
      throw Error("Choose upload or download and a chunk listener");
    listeners.push({ direction, listener });
  }
  function emit(frame: Frame | End, attempt: number) {
    active = true;
    try {
      const chunk = "stream" in frame;
      const bytes = chunk
        ? (
            Uint8Array as typeof Uint8Array & {
              fromBase64(s: string): Uint8Array;
            }
          ).fromBase64(frame.data)
        : new Uint8Array();
      for (const { direction, listener } of listeners.slice()) {
        if (chunk && direction !== frame.stream) continue;
        const error = chunk
          ? null
          : (frame.error?.message ??
            (frame.response?.incomplete ? "Incomplete download" : null));
        const control = { cancel: false };
        finish(
          Promise.resolve(
            listener({
              direction,
              bytes: bytes.slice(),
              done: !chunk,
              error,
              attempt,
            }),
          ).then((result) => {
            control.cancel = result === false;
          }),
        );
        if (chunk && control.cancel)
          throw Error("Transfer cancelled by script");
      }
    } finally {
      active = false;
    }
  }
  return {
    onChunk,
    emit,
    active: () => active,
    directions: () => [...new Set(listeners.map((row) => row.direction))],
  };
}
