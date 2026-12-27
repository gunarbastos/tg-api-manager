import type { SetupReview } from "./swagger-setup";
import { safe } from "../../../../common/api/mcp-mask";
import Reader from "../exchange/reader.worker?worker&inline";
import { defaults, type Batch } from "../exchange/data";
import { initial, formats, generate, portable } from "../exchange/write";
import { plan, type Decisions } from "../../../../common/api/merge";
import {
  type Snapshot,
  type ImportPlan,
} from "../../../../common/api/interchange";
import {
  batch,
  object,
  checkPlan,
  type Access,
  type Args,
  need,
} from "../../../../common/api/mcp";
import type { Client } from "../client";
import { base64 } from "./results";

async function parse(args: Args) {
  const worker = new Reader();
  try {
    return await new Promise<Batch>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(Error("Import timeout."));
      }, 15000);
      worker.onmessage = ({
        data,
      }: MessageEvent<{ batch: Batch; error?: string }>) => {
        clearTimeout(timer);
        if (data.error) reject(Error(data.error));
        else resolve(data.batch);
      };
      worker.onerror = () => {
        clearTimeout(timer);
        reject(Error("Invalid import."));
      };
      worker.postMessage({
        sources: args.sources,
        options: { ...defaults, ...(args.options as object) },
      });
    });
  } finally {
    worker.terminate();
  }
}
export async function output(snapshot: Snapshot, args: Args) {
  const format = formats.find((f) => f === (args.format ?? initial.format));
  if (!format) throw Error("Unsupported export format.");
  const selection = new Set<string>(
    Array.isArray(args.ids)
      ? (args.ids as string[])
      : snapshot.items.map((i) => i.id),
  );
  const result = generate(safe(snapshot) as Snapshot, selection, {
    ...initial,
    translate: false,
    ...(safe(args.options) as object),
    format,
    yaml: args.yaml === true,
  });
  if (Object.keys(result.assets).length || result.embedded.length)
    throw Error(
      "Review images in the TGAM export dialog before publishing this documentation.",
    );
  return {
    issues: result.issues,
    scripts: safe(
      result.scriptPreviews.map(
        ({ key, id, label, phase, action, enabled, warnings }) => ({
          key,
          id,
          label,
          phase,
          action,
          enabled,
          warnings,
        }),
      ),
    ),
    diagnostics: safe(
      result.diagnostics.filter(
        (d) => d.severity === "error" || !snapshot.dismissed?.includes(d.key),
      ),
    ),
    extension: result.extension,
    redaction: "Sensitive fields masked before conversion",
    content:
      result.extension === "zip"
        ? base64(
            await portable(
              result.source,
              result.assets,
              format === "Swagger UI ZIP",
              result.yaml,
              format === "WSDL Web ZIP",
            ),
          )
        : result.source,
  };
}
export interface Proposal {
  setup?: SetupReview;
  w: string;
  plan: ImportPlan;
  expires: number;
  review: boolean;
  label: string;
}
export async function prepareChanges(
  c: Client,
  access: Access,
  args: Args,
  importing: boolean,
  proposals: Map<string, Proposal>,
) {
  const snapshot = await c.call<Snapshot>("/exchange");
  let changes: ImportPlan,
    issues: string[] = [],
    details: unknown;
  if (importing) {
    need(access, "import");
    const b = await parse(args);
    const result = plan(
      snapshot,
      b,
      (args.choices ?? {}) as Decisions,
      new Map(),
      args.activate === true,
      typeof args.parent === "string" ? args.parent : "",
    );
    details = safe(
      result.rows.map(({ uid, status, diff, blocked }) => ({
        uid,
        status,
        diff,
        blocked,
      })),
    );
    issues = b.issues;
    if (result.rows.some((r) => r.blocked) || b.mismatches.length)
      return {
        issues: safe(issues),
        details,
        mismatches: safe(b.mismatches),
        blocked: true,
      };
    changes = result.output;
    checkPlan(access, snapshot, changes);
  } else changes = batch(access, snapshot, args);
  const label = importing ? "MCP import" : "MCP changes";
  changes.label = label;
  const removed = snapshot.items
    .filter((i) => changes.remove.includes(i.id))
    .map((i) => ({ id: i.id, name: i.name }));
  if (!changes.changes.length && !removed.length && !changes.links.length)
    return { issues: safe(issues), details, unchanged: true };
  const proposal = storeProposal(proposals, {
    w: c.workspace,
    plan: changes,
    review: importing || !!removed.length,
    label,
  });
  // Only the new, Swagger-only form opts into a compact preview.
  const updates =
    !importing && Array.isArray(args.changes) ? args.changes.map(object) : [];
  const compact =
    updates.length > 0 &&
    updates.every(
      (u) =>
        u.op === "update" &&
        u.patch !== undefined &&
        Object.keys(object(u.patch)).join(",") === "swagger",
    );
  return {
    proposal,
    expiresInSeconds: 300,
    version: changes.version,
    issues: safe(issues),
    details,
    removed: safe(removed),
    changes: safe(
      compact
        ? updates.map((u) => ({
            id: u.id,
            revision: u.revision,
            swagger: object(u.patch).swagger,
          }))
        : changes.changes.map((after) => ({
            before: snapshot.items.find((i) => i.id === after.id),
            after,
          })),
    ),
  };
}

export function storeProposal(
  proposals: Map<string, Proposal>,
  entry: Omit<Proposal, "expires">,
) {
  const proposal = crypto.randomUUID();
  for (const [id, p] of proposals)
    if (p.expires < Date.now() || proposals.size >= 6) proposals.delete(id);

  proposals.set(proposal, { ...entry, expires: Date.now() + 300000 });
  return proposal;
}
export function currentProposal(
  proposals: Map<string, Proposal>,
  key: string,
  w: string,
  version: number,
) {
  const proposal = proposals.get(key);
  if (
    !proposal ||
    proposal.w !== w ||
    proposal.plan.version !== version ||
    proposal.expires < Date.now()
  )
    throw Error("Preview expired or workspace changed. Preview again.");
  return proposal;
}
