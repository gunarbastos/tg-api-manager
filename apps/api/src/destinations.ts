import { randomUUID, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  DestinationList,
  DestinationPolicy,
  DestinationWarning,
  Entry,
  Execution,
  Field,
} from "../../../common/api/rest.js";
import { conflict, Problem, uuid } from "./library.js";

export async function lists(db: PoolClient, w: string) {
  return (
    await db.query<DestinationList>(
      "SELECT id,name,origins,revision FROM destination_lists WHERE workspace_id=$1 ORDER BY name",
      [w],
    )
  ).rows;
}
export async function saveList(
  db: PoolClient,
  w: string,
  list: DestinationList | undefined,
) {
  if (
    !list ||
    typeof list.name !== "string" ||
    !list.name.trim() ||
    list.name.length > 100 ||
    !Array.isArray(list.origins) ||
    list.origins.length > 100 ||
    list.origins.some((s) => typeof s !== "string" || s.length > 2048)
  )
    throw new Problem("Invalid familiar destinations.");
  const origins = list.origins.map((s) => s.trim()).filter(Boolean);
  for (const raw of origins) {
    const url = URL.parse(raw.replace(/\{\{[^{}]+\}\}/g, "example"));
    if (
      !raw.includes("{{") &&
      (!url ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.pathname !== "/" ||
        url.search ||
        url.hash ||
        url.port === "0")
    )
      throw new Problem("Enter an HTTP or HTTPS origin.");
  }
  const name = list.name.trim();
  if ((await lists(db, w)).some((x) => x.name === name && x.id !== list.id))
    throw new Problem("Choose a different list name.");
  if (!list.id && list.revision === 0)
    await db.query(
      "INSERT INTO destination_lists(workspace_id,id,name,origins) VALUES ($1,$2,$3,$4)",
      [w, randomUUID(), name, JSON.stringify(origins)],
    );
  else if (
    !uuid.test(list.id) ||
    !Number.isInteger(list.revision) ||
    !(
      await db.query(
        "UPDATE destination_lists SET name=$3,origins=$4,revision=revision+1 WHERE workspace_id=$1 AND id=$2 AND revision=$5",
        [w, list.id, name, JSON.stringify(origins), list.revision],
      )
    ).rowCount
  )
    conflict();
}
export function inherited(parents: Entry[]) {
  return parents.findLast(
    (p) =>
      p.settings.familiar !== undefined ||
      p.settings.destinationList !== undefined,
  )?.settings;
}
export function policyOrigins(
  policy: DestinationPolicy | undefined,
  available: DestinationList[],
) {
  if (!policy?.destinationList) return policy?.familiar ?? [];
  const list = available.find((l) => l.id === policy.destinationList);
  if (!list)
    throw new Problem("Destination list unavailable. Review Destinations.");
  return list.origins;
}
export async function warning(
  db: PoolClient,
  w: string,
  user: string,
  version: number,
  request: Execution,
  address: string,
  parents: Entry[],
  used: Set<Field>,
  variables: Map<string, Field>,
  oauth?: {
    plan: { id: string; environment: string | null };
    familiar: string[];
  },
): Promise<DestinationWarning | undefined> {
  const url = URL.parse(address);
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw new Problem("Invalid destination.");
  const origin = url.origin;
  const affected = new Map<string, string>();
  if (oauth?.familiar.length && !oauth.familiar.includes(origin))
    affected.set(
      "oauth:" + oauth.plan.id + ":" + (oauth.plan.environment ?? ""),
      "OAuth 2.0",
    );
  const parent = inherited(parents);
  const available =
    used.size &&
    (parent?.destinationList || [...used].some((v) => v.destinationList))
      ? await lists(db, w)
      : [];
  for (const v of used) {
    const policy = v.destinationList || v.familiar !== undefined ? v : parent;
    const origins = policyOrigins(policy, available).filter((s) => s.trim());
    if (!origins.length) continue;
    const familiar = origins.some((raw) => {
      let budget = 8192;
      const value = raw.trim().replace(/\{\{([^{}]+)\}\}/g, (_, k: string) => {
        const replacement = variables.get(k.trim())?.value;
        if (replacement === undefined || (budget -= replacement.length) < 0)
          throw new Problem("Invalid familiar destinations.");
        return replacement;
      });
      return URL.parse(value)?.origin === origin;
    });
    if (!familiar)
      affected.set(
        "secure:" +
          (v.secureId ?? "staged:" + (request.script?.id ?? "") + ":" + v.key),
        v.key,
      );
  }
  if (!affected.size) return;
  const keys = [...affected.keys()].sort();
  const originKey = createHash("sha256").update(origin).digest("hex");
  const remembered = await db.query<{ credential: string }>(
    "SELECT credential FROM remembered_destinations WHERE workspace_id=$1 AND user_id=$2 AND origin=$3 AND credential=ANY($4::text[])",
    [w, user, originKey, keys],
  );
  for (const row of remembered.rows) affected.delete(row.credential);
  if (!affected.size) return;
  const pending = [...affected.keys()].sort();
  const stamp = createHash("sha256")
    .update(JSON.stringify([w, user, version, origin, pending]))
    .digest("hex");
  const choice = request.destinationChoice;
  const hidden = [...used].some(
    (v) => v.value && origin.toLowerCase().includes(v.value.toLowerCase()),
  );
  const prompt = {
    unfamiliar: true as const,
    stamp,
    confirm:
      "Unfamiliar destination · " +
      (hidden ? "[redacted]" : origin) +
      " · " +
      [...affected.values()].join(", "),
  };
  if (choice?.stamp !== stamp) return prompt;
  if (choice.remember)
    await db.query(
      "INSERT INTO remembered_destinations(workspace_id,user_id,origin,credential) SELECT $1,$2,$3,unnest($4::text[]) ON CONFLICT DO NOTHING",
      [w, user, originKey, pending],
    );
  return oauth ? prompt : undefined;
}
