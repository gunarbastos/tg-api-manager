import { lineage, type Entry, type Item } from "./rest.js";

export type Choices = Record<string, string | null>;
export interface EnvironmentSelection {
  scope: string;
  environment: string | null;
  inherit?: boolean;
}

export function scopeOf(item?: Pick<Item, "kind" | "id" | "parent">) {
  if (!item) return null;
  if ((item.kind === "collection" || item.kind === "folder") && item.id)
    return item.id;
  return item.parent;
}

export function available(environment: Entry, ancestors: Pick<Item, "id">[]) {
  return (
    environment.kind === "environment" &&
    (environment.parent === null ||
      ancestors.some((e) => e.id === environment.parent))
  );
}

// A scope with local definitions or an explicit selection owns its selector.
// An ordinary subfolder edits the nearest such ancestor's choice.
export function environmentContext(
  tree: Entry[],
  workspace: string,
  choices: Choices,
  parent: string | null,
  direct = false,
) {
  const chain = lineage(tree, parent).reverse();
  const owners = new Set(
    tree.filter((e) => e.kind === "environment").map((e) => e.parent),
  );
  const scope =
    chain.find(
      (e) => direct || owners.has(e.id) || Object.hasOwn(choices, e.id),
    )?.id ?? workspace;
  const selected = choices[scope];
  const ancestors =
    scope === workspace
      ? []
      : chain.slice(chain.findIndex((e) => e.id === scope));
  const environment =
    tree.find((e) => e.id === selected && available(e, ancestors))?.id ?? null;
  return {
    scope,
    environment,
    ancestors,
    local: owners.has(scope === workspace ? null : scope),
  };
}

export interface PersonalRef {
  id: string;
  revision: number;
}
export interface OverrideChange {
  key: string;
  value: string;
  revision: number;
}
// A reference alone leaves the saved definition and workspace version intact.
type VariableSource = Item | (PersonalRef & { kind?: never });
export type VariableSave = { overrides: OverrideChange[] } &
  // A new environment only gets its own ID when the definition is saved.
  (
    | { environment: VariableSource }
    | { source: VariableSource; target: string | null }
  );
export interface UnassignedEnvironment extends PersonalRef {
  name: string;
  formerPath: string;
}
export interface PersonalEnvironmentSelection {
  items: PersonalRef[];
}
export interface ReassignEnvironments extends PersonalEnvironmentSelection {
  // The workspace UUID denotes the workspace root. Null is reserved for undo.
  scope: string | null;
}
export interface PublishEnvironment extends PersonalRef {
  parent: string | null;
  name: string;
  include: string[];
  keep: boolean;
}
