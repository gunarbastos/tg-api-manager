// Deterministic sample data for request fixtures. Identifiers and secrets use
// the separate host entropy source.
const samples = {
  "en-US": {
    first: ["Sam", "Pat", "Jordan", "Alex", "Lee", "Charlie"],
    last: ["Harper", "Reed", "Santos", "Kim", "Wong", "Martin"],
    streets: ["Maple Road", "Oak Street", "North Avenue", "Hill Lane"],
  },
  "pt-BR": {
    first: ["Ana", "Lívia", "Bruno", "João", "Caio", "Lara"],
    last: ["Silva", "Santos", "Alves", "Costa", "Lima", "Sousa"],
    streets: [
      "Rua das Flores",
      "Rua do Lago",
      "Avenida Central",
      "Rua dos Ipês",
    ],
  },
  "ja-JP": {
    first: ["春", "結衣", "蓮", "葵", "優", "美咲"],
    last: ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺"],
    streets: ["桜町", "本町", "緑町", "中央"],
  },
};
type Locale = keyof typeof samples;

export function testData(seed?: number | string) {
  let state = 0;
  if (seed !== undefined) {
    if (typeof seed !== "string" && !Number.isSafeInteger(seed))
      throw Error("Invalid test data seed");
    for (const c of String(seed))
      state = (Math.imul(state, 31) + c.charCodeAt(0)) >>> 0;
  }
  function draw() {
    if (seed === undefined) return Math.random();
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  function number(min = 0, max = 100) {
    if (
      !Number.isSafeInteger(min) ||
      !Number.isSafeInteger(max) ||
      min > max ||
      !Number.isSafeInteger(max - min + 1)
    )
      throw Error("Invalid integer range");
    return min + Math.floor(draw() * (max - min + 1));
  }
  function pick(items: string[]) {
    if (!items.length) throw Error("Empty alphabet");
    return items[number(0, items.length - 1)] ?? "";
  }
  function string(
    length = 12,
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789",
  ) {
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      typeof alphabet !== "string"
    )
      throw Error("Invalid generated string");
    const chars = Array.from(alphabet);
    let result = "";
    for (let i = 0; i < length; i++) result += pick(chars);
    return result;
  }
  function locale(key: Locale) {
    if (!Object.hasOwn(samples, key))
      throw Error("Unsupported test data locale");
    return samples[key];
  }
  function name(key: Locale = "en-US") {
    const data = locale(key);
    return key === "ja-JP"
      ? pick(data.last) + " " + pick(data.first)
      : pick(data.first) + " " + pick(data.last);
  }
  function address(key: Locale = "en-US") {
    const street = pick(locale(key).streets);
    const n = String(number(1, 999));
    if (key === "ja-JP")
      return street + String(number(1, 6)) + "丁目" + n + "番";
    return key === "pt-BR" ? street + ", " + n : n + " " + street;
  }
  function email(key: Locale = "en-US") {
    locale(key);
    return key.slice(0, 2) + "-" + string(10) + "@example.test";
  }
  function boolean(probability = 0.5) {
    if (!Number.isFinite(probability) || probability < 0 || probability > 1)
      throw Error("Invalid probability");
    return draw() < probability;
  }
  function timestamp(min = 946684800000, max = 1893455999999) {
    return number(min, max);
  }
  return { name, address, email, number, string, boolean, timestamp };
}
