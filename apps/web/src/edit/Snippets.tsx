import { useEffect, useState } from "react";
import type { Phase } from "../../../../common/api/rest";
import type {
  ScriptSnippet,
  SnippetCommand,
} from "../../../../common/api/snippets";
import { Modal } from "../controls";
import { tr } from "../i18n";
import type { Client } from "../client";
import { snippet } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

export function Snippets({
  client,
  phase,
  editor,
}: {
  client: Client;
  phase: Phase;
  editor: { current: EditorView | null };
}) {
  const [open, show] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          show(true);
        }}
      >
        {tr("Snippets")}
      </button>
    );
  return (
    <Manager
      client={client}
      phase={phase}
      close={() => {
        show(false);
      }}
      insert={(source) => {
        const view = editor.current;
        if (!view || view.state.readOnly) return;
        const { from, to } = view.state.selection.main;
        snippet(source)(view, null, from, to);
        show(false);
        requestAnimationFrame(() => {
          view.focus();
        });
      }}
    />
  );
}
function Manager({
  client,
  phase,
  insert,
  close,
}: {
  client: Client;
  phase: Phase;
  insert: (text: string) => void;
  close: () => void;
}) {
  const blank: ScriptSnippet = {
    id: "",
    revision: 0,
    name: "",
    phase,
    source: "",
    shared: false,
  };
  const [rows, loaded] = useState<ScriptSnippet[]>([]);
  const [draft, set] = useState(blank);
  const [q, search] = useState("");
  const [busy, wait] = useState(true);
  const [remove, ask] = useState(false);
  const act = (cmd: SnippetCommand) => {
    wait(true);
    client.run(async () => {
      try {
        const list = await client.call<ScriptSnippet[]>("/snippets", cmd);
        loaded(list);
        if (cmd.action !== "list")
          set(
            cmd.action === "save"
              ? (list.find(
                  (s) =>
                    s.name === draft.name.trim() && s.shared === draft.shared,
                ) ?? blank)
              : blank,
          );
      } finally {
        wait(false);
        ask(false);
      }
    });
  };
  useEffect(() => {
    client.run(async () => {
      try {
        loaded(
          await client.call<ScriptSnippet[]>("/snippets", { action: "list" }),
        );
      } finally {
        wait(false);
      }
    });
  }, [client]);
  const phases = {
    pre: tr("Pre-request"),
    transmit: tr("Pre-transmission"),
    post: tr("Post-response"),
    both: tr("Both"),
  };
  return (
    <Modal close={close}>
      <h2>{tr("Snippets")}</h2>
      <div className="snippet-manager">
        <div>
          <input
            type="search"
            placeholder={tr("Search snippets")}
            value={q}
            onChange={(e) => {
              search(e.target.value);
            }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              set(blank);
              ask(false);
            }}
          >
            {tr("New")}
          </button>
          {rows
            .filter((r) =>
              (r.name + " " + r.source).toLowerCase().includes(q.toLowerCase()),
            )
            .map((r) => (
              <button
                type="button"
                disabled={busy}
                aria-pressed={draft.id === r.id}
                key={r.id}
                onClick={() => {
                  set(r);
                  ask(false);
                }}
              >
                {r.name}
                <small>
                  {r.shared ? tr("Shared") : tr("Personal")} · {phases[r.phase]}
                </small>
              </button>
            ))}
        </div>
        <fieldset disabled={busy}>
          <label>
            {tr("Name")}
            <input
              value={draft.name}
              maxLength={128}
              onChange={(e) => {
                set({ ...draft, name: e.target.value });
              }}
            />
          </label>
          <select
            aria-label={tr("Phase")}
            value={draft.phase}
            onChange={(e) => {
              set({
                ...draft,
                phase: e.target.value as ScriptSnippet["phase"],
              });
            }}
          >
            {(["pre", "post", "both"] as const).map((k) => (
              <option key={k} value={k}>
                {phases[k]}
              </option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              disabled={!!draft.id}
              checked={draft.shared}
              onChange={(e) => {
                set({ ...draft, shared: e.target.checked });
              }}
            />
            {tr("Shared")}
          </label>
          <textarea
            aria-label={tr("Source")}
            spellCheck={false}
            maxLength={131072}
            value={draft.source}
            onChange={(e) => {
              set({ ...draft, source: e.target.value });
            }}
          />
          <small>
            {tr("Editable placeholders")} <code>{"$" + "{1:value}"}</code> ·{" "}
            {"Tab"}
          </small>
        </fieldset>
      </div>
      <footer>
        {draft.id && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (remove)
                act({
                  action: "delete",
                  snippet: rows.find((s) => s.id === draft.id) ?? draft,
                });
              else ask(true);
            }}
          >
            {remove ? tr("Delete snippet?") : tr("Delete")}
          </button>
        )}
        <button type="button" onClick={close}>
          {tr("Close")}
        </button>
        <button
          type="button"
          disabled={busy || !draft.name.trim() || !draft.source}
          onClick={() => {
            act({ action: "save", snippet: draft });
          }}
        >
          {tr("Save")}
        </button>
        <button
          type="button"
          className="primary"
          disabled={
            busy ||
            !draft.source ||
            (draft.phase !== "both" && draft.phase !== phase)
          }
          onClick={() => {
            insert(draft.source);
          }}
        >
          {tr("Insert")}
        </button>
      </footer>
    </Modal>
  );
}
