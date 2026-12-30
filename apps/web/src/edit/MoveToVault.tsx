import { useContext, useState } from "react";
import { Scope } from "./journal";
import { Modal } from "../controls";
import { tr, labelText } from "../i18n";
import { errorMessage } from "../platform";
import { lineage, field, type Item } from "../../../../common/api/rest";

type Selection = { text: string; replace: (reference: string) => void };
export function MoveToVault({
  selection,
}: {
  selection: () => Selection | undefined;
}) {
  const scope = useContext(Scope);
  const [literal, move] = useState<Selection>();
  const [destination, choose] = useState("");
  const [name, rename] = useState("");
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  if (!scope || scope.t.historical || scope.t.example || scope.c.automation)
    return null;
  const { c, t } = scope;
  const tree = c.library.entries;
  const parents =
    t.item.parent && tree.some((e) => e.id === t.item.parent)
      ? lineage(tree, t.item.parent)
      : [];
  const env = c.environmentFor(t.item);
  const targets = tree.filter(
    (e) =>
      e.kind === "workspace" ||
      parents.some((p) => p.id === e.id) ||
      (e.kind === "environment" &&
        (!e.parent || parents.some((p) => p.id === e.parent))) ||
      e.id === t.item.id,
  );
  const target = targets.find((e) => e.id === destination);
  const key = name.trim();
  const duplicate = target?.settings.variables.some((v) => v.key === key);
  function close() {
    if (!busy) move(undefined);
  }
  async function save(value: Selection) {
    if (!target || !key || duplicate) return;
    wait(true);
    try {
      if (target.id === t.item.id) {
        if (t.item.settings.variables.some((v) => v.key === key))
          throw Error(tr("Variable already exists"));
        value.replace("{{vault:" + key + "}}");
        c.edit(t, {
          settings: {
            ...t.item.settings,
            variables: [
              ...t.item.settings.variables,
              {
                ...field(key, value.text),
                secure: true,
                secureId: crypto.randomUUID(),
              },
            ],
          },
        });
        move(undefined);
        return;
      }
      const item = await c.call<Item>("/items/" + target.id);
      if (item.settings.variables.some((v) => v.key === key))
        throw Error(tr("Variable already exists"));
      item.settings.variables.push({ ...field(key, value.text), secure: true });
      await c.call(item.personal ? "/personal-environments" : "/items", item);
      value.replace("{{vault:" + key + "}}");
      move(undefined);
      await c.refresh();
    } catch (e) {
      report(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="mini"
        title={tr("Move to Vault")}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        onClick={() => {
          const current = selection();
          if (!current?.text) return;
          report("");
          rename("");
          choose(env ?? t.item.parent ?? targets[0]?.id ?? "");
          move(current);
        }}
      >
        {tr("Move to Vault")}
      </button>
      {literal && (
        <Modal close={close}>
          <h2>{tr("Move to Vault")}</h2>
          <label>
            {tr("Variable name")}
            <input
              maxLength={256}
              value={name}
              onChange={(e) => {
                rename(e.target.value);
              }}
            />
          </label>
          <label>
            {tr("Destination")}
            <select
              value={destination}
              onChange={(e) => {
                choose(e.target.value);
              }}
            >
              {targets.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name} · {e.personal ? tr("Private") : labelText(e.kind)}
                </option>
              ))}
            </select>
          </label>
          {duplicate && <p role="alert">{tr("Variable already exists")}</p>}
          {message && <p role="alert">{message}</p>}
          <footer>
            <button type="button" disabled={busy} onClick={close}>
              {tr("Cancel")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={
                busy || !target || !key || /[{}]/.test(key) || duplicate
              }
              onClick={() => {
                void save(literal);
              }}
            >
              {tr("Move to Vault")}
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
