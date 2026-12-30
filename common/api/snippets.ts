import type { Phase } from "./rest.js";
export interface ScriptSnippet {
  id: string;
  revision: number;
  shared: boolean;
  name: string;
  source: string;
  phase: Phase | "both";
}
export type SnippetCommand =
  { action: "list" } | { action: "save" | "delete"; snippet: ScriptSnippet };
