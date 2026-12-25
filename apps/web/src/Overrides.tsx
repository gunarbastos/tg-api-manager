import { tr } from "./i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Workspace } from "../../../common/api/workspaces";
import type { OAuthStatus } from "../../../common/api/oauth";
import { lineage, tlsPolicy, type Item } from "../../../common/api/rest";
import { Client, pathName } from "./client";
import { Modal } from "./controls";
import { Personal } from "./library";
import { PrivateSettings } from "./oauth";
import { errorMessage, platform } from "./platform";
import { problem } from "./feedback";

export type ResetTLS = { workspace: string; id: string };
type Props = {
  workspaces: Workspace[];
  initial: string | undefined;
  verify: boolean;
  resets: ResetTLS[];
  setResets: (next: ResetTLS[]) => void;
};
export function Overrides(props: Props) {
  const [workspace, select] = useState(
    props.initial ?? props.workspaces[0]?.id ?? "",
  );
  return (
    <section className="workspace-overrides">
      <h3>
        {tr("Workspace") + " "}
        <small>{tr("Only me")}</small>
      </h3>
      {workspace ? (
        <>
          <select
            aria-label={tr("Overrides workspace")}
            value={workspace}
            onChange={(e) => {
              select(e.target.value);
            }}
          >
            {props.workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} · @{w.owner.username}
              </option>
            ))}
          </select>
          <WorkspaceOverrides
            key={workspace}
            workspace={workspace}
            {...props}
          />
        </>
      ) : (
        <small>{tr("No workspaces")}</small>
      )}
    </section>
  );
}
function WorkspaceOverrides({
  workspace,
  verify,
  resets,
  setResets,
}: Props & { workspace: string }) {
  const [c] = useState(() => new Client(workspace, platform.user));
  useSyncExternalStore(c.subscribe, c.snapshot);
  const [failed, fail] = useState(false);
  const [personal, open] = useState<string | null>();
  const [credentials, show] = useState<{
    item: Item;
    environment: string | null;
    status: OAuthStatus;
  }>();
  useEffect(() => {
    let active = true;
    void c.refresh().catch((err: unknown) => {
      if (active) {
        fail(true);
        problem(errorMessage(err));
      }
    });
    return () => {
      active = false;
    };
  }, [c]);
  if (failed) return <p>{tr("Workspace unavailable")}</p>;
  if (c.library.version < 0) return <p>{tr("Loading…")}</p>;
  const { entries } = c.library;
  const pending = new Set(
    resets.filter((r) => r.workspace === workspace).map((r) => r.id),
  );
  const overrides = { ...c.tls.overrides };
  for (const id of pending) Reflect.deleteProperty(overrides, id);
  const path = (id: string | null) =>
    id ? pathName(entries, id) : "All environments";
  function editCredentials(id: string) {
    c.run(async () => {
      await c.refresh();
      const item = await c.call<Item>("/items/" + id);
      const environment = c.environmentFor(item);
      const status = await c.call<OAuthStatus>("/oauth", {
        item,
        environment,
        op: "status",
      });
      show({ item, environment, status });
    });
  }
  const environments = new Set(c.library.personal.map((x) => x.environment));
  return (
    <>
      {entries.map((entry) => {
        const { id } = entry;
        const value = c.tls.overrides[id];
        if (typeof value !== "boolean") return null;
        const inherited = tlsPolicy(
          { verify, overrides },
          entry.parent ? lineage(entries, entry.parent) : [],
        );
        return (
          <div key={id} className="line">
            <span>
              {path(id)}
              <small>
                {tr("TLS ·") + " "}
                {value ? tr("Verify") : tr("Ignore")} →{" "}
                {inherited.verify ? tr("Verify") : tr("Ignore")} (
                {inherited.source})
              </small>
            </span>
            <button
              type="button"
              onClick={() => {
                setResets(
                  pending.has(id)
                    ? resets.filter(
                        (x) => x.workspace !== workspace || x.id !== id,
                      )
                    : [...resets, { workspace, id }],
                );
              }}
            >
              {pending.has(id) ? tr("Undo reset") : tr("Inherit")}
            </button>
          </div>
        );
      })}
      {[...environments].map((env) => (
        <div key={env ?? "all"} className="line">
          <span>
            {path(env)}
            <small>{tr("Personal variables")}</small>
          </span>
          <button
            type="button"
            onClick={() => {
              c.run(async () => {
                await c.refresh();
                open(env);
              });
            }}
          >
            {tr("Open")}
          </button>
        </div>
      ))}
      {!environments.size && (
        <div className="line">
          <span>{tr("Personal variables")}</span>
          <button
            type="button"
            onClick={() => {
              open(null);
            }}
          >
            {tr("Open")}
          </button>
        </div>
      )}
      {entries
        .filter((e) => e.oauthBound)
        .map((e) => (
          <div key={e.id} className="line">
            <span>
              {path(e.id)}
              <small>
                {tr("OAuth credentials ·")}{" "}
                {c.context(e).environment
                  ? path(c.context(e).environment)
                  : tr("No environment")}
              </small>
            </span>
            <button
              type="button"
              onClick={() => {
                editCredentials(e.id);
              }}
            >
              {tr("Open")}
            </button>
          </div>
        ))}
      {personal !== undefined &&
        createPortal(
          <Modal
            close={() => {
              open(undefined);
            }}
          >
            <Personal
              c={c}
              initial={personal}
              close={() => {
                open(undefined);
              }}
            />
          </Modal>,
          document.body,
        )}
      {credentials &&
        createPortal(
          <PrivateSettings
            status={credentials.status}
            close={() => {
              show(undefined);
            }}
            save={async (op) => {
              const { item, environment, status } = credentials;
              try {
                await c.call("/oauth", {
                  ...op,
                  item,
                  environment,
                  stamp: status.stamp,
                });
              } catch (err) {
                problem(errorMessage(err));
              }
            }}
          />,
          document.body,
        )}
    </>
  );
}
