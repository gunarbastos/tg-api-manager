import { readWsdl, type Generation } from "../../../common/api/wsdl";
import { parseXml } from "../../../common/api/soap";

export function catalogue(
  sources: string[],
  options: Generation,
  selection?: [number, number],
) {
  const links = new Set<string>();
  for (const source of sources) {
    const root = parseXml(source);
    for (const element of Array.from(root.getElementsByTagName("*"))) {
      if (!["import", "include", "redefine"].includes(element.localName ?? ""))
        continue;
      const location =
        element.getAttribute("schemaLocation") ||
        element.getAttribute("location");
      if (location && links.size < 128) links.add(location);
    }
  }
  const { services, warnings } = readWsdl(sources);
  let remaining = 8388608;
  return {
    warnings,
    links: [...links],
    services: services.map((service, s) => ({
      ...service,
      ports: service.ports.map((port, p) => ({
        ...port,
        operations: port.operations.map(({ name, generate }) => {
          if (s !== (selection?.[0] ?? 0) || p !== (selection?.[1] ?? 0))
            return { name };
          try {
            const draft = generate(options);
            remaining -= JSON.stringify(draft).length;
            if (remaining < 0)
              throw Error("WSDL and schemas exceed the import limit.");
            return { name, draft };
          } catch (error) {
            if (remaining < 0) throw error;
            return {
              name,
              problem:
                error instanceof Error ? error.message : "Malformed XML.",
            };
          }
        }),
      })),
    })),
  };
}
self.onmessage = (event: MessageEvent<Parameters<typeof catalogue>>) => {
  try {
    self.postMessage({ data: catalogue(...event.data) });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : "Malformed XML.",
    });
  }
};
