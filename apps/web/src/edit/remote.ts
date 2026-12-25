// A domain rule covers the named host and its subdomains. Treat IPs as exact.
export function domains(value: string) {
  const rules: string[] = [];
  for (const raw of value.split(/[\s,]+/).filter(Boolean)) {
    if (!/^[\p{L}\p{N}.\-]+\.?$/u.test(raw)) return null;
    try {
      const host = new URL("https://" + raw).hostname.replace(/\.$/, "");
      if (
        host
          .split(".")
          .some((part) => !part || part.startsWith("-") || part.endsWith("-"))
      )
        return null;
      rules.push(host);
    } catch {
      return null;
    }
  }
  return rules;
}
export function imagePolicy(settings: {
  allow: string;
  block: string;
  loadRemote: boolean;
}) {
  const allow = domains(settings.allow),
    block = domains(settings.block);
  return (address: string) => {
    const host = new URL(address).hostname.replace(/\.$/, "");
    const matches = (domain: string) =>
      host === domain ||
      (!/^[\d.]+$/.test(host) && host.endsWith("." + domain));
    if (!block || !allow || block.some(matches)) return "block";
    return settings.loadRemote || allow.some(matches) ? "load" : "ask";
  };
}
