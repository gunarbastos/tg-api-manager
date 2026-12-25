import type { Diagnostic } from "../../../../common/api/swagger-check";
import type { Unit } from "../../../../common/api/interchange";

type Output = {
  issues: string[];
  issueOwners: Map<string, Set<string>>;
};

// Count each shared finding once for the API and once per affected request.
// Filtering changes only what is displayed, never the export selection.
export function exportWarnings(
  diagnostics: Diagnostic[],
  dismissed: string[],
  output: Output | undefined,
  skipped: Unit[],
  request: string,
) {
  const hidden = new Set(dismissed);
  const counts = new Map<string, number>();
  function add(id: string) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const active = diagnostics.filter(
    (d) =>
      d.severity === "error" ||
      (d.severity === "warning" && !hidden.has(d.key)),
  );
  for (const d of active) for (const id of d.affected) add(id);
  for (const ids of output?.issueOwners.values() ?? [])
    for (const id of ids) add(id);
  for (const item of skipped) add(item.id);
  const issues = output?.issues ?? [];
  return {
    counts,
    total: active.length + issues.length + skipped.length,
    findings: request
      ? diagnostics.filter(
          (d) => d.severity !== "suggestion" && d.affected.includes(request),
        )
      : diagnostics,
    issues: request
      ? issues.filter((issue) => output?.issueOwners.get(issue)?.has(request))
      : issues,
    skipped: request ? skipped.filter((item) => item.id === request) : skipped,
  };
}
