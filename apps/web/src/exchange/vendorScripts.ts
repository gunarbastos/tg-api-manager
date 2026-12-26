import type { Unit } from "../../../../common/api/interchange";
import { hierarchy } from "../../../../common/api/publication";
import { comment, isolated, tree } from "./convert";
import { reverse } from "./reverse";

export type Action = "Translate" | "As written" | "Comment out" | "Omit";
export interface ScriptOptions {
  translate?: boolean;
  byCollection?: Record<string, boolean>;
  scriptChoices?: Record<string, { action: Action; code?: string }>;
}
export interface ScriptPreview {
  key: string;
  id: string;
  label: string;
  phase: "pre" | "post";
  enabled: boolean;
  source: string;
  action: Action;
  code: string;
  warnings: { expression: string; message: string }[];
}
export function vendorScripts(
  items: Unit[],
  options: ScriptOptions,
  rq: boolean,
  previews: ScriptPreview[],
  warn: (message: string, id: string) => void,
  flatten: boolean,
) {
  const sources = new Map<string, ScriptPreview>();
  const chains = new Map<string, Unit[]>();
  const materialize = new Set<string>();
  const phases = ["pre", "post"] as const;
  for (const u of items) {
    if (u.kind === "environment" || u.kind === "oauth") continue;
    const chain = hierarchy(items, u);
    chains.set(u.id, chain);
    const root = chain.find((x) => x.kind === "collection")?.id ?? u.id;
    for (const phase of phases) {
      const hook = u.settings.scripts?.[phase];
      if (!hook) continue;
      if (flatten || Object.values(hook.inheritance).includes(false))
        materialize.add(root + ":" + phase);
      if (!hook.code.trim()) continue;
      const key = u.id + ":" + phase;
      const label =
        chain.map((x) => x.name).join(" / ") +
        (phase === "pre" ? " · Pre-request" : " · Post-response");
      const choice = options.scriptChoices?.[key];
      const action =
        choice?.action ??
        ((options.byCollection?.[root] ?? options.translate)
          ? "Translate"
          : "As written");
      const converted =
        action === "Translate" && choice?.code === undefined
          ? reverse(hook.code, rq)
          : { code: hook.code, warnings: [] };
      const code = choice?.code ?? converted.code;
      if (
        choice?.code !== undefined &&
        action !== "Comment out" &&
        action !== "Omit"
      ) {
        try {
          tree(code);
        } catch {
          converted.warnings.push({
            expression: "Syntax error",
            message: "Could not parse source. Convert manually.",
          });
        }
      }
      for (const issue of converted.warnings)
        warn([label, issue.expression, issue.message].join(" · "), u.id);
      const entry = {
        key,
        id: u.id,
        label,
        phase,
        action,
        enabled: hook.enabled,
        source: hook.code,
        code,
        warnings: converted.warnings,
      };
      previews.push(entry);
      sources.set(key, entry);
    }
  }
  return (u: Unit) => {
    const chain = chains.get(u.id) ?? [u],
      root = chain.find((x) => x.kind === "collection");
    const events: unknown[] = [];
    const scripts: Record<string, string> = {};
    for (const phase of phases) {
      const flat = flatten || materialize.has((root?.id ?? u.id) + ":" + phase);
      // A downstream override can re-enable an ancestor for just one subtree.
      // Resolve it per request, never promote a disabled source.
      if (flat && u.kind !== "request") continue;
      const blocks: string[] = [];
      for (const [i, owner] of chain.entries()) {
        if (
          !flat &&
          owner !== u &&
          !(owner.kind === "workspace" && u.kind === "collection")
        )
          continue;
        const row = sources.get(owner.id + ":" + phase);
        if (!row || row.action === "Omit") continue;
        let allowed = true;
        for (const child of chain.slice(i + 1))
          allowed =
            child.settings.scripts?.[phase]?.inheritance[owner.id] ?? allowed;
        if (!allowed) continue;
        const code =
          row.action === "Comment out" || (rq && !row.enabled)
            ? comment(row.code)
            : row.code;
        if (rq) blocks.push(code);
        else
          events.push({
            listen: phase === "pre" ? "prerequest" : "test",
            disabled: !row.enabled,
            script: { type: "text/javascript", exec: code.split("\n") },
          });
      }
      if (blocks.length)
        scripts[phase === "pre" ? "preRequest" : "postResponse"] =
          blocks.length === 1
            ? (blocks[0] ?? "")
            : blocks.map(isolated).join("\n");
    }
    return { events, scripts };
  };
}
