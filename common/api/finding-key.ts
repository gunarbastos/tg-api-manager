// Stable across unrelated edits, locale changes and ordering of the affected requests.
// The key identifies a finding, never a permission or a credential.
export function identity(parts: string[]) {
  let a = 2166136261,
    b = 5381;
  for (const c of JSON.stringify(parts)) {
    const n = c.charCodeAt(0);
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return (
    (a >>> 0).toString(16).padStart(8, "0") +
    (b >>> 0).toString(16).padStart(8, "0")
  );
}
