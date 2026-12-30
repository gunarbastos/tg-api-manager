import { tr } from "../i18n";
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { Client } from "../client";
import { readFeedback } from "../feedback";
import { raster, type Picture } from "../../../../common/api/images";
import type { Result } from "../../../../common/api/rest";
import { imagePolicy } from "./remote";
import { safeUrl } from "./projection";

interface Props {
  root: RefObject<HTMLDivElement | null>;
  client: Client;
  value: string;
  add: (images: Record<string, Picture>) => void;
}
export function RemoteImages({ root, client, value, add }: Props) {
  const [preferences, setPreferences] = useState(readFeedback);
  const [targets, setTargets] = useState<string[]>([]);
  const [approved, approve] = useState(new Set<string>());
  const [failed, fail] = useState(new Set<string>());
  const [done, finish] = useState(new Set<string>());
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const sync = () => {
      setPreferences(readFeedback());
    };
    window.addEventListener("tgam-feedback", sync);
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((e) => e.isIntersecting);
      setTargets(
        visible
          ? [
              ...new Set(
                Array.from(
                  el.querySelectorAll<HTMLElement>("[data-img]"),
                  (node) => node.dataset.img ?? "",
                ),
              ),
            ]
          : [],
      );
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.removeEventListener("tgam-feedback", sync);
    };
  }, [value, root]);
  const items = useMemo(() => {
    const policy = imagePolicy(preferences);
    return targets.flatMap((target) => {
      const address = safeUrl(target.replace(/^<|>$/g, ""));
      if (!address || done.has(target)) return [];
      return [
        {
          target,
          address,
          host: new URL(address).hostname,
          policy: policy(address),
        },
      ];
    });
  }, [targets, preferences, done]);
  const pending = items.filter(
    (i) => i.policy === "ask" && !approved.has(i.address),
  );
  const blocked = items.filter((i) => i.policy === "block");
  const errors = items.filter(
    (i) => i.policy !== "block" && failed.has(i.target),
  );
  useEffect(() => {
    const queue = items.filter(
      (i) =>
        i.policy !== "block" &&
        (i.policy === "load" || approved.has(i.address)) &&
        !failed.has(i.target),
    );
    if (!queue.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const results: Record<string, Picture> = {};
    const failures: string[] = [];
    async function load() {
      while (queue.length && !signal.aborted) {
        const item = queue.shift();
        if (!item) return;
        try {
          const result = await client.call<Result>(
            "/transfer",
            { method: "GET", address: item.address, body: "", headers: [] },
            "POST",
            signal,
          );
          const type =
            result.headers
              .find(([k]) => k.toLowerCase() === "content-type")?.[1]
              .split(";")[0] ?? "";
          if (result.raw && !result.truncated && raster(type, result.raw)) {
            results[item.target] = { type, data: result.raw };
            continue;
          }
        } catch {
          /* A failed image stays local to this document. */
        }
        failures.push(item.target);
      }
    }
    const timer = window.setTimeout(() => {
      void Promise.all([load(), load()]).then(() => {
        if (signal.aborted) return;
        if (failures.length) fail((prev) => new Set([...prev, ...failures]));
        if (Object.keys(results).length) {
          finish((prev) => new Set([...prev, ...Object.keys(results)]));
          add(results);
        }
      });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [client, items, approved, failed, add]);
  const hosts = (group: typeof items) =>
    [...new Set(group.map((i) => i.host))].join(", ");
  if (!items.length) return null;
  return (
    <div className="remote-images">
      {pending.length > 0 && (
        <div>
          {tr("Remote images ·") + " "}
          {hosts(pending)}{" "}
          <button
            type="button"
            onClick={() => {
              approve(new Set([...approved, ...pending.map((i) => i.address)]));
            }}
          >
            {tr("Load for this request")}
          </button>
        </div>
      )}
      {blocked.length > 0 && (
        <div>
          {tr("Blocked by settings ·") + " "}
          {hosts(blocked)}
        </div>
      )}
      {errors.length > 0 && (
        <div>
          {tr("Images unavailable ·") + " "}
          {hosts(errors)}{" "}
          <button
            type="button"
            onClick={() => {
              fail(new Set());
            }}
          >
            {tr("Retry")}
          </button>
        </div>
      )}
      {!pending.length &&
        !errors.length &&
        !blocked.length &&
        tr("Loading images…")}
    </div>
  );
}
