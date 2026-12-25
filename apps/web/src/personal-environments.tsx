import { tr, labelText, formatMessage } from "./i18n";
import { account } from "./account-preferences";
import { decide } from "./feedback";
import { useState } from "react";
import type { Entry } from "../../../common/api/rest";
import type {
  PersonalEnvironmentSelection,
  PersonalRef,
  PublishEnvironment,
  ReassignEnvironments,
  UnassignedEnvironment,
} from "../../../common/api/environments";
import { pathName, type Client } from "./client";
import { Destination } from "./editor";
import { Icon } from "./icons";

export function Publish({ c, item }: { c: Client; item: Entry }) {
  const [name, setName] = useState(item.name);
  const [parent, setParent] = useState(item.parent);
  const [include, choose] = useState<string[]>([]);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const keys = item.settings.variables.map((v) => v.key);
  function submit() {
    const input: PublishEnvironment = {
      id: item.id,
      revision: item.revision,
      parent,
      name,
      include,
      keep,
    };
    setBusy(true);
    c.run(async () => {
      try {
        if (
          keep &&
          account.warnPublish &&
          !(await decide({
            title: tr("Publish this personal environment?"),
            message: name,
            groups: [
              { title: "Values shared with the workspace", items: include },
            ],
            accept: tr("Publish"),
            optOut: "warnPublish",
          }))
        )
          return;
        if (
          !keep &&
          !(await decide({
            title: tr("Publish and delete the personal copy?"),
            message:
              tr("This removes") +
              " " +
              item.name +
              " " +
              tr("and its personal overrides and saved grants."),
            accept: tr("Publish and delete"),
            groups: [
              {
                title: "Values that will be lost",
                items: keys.filter((k) => !include.includes(k)),
              },
            ],
          }))
        )
          return;
        await c.call("/personal-environments/publish", input);
        c.show(null);
        if (!keep)
          for (const tab of [...c.tabs])
            if (tab.item.id === item.id) c.drop(tab);
        await c.refresh();
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <div className="environment-action">
      <h2>{tr("Publish to workspace")}</h2>

      <label>
        {tr("Name")}
        <input
          value={name}
          maxLength={150}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      <label>
        {tr("Location")}
        <Destination
          entries={c.library.entries}
          item={item}
          value={parent}
          change={setParent}
        />
      </label>
      {!!keys.length && (
        <div className="environment-list">
          <label className="bulk">
            <input
              type="checkbox"
              checked={include.length === keys.length}
              onChange={(e) => {
                choose(e.target.checked ? keys : []);
              }}
            />
            {tr("Publish all values (names are always shared)")}
          </label>
          {keys.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={include.includes(k)}
                onChange={(e) => {
                  choose(
                    e.target.checked
                      ? [...include, k]
                      : include.filter((x) => x !== k),
                  );
                }}
              />
              {k}
            </label>
          ))}
        </div>
      )}
      <label className="keep">
        <input
          type="checkbox"
          checked={keep}
          onChange={(e) => {
            setKeep(e.target.checked);
          }}
        />
        {tr("Keep personal environment")}
      </label>

      <footer>
        <button
          disabled={busy}
          onClick={() => {
            c.show(null);
          }}
        >
          {tr("Cancel")}
        </button>
        <button
          className="primary"
          disabled={busy || !name.trim()}
          onClick={submit}
        >
          {keep ? tr("Publish") : tr("Publish and delete personal copy")}
        </button>
      </footer>
    </div>
  );
}

export function DeleteUnassigned({
  c,
  items,
}: {
  c: Client;
  items: UnassignedEnvironment[];
}) {
  const [busy, setBusy] = useState(false);
  const count = items.length;
  function submit() {
    const prompt = c.prompt;
    const input: PersonalEnvironmentSelection = {
      items: items.map(({ id, revision }) => ({ id, revision })),
    };
    setBusy(true);
    c.run(async () => {
      try {
        await c.call("/personal-environments/delete-unassigned", input);
        if (c.prompt === prompt) c.show(null);
        await c.refresh();
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <div className="environment-action">
      <h2>
        {tr("Delete") + " "}
        {count}
        {" " + tr("personal") + " "}
        {count === 1 ? tr("environment") : tr("environments")}?
      </h2>
      <ul className="environment-list delete-list">
        {items.map((item) => (
          <li key={item.id}>
            <strong>{item.name}</strong>
            <small>{item.formerPath}</small>
          </li>
        ))}
      </ul>
      <p className="note">
        {tr("Includes all values, overrides and saved grants.")}
      </p>

      <footer>
        <button
          disabled={busy}
          onClick={() => {
            c.show(null);
          }}
        >
          {tr("Cancel")}
        </button>
        <button disabled={busy} className="destroy" onClick={submit}>
          {tr("Delete permanently")}
        </button>
      </footer>
    </div>
  );
}

export function Unassigned({ c }: { c: Client }) {
  const items = c.library.unassigned ?? [];
  const groups = new Map<string, UnassignedEnvironment[]>();
  for (const item of items) {
    const list = groups.get(item.formerPath) ?? [];
    list.push(item);
    groups.set(item.formerPath, list);
  }
  const [ids, setIds] = useState<string[]>([]);
  const selected = items.filter((i) => ids.includes(i.id));
  const [scope, setScope] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{
    refs: PersonalRef[];
    message: string;
  } | null>(null);
  function toggle(group: string[], checked: boolean) {
    const next = new Set(ids);
    for (const id of group)
      if (checked) next.add(id);
      else next.delete(id);
    setIds([...next]);
  }
  function move(undo: boolean) {
    const input: ReassignEnvironments = {
      items: undo
        ? (last?.refs ?? [])
        : selected.map(({ id, revision }) => ({ id, revision })),
      scope: undo ? null : scope,
    };
    const dest =
      scope === c.workspace
        ? tr("Workspace")
        : pathName(c.library.entries, scope);
    const message = formatMessage("{count} moved to {destination}", {
      count: input.items.length,
      destination: dest,
    });

    setBusy(true);
    c.run(async () => {
      try {
        const refs = await c.call<PersonalRef[]>(
          "/personal-environments/reassign",
          input,
        );
        setLast(undo ? null : { refs, message });
        setIds(undo ? refs.map((r) => r.id) : []);
        setScope("");
        await c.refresh();
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <div className="overview environment-action" hidden={!c.unassignedOpen}>
      <div className="detail">
        <h2>{tr("Unassigned environments")}</h2>
        {!items.length && <p>{tr("No unassigned environments.")}</p>}
        {last && (
          <div className="line" role="status">
            <Icon name="check" />
            {labelText(last.message)}
            <button
              className="mini"
              disabled={busy}
              onClick={() => {
                move(true);
              }}
            >
              {tr("Undo")}
            </button>
          </div>
        )}
        {!!items.length && (
          <>
            <div className="environment-list">
              {[...groups].map(([path, group]) => {
                const count = group.filter((i) => ids.includes(i.id)).length;
                return (
                  <div key={path}>
                    <label className="bulk">
                      <input
                        type="checkbox"
                        ref={(el) => {
                          if (el)
                            el.indeterminate =
                              count > 0 && count < group.length;
                        }}
                        checked={count === group.length}
                        onChange={(e) => {
                          toggle(
                            group.map((i) => i.id),
                            e.target.checked,
                          );
                        }}
                      />
                      <Icon name="folder" />
                      {tr("Previously in") + " "}
                      {path}
                    </label>
                    {group.map((i) => (
                      <label key={i.id}>
                        <input
                          type="checkbox"
                          checked={ids.includes(i.id)}
                          onChange={(e) => {
                            toggle([i.id], e.target.checked);
                          }}
                        />
                        <Icon name="key" />
                        {i.name}
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
            <label>
              {tr("New location")}
              <select
                value={scope}
                onChange={(e) => {
                  setScope(e.target.value);
                }}
              >
                <option value="">{tr("Choose a location…")}</option>
                <option value={c.workspace}>{tr("Workspace")}</option>
                {c.library.entries
                  .filter((e) => e.kind === "collection" || e.kind === "folder")
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {pathName(c.library.entries, e.id)}
                    </option>
                  ))}
              </select>
            </label>
            <footer>
              <button
                className="danger"
                disabled={!selected.length || busy}
                onClick={() => {
                  c.show({ type: "delete-unassigned", items: selected });
                }}
              >
                {tr("Delete selected…")}
              </button>

              <button
                className="primary"
                disabled={!selected.length || !scope || busy}
                onClick={() => {
                  move(false);
                }}
              >
                {tr("Reassign") + " "}
                {selected.length || ""}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
