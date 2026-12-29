import type { RegistryList, Registry } from "../../../common/api/packages";
import { useEffect, useState } from "react";
import type { Workspace } from "../../../common/api/workspaces";
import type {
  PackageRequest,
  PackageVersions,
  PackageFile,
  PackageState,
  PackageManifest,
  PackagePreview,
  RegistryMatch,
} from "../../../common/api/packages";
import { api } from "./api";
import { desktop } from "./platform";
import { packageBudget, setPackageBudget, trimPackages } from "./sync-packages";
import { tr, formatNumber } from "./i18n";

export function Packages({
  workspaces,
  initial,
}: {
  workspaces: Workspace[];
  initial: string | undefined;
}) {
  const [workspace, select] = useState(
    workspaces.find((w) => w.id === initial)?.id ?? workspaces[0]?.id ?? "",
  );
  return (
    <>
      <label className="setting-row">
        {tr("Workspace")}
        <select
          value={workspace}
          onChange={(e) => {
            select(e.target.value);
          }}
        >
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name} · @{w.owner.username}
            </option>
          ))}
        </select>
      </label>
      {workspace && <Manager key={workspace} workspace={workspace} />}
    </>
  );
}
function bytes(n: number) {
  return formatNumber(n) + " B";
}
function Manager({ workspace }: { workspace: string }) {
  const [sources, setSources] = useState<RegistryList>(),
    [global, setGlobal] = useState(false);
  const [current, show] = useState<PackageState>();
  const [preview, review] = useState<PackagePreview>();
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  const [query, search] = useState("");
  const [matches, results] = useState<RegistryMatch[]>([]);
  const [versions, offer] = useState<PackageVersions>();
  const [version, choose] = useState("");
  const [revision, restore] = useState("");
  const [budget, limit] = useState(packageBudget);
  const [stored, usage] = useState(0);
  const path = "/workspaces/" + workspace + "/rest/packages";
  function request<T>(body: PackageRequest) {
    return api<T>(path, body);
  }
  function run(action: () => Promise<void>) {
    wait(true);
    report("");
    void action()
      .catch((e: unknown) => {
        report(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        wait(false);
      });
  }
  useEffect(() => {
    const controller = new AbortController();
    void api<PackageState>(path, { action: "list" }, "POST", controller.signal)
      .then(show)
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          report(error instanceof Error ? error.message : String(error));
      });
    void trimPackages()
      .then((n) => {
        usage(n);
        limit(packageBudget());
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
    };
  }, [path]);
  if (!current) return <p role="status">{message || "…"}</p>;
  const { manifest, bundles, lock } = current;
  const base = current.revision;
  function prepare(next: PackageManifest) {
    review(undefined);
    run(async () => {
      review(
        await request<PackagePreview>({
          action: "preview",
          revision: base,
          manifest: next,
        }),
      );
    });
  }
  function registries(all: boolean, source?: Registry, remove = false) {
    run(async () => {
      setSources(
        await request<RegistryList>({
          action: "registries",
          global: all,
          ...(source ? { source, remove } : {}),
        }),
      );
      setGlobal(all);
    });
  }
  function lookup(name: string) {
    offer(undefined);
    search(name);
    results([]);
    run(async () => {
      const data = await request<PackageVersions>({ action: "versions", name });
      offer(data);
      choose(manifest[name]?.version ?? data.latest);
    });
  }
  function publish(action: PackageRequest) {
    run(async () => {
      show(await request<PackageState>(action));
      restore("");
      review(undefined);
      search("");
      offer(undefined);
      results([]);
    });
  }
  function saveFile() {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify({ manifest, lock }, null, 2)], {
        type: "application/json",
      }),
    );
    link.download = "tgam-packages.json";
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 1000);
  }
  return (
    <fieldset disabled={busy} className="package-manager">
      <details
        onToggle={(e) => {
          if (e.currentTarget.open) registries(false);
        }}
      >
        <summary>{tr("npm registries")}</summary>
        {sources && (
          <>
            {sources.global && (
              <label>
                <input
                  type="checkbox"
                  checked={global}
                  onChange={(e) => {
                    registries(e.target.checked);
                  }}
                />
                {tr("All workspaces")}
              </label>
            )}
            {sources.sources.map((r) => (
              <div key={r.scope}>
                {r.scope} · {r.url}{" "}
                {(global ? sources.global : sources.workspace) && (
                  <button
                    onClick={() => {
                      registries(global, r, true);
                    }}
                  >
                    {tr("Remove")}
                  </button>
                )}
              </div>
            ))}
            {(global ? sources.global : sources.workspace) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  registries(global, {
                    scope: d.get("scope") as string,
                    url: d.get("url") as string,
                    token: d.get("token") as string,
                  });
                  e.currentTarget.reset();
                }}
              >
                <input
                  name="scope"
                  required
                  placeholder={"@scope"}
                  aria-label={tr("Package scope")}
                />
                <input
                  name="url"
                  required
                  type="url"
                  placeholder={"https://"}
                  aria-label={tr("Registry URL")}
                />
                <input
                  name="token"
                  type="password"
                  placeholder={"Bearer"}
                  autoComplete="off"
                  aria-label={tr("Token")}
                />
                <button>{tr("Save")}</button>
              </form>
            )}
          </>
        )}
      </details>
      <p>{tr("Package changes apply to this workspace immediately.")}</p>
      <p>
        {tr(
          "Use synchronous JavaScript packages with JSON arguments and results.",
        )}
      </p>
      <div className="line">
        <input
          aria-label={tr("Package name")}
          value={query}
          onChange={(e) => {
            search(e.target.value);
            offer(undefined);
            results([]);
          }}
        />
        <button
          disabled={!query.trim()}
          onClick={() => {
            run(async () => {
              results(
                await request<RegistryMatch[]>({ action: "search", query }),
              );
            });
          }}
        >
          {tr("Search npm")}
        </button>
        <button
          disabled={!query.trim()}
          onClick={() => {
            lookup(query.trim());
          }}
        >
          {tr("Package versions")}
        </button>
      </div>
      {matches.map((m) => (
        <button
          key={m.name}
          onClick={() => {
            lookup(m.name);
          }}
        >
          {m.name}@{m.version}
        </button>
      ))}
      {versions && (
        <div className="line">
          <select
            aria-label={tr("Version")}
            value={version}
            onChange={(e) => {
              choose(e.target.value);
            }}
          >
            {versions.versions.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <button
            disabled={!version}
            onClick={() => {
              prepare({
                ...manifest,
                [query]: { version, locked: manifest[query]?.locked ?? false },
              });
            }}
          >
            {Object.hasOwn(manifest, query) ? tr("Update") : tr("Add")}
          </button>
        </div>
      )}
      <h3>
        {tr("Direct dependencies")}
        <small>#{base}</small>
      </h3>
      {Object.entries(manifest).map(([name, spec]) => (
        <div key={name}>
          <div className="line">
            <button
              onClick={() => {
                lookup(name);
              }}
            >
              {name}@{spec.version}
            </button>
            <small>{bytes(bundles[name]?.bytes ?? 0)}</small>
            <label>
              <input
                type="checkbox"
                checked={spec.locked}
                onChange={(e) => {
                  prepare({
                    ...manifest,
                    [name]: { ...spec, locked: e.target.checked },
                  });
                }}
              />
              {tr("Lock version")}
            </label>
            <button
              onClick={() => {
                prepare(
                  Object.fromEntries(
                    Object.entries(manifest).filter(([key]) => key !== name),
                  ),
                );
              }}
            >
              {tr("Remove")}
            </button>
          </div>
          <small>{current.usedBy[name]?.join(", ")}</small>
        </div>
      ))}
      <div className="line">
        <button
          disabled={!Object.values(manifest).some((spec) => !spec.locked)}
          onClick={() => {
            run(async () => {
              const next = { ...manifest };
              for (const [name, spec] of Object.entries(manifest)) {
                if (!spec.locked)
                  next[name] = {
                    ...spec,
                    version: (
                      await request<PackageVersions>({
                        action: "versions",
                        name,
                      })
                    ).latest,
                  };
              }
              review(
                await request<PackagePreview>({
                  action: "preview",
                  revision: base,
                  manifest: next,
                }),
              );
            });
          }}
        >
          {tr("Update unlocked")}
        </button>
        <details>
          <summary>
            {tr("Locked dependencies")} ({Object.keys(lock).length})
          </summary>
          {Object.entries(lock).map(([name, spec]) => (
            <div key={name}>
              {name} · {bytes(spec.bytes)}
              <small> {Object.values(spec.dependencies).join(", ")}</small>
            </div>
          ))}
        </details>
      </div>
      {busy && <p role="status">…</p>}
      {message && <p role="alert">{message}</p>}
      {preview && (
        <section>
          <h3>{tr("Package preview")}</h3>
          {Array.from(
            new Set([
              ...Object.keys(manifest),
              ...Object.keys(preview.manifest),
            ]),
          ).map((name) => (
            <div key={name}>
              {name} · {manifest[name]?.version ?? "—"} →{" "}
              {preview.manifest[name]?.version ?? "—"}{" "}
              {preview.manifest[name]?.locked ? tr("Lock version") : ""} ·{" "}
              {bytes(preview.bundles[name]?.bytes ?? 0)}
            </div>
          ))}
          {Object.keys(lock)
            .filter((name) => !preview.lock[name])
            .map((name) => (
              <div key={name}>− {name}</div>
            ))}
          {Object.keys(preview.lock)
            .filter((name) => !lock[name])
            .map((name) => (
              <div key={name}>+ {name}</div>
            ))}
          <button
            onClick={() => {
              publish({
                action: "activate",
                revision: base,
                token: preview.token,
              });
            }}
          >
            {tr("Apply")}
          </button>
          <button
            onClick={() => {
              review(undefined);
            }}
          >
            {tr("Cancel")}
          </button>
        </section>
      )}
      <div className="line">
        <label>
          {tr("Import manifest and lockfile")}
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              run(async () => {
                const imported = JSON.parse(
                  await file.text(),
                ) as Partial<PackageFile>;
                if (!imported.lock || !imported.manifest)
                  throw Error(tr("Import manifest and lockfile"));
                review(
                  await request<PackagePreview>({
                    action: "preview",
                    revision: base,
                    manifest: imported.manifest,
                    lock: imported.lock,
                  }),
                );
              });
            }}
          />
        </label>
        <button onClick={saveFile}>{tr("Export manifest and lockfile")}</button>
      </div>
      <div className="line">
        <select
          aria-label={tr("Revision history")}
          value={revision}
          onChange={(e) => {
            restore(e.target.value);
          }}
        >
          <option value="">{tr("Revision history")}</option>
          {current.revisions
            .filter((id) => id !== base)
            .map((id) => (
              <option key={id} value={id}>
                #{id}
              </option>
            ))}
        </select>
        <button
          disabled={!revision}
          onClick={() => {
            publish({ action: "restore", revision: base, source: revision });
          }}
        >
          {tr("Restore revision")}
        </button>
      </div>
      {desktop && (
        <div className="line">
          <label>
            {tr("Package cache (MiB)")}{" "}
            <input
              type="number"
              min={0}
              max={1024}
              value={budget}
              onChange={(e) => {
                limit(Number(e.target.value));
              }}
            />
          </label>
          <button
            onClick={() => {
              run(async () => {
                usage(await setPackageBudget(budget));
              });
            }}
          >
            {tr("Apply")}
          </button>
          <small>
            {tr("Downloaded bundles")} · {bytes(stored)}
          </small>
        </div>
      )}
    </fieldset>
  );
}
