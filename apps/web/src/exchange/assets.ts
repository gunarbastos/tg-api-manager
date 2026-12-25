import { parser, GFM } from "@lezer/markdown";
import {
  imagePath,
  validPicture,
  raster,
  type Picture,
} from "../../../../common/api/images";
import type { Unit } from "../../../../common/api/interchange";

const markdown = parser.configure(GFM);
export function references(
  data: unknown,
  embedded = new Set<string>(),
  owners?: WeakMap<object, string>,
  onImage?: (path: string, owner: string) => void,
) {
  const paths = new Set<string>();
  function visit(v: unknown, owner = "") {
    if (!v || typeof v !== "object") return;
    owner = owners?.get(v) ?? owner;
    for (const [k, s] of Object.entries(v)) {
      if (
        k === "description" &&
        typeof s === "string" &&
        (s.includes("assets/") || s.includes("data:"))
      ) {
        const references = new Map<string, string>();
        const tree = markdown.parse(s);
        tree.iterate({
          enter(n) {
            if (n.name !== "LinkReference") return;
            const label = n.node.getChild("LinkLabel"),
              url = n.node.getChild("URL");
            if (label && url)
              references.set(
                s.slice(label.from, label.to).toLowerCase(),
                s.slice(url.from, url.to),
              );
          },
        });
        tree.iterate({
          enter(n) {
            if (n.name !== "Image") return;
            const url = n.node.getChild("URL"),
              label = n.node.getChild("LinkLabel");
            const path = (
              url
                ? s.slice(url.from, url.to)
                : (references.get(
                    s
                      .slice(label?.from ?? n.from + 1, label?.to ?? n.to)
                      .toLowerCase(),
                  ) ?? "")
            ).replace(/^<|>$/g, "");
            if (imagePath.test(path)) {
              paths.add(path);
              if (owner) onImage?.(path, owner);
            }
            if (path.startsWith("data:")) embedded.add(path);
          },
        });
      } else visit(s, owner);
    }
  }
  visit(data);
  return paths;
}
export function embeddedImages(data: unknown) {
  const images = new Set<string>();
  references(data, images);
  for (const url of images) {
    const m =
      /^data:(image\/(?:png|jpeg|gif|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(
        url,
      );
    if (!m || !raster(m[1] ?? "", m[2] ?? ""))
      throw Error(
        "Unsupported embedded image in a published description. Review the Markdown.",
      );
  }
  return [...images];
}
export function pictures(
  data: unknown,
  items: Unit[],
  warn: (message: string, id?: string) => void,
  owners: WeakMap<object, string>,
) {
  const result: Record<string, Picture> = {};
  const affected = new Map<string, Set<string>>();
  const paths = references(data, undefined, owners, (path, id) => {
    const ids = affected.get(path) ?? new Set<string>();
    ids.add(id);
    affected.set(path, ids);
  });
  for (const path of paths) {
    for (const u of items) {
      const img = u.settings.book?.assets?.[path];
      if (!img) continue;
      if (
        !validPicture(path, img) ||
        (result[path] && result[path].data !== img.data)
      )
        throw Error("Invalid or conflicting image " + path);
      result[path] = img;
    }
    if (!result[path])
      for (const id of affected.get(path) ?? [undefined])
        warn("Missing managed image " + path, id);
  }
  return result;
}
export function forPreview(data: unknown, assets: Record<string, Picture>) {
  return {
    ...(data as object),
    "x-tgam-managed-images": Object.fromEntries(
      Object.entries(assets).map(([path, p]) => [
        path,
        "data:" + p.type + ";base64," + p.data,
      ]),
    ),
  };
}
