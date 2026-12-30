function encode(text: string) {
  if (typeof text !== "string") throw Error("Expected text");
  const bytes = new Uint8Array(text.length * 3);
  let offset = 0;
  for (const character of text.toWellFormed()) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 128) bytes[offset++] = code;
    else {
      if (code < 2048) bytes[offset++] = 192 | (code >> 6);
      else {
        if (code < 65536) bytes[offset++] = 224 | (code >> 12);
        else {
          bytes[offset++] = 240 | (code >> 18);
          bytes[offset++] = 128 | ((code >> 12) & 63);
        }
        bytes[offset++] = 128 | ((code >> 6) & 63);
      }
      bytes[offset++] = 128 | (code & 63);
    }
  }
  return bytes.slice(0, offset);
}

interface Options {
  fatal?: boolean;
  ignoreBOM?: boolean;
}
function decoder({ fatal = false, ignoreBOM = false }: Options = {}) {
  let pending = 0,
    value = 0,
    low = 128,
    high = 191,
    first = true;
  function reset() {
    pending = 0;
    value = 0;
    low = 128;
    high = 191;
  }
  return {
    decode(bytes: Uint8Array = new Uint8Array(), { stream = false } = {}) {
      if (!(bytes instanceof Uint8Array)) throw Error("Expected UTF-8 bytes");
      let result = "";
      function emit(code: number) {
        if (!first || ignoreBOM || code !== 0xfeff)
          result += String.fromCodePoint(code);
        first = false;
      }
      function invalid() {
        reset();
        if (fatal) {
          first = true;
          throw Error("Invalid UTF-8");
        }
        emit(0xfffd);
      }
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i] ?? 0;
        if (!pending) {
          if (b < 128) emit(b);
          else if (b < 194 || b > 244) invalid();
          else {
            pending = b < 224 ? 1 : b < 240 ? 2 : 3;
            value = b & (63 >> pending);
            if (b === 224) low = 160;
            if (b === 237) high = 159;
            if (b === 240) low = 144;
            if (b === 244) high = 143;
          }
        } else if (b < low || b > high) {
          invalid();
          i--;
        } else {
          low = 128;
          high = 191;
          value = (value << 6) | (b & 63);
          if (--pending === 0) emit(value);
        }
      }
      if (!stream) {
        if (pending) invalid();
        first = true;
      }
      return result;
    },
  };
}
export const utf8 = {
  encode,
  decoder,
  decode: (bytes: Uint8Array, options?: Options) =>
    decoder(options).decode(bytes),
};
