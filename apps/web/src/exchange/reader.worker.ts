import { read, type Source } from "./read";
import type { Options } from "./data";
self.onmessage = (e: MessageEvent<{ sources: Source[]; options: Options }>) => {
  try {
    self.postMessage({ batch: read(e.data.sources, e.data.options) });
  } catch (err) {
    self.postMessage({
      error: err instanceof Error ? err.message : "Cannot parse file",
    });
  }
};
