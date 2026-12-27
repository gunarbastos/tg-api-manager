import { useEffect, useState, type ReactNode } from "react";
import type { Client } from "../client";
import { Icon } from "../icons";
import { labelText as l, tr } from "../i18n";
import { desktop } from "../platform";
import {
  templates,
  makeTest,
  fixtures,
  grouped,
  icons,
  samples,
  newStep,
  summary,
  type Test,
  type Source,
  type Family,
  type Profile,
} from "./model";
import { sampleRuns, simulate, suiteRun, type Run } from "./simulation";
import { targets, sourceFor } from "./sources";
import { Designer } from "./Designer";
import { Fields, Group, Select, Types } from "./controls";
import { RunList, Report, Analysis } from "./Reports";
import "./testing.less";

type Page =
  | { kind: "Overview" | "Run history" | "All tests" | "Test suites" }
  | { kind: "New test"; family: Family; source?: Source }
  | { kind: "Edit"; id: number; setup: boolean }
  | { kind: "Report" | "Trends" | "Compare runs"; run: Run };
function Create({
  initial,
  scope,
  tests,
  library,
  add,
  append,
}: {
  initial: Family;
  scope: Source | undefined;
  tests: Test[];
  library: Source[];
  add: (t: Test) => void;
  append: (id: number, source: Source) => void;
}) {
  const [family, setFamily] = useState(initial);
  const [variant, setVariant] = useState<string>(templates[initial][0]);
  const [name, setName] = useState("");
  const [index, pick] = useState(-1);
  const [destination, choose] = useState(0);
  const source = index < 0 ? scope : library[index];
  const proposed = makeTest(
    tests.length,
    family,
    variant,
    name.trim() || (source ? source.name + " · " : "") + l(variant),
    source,
  );
  if (desktop) proposed.host = "Desktop";
  function change(f: Family) {
    setFamily(f);
    setVariant(templates[f][0]);
  }
  return (
    <>
      <h2>{tr("New test")}</h2>
      {scope && (
        <Group>
          <div className="line">
            <strong>{scope.name}</strong>
            <small>
              {l("Saved requests")} · {scope.targets.length}
            </small>
          </div>
          <Fields>
            <label>
              {l("Add to existing test")}
              <select
                value={destination}
                onChange={(e) => {
                  choose(Number(e.target.value));
                }}
              >
                {tests
                  .filter((t) => t.family !== "Test suite")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </label>
            <button
              disabled={!scope.targets.length}
              onClick={() => {
                append(destination, scope);
              }}
            >
              <Icon name="add" />
              {l("Add steps")}
            </button>
          </Fields>
        </Group>
      )}
      <Types select={change} value={family} />
      <Group>
        <Fields>
          <Select
            label="Start with"
            value={variant}
            options={templates[family]}
            onChange={setVariant}
          />
          {family !== "Test suite" && (
            <label>
              {l("Source")}
              <select
                value={index}
                onChange={(e) => {
                  pick(Number(e.target.value));
                }}
              >
                <option value={-1}>
                  {scope?.name ?? l("Suggested requests")}
                </option>
                {library.map((s, i) => (
                  <option key={i} value={i}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </Fields>
        {proposed.steps.length > 0 && (
          <div className="test-actions">
            {proposed.steps.map((s, i) => (
              <small key={i}>
                <b className={s.target.method}>{s.target.method}</b>{" "}
                {s.target.name}
              </small>
            ))}
          </div>
        )}
        <Fields>
          <label>
            {l("Name")}
            <input
              value={name}
              placeholder={proposed.name}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
          </label>
          <button
            className="primary"
            onClick={() => {
              add(proposed);
            }}
          >
            <Icon name="add" />
            {l(family === "Test suite" ? "Create suite" : "Create test")}
          </button>
        </Fields>
      </Group>
    </>
  );
}
function partial(run: Run, fraction: number, reason = ""): Run {
  if (run.parts.length) {
    if (!reason) return run;
    const completed = run.parts.length * fraction;
    const parts = run.parts
      .slice(0, Math.ceil(completed))
      .map((p, i) => partial(p, completed - i, reason));
    return {
      ...run,
      reason,
      parts,
      items: parts.flatMap((p) => p.items),
      seconds: parts.reduce((n, p) => n + p.seconds, 0),
    };
  }
  if (fraction >= 1) return run;
  const iterations = Math.floor(run.iterations * fraction);
  const limit = Math.floor((run.items.at(-1)?.iteration ?? 0) * fraction);
  const items = run.items.filter((a) => a.iteration <= limit);
  return {
    ...run,
    items,
    iterations: items.length ? iterations : 0,
    reason,

    seconds: run.seconds * fraction,
  };
}
export function useTesting(c: Client, username: string) {
  const [tests, setTests] = useState(fixtures);
  const [saved, setSaved] = useState(tests);
  const [runs, setRuns] = useState<Run[]>(() =>
    c.testsOpen ? sampleRuns() : [],
  );
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [page, setPage] = useState<Page>({ kind: "Overview" });
  const [tab, setTab] = useState(c.testsOpen);
  const [live, start] = useState<Run>();
  const [progress, tick] = useState(0);
  const entries = c.library.entries;
  const active = tests.find((t) => page.kind === "Edit" && page.id === t.id);
  const shown = c.testsOpen;
  const recent = runs[0];
  function show(next: Page) {
    if (!runs.length) setRuns(sampleRuns());
    setTab(true);
    setPage(next);
    if (!c.testsOpen) c.showTests();
  }
  function open(id?: string, example?: string) {
    if (!id) {
      show({ kind: "Overview" });
      return;
    }
    const source = sourceFor(entries, id, example, c.workspace);
    show({
      kind: "New test",
      source,
      family: example
        ? "Regression"
        : entries.find((e) => e.id === id)?.kind === "request"
          ? "Request"
          : "Workflow",
    });
  }
  function edit(t: Test, setup = false) {
    show({ kind: "Edit", id: t.id, setup });
  }
  function report(run: Run) {
    show({ kind: "Report", run });
  }
  function update(next: Test) {
    setTests((old) => old.map((t) => (t.id === next.id ? next : t)));
  }
  function run(t: Test, parts?: Test[]) {
    if (live) return;
    const id = (runs[0]?.id ?? 0) + 1;
    const date = new Date().toLocaleString();
    const result =
      t.family === "Test suite"
        ? suiteRun(
            t,
            parts ?? grouped(t, tests).filter((m) => m.family !== "Test suite"),
            id,
            date,
          )
        : simulate(t, id, date);
    start(result);
    tick(0);
    report(result);
  }
  useEffect(() => {
    if (!live) return;
    const begin = performance.now();
    const timer = window.setInterval(() => {
      const fraction = Math.min(1, (performance.now() - begin) / 5500);
      tick(fraction);
      if (fraction === 1) {
        clearInterval(timer);
        setRuns((old) => [live, ...old]);
        start(undefined);
      }
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [live]);
  function stop() {
    if (!live) return;
    const result = partial(live, progress, "Cancelled");
    setRuns((old) => [result, ...old]);
    start(undefined);
    report(result);
  }
  function analysis(kind: "Compare runs" | "Trends", run = recent) {
    if (run) show({ kind, run });
  }
  function button(
    text: string,
    action: () => void,
    icon: Parameters<typeof Icon>[0]["name"],
    pressed = false,
  ) {
    return (
      <button className="tool" onClick={action} aria-pressed={pressed}>
        <Icon name={icon} />
        {text}
      </button>
    );
  }
  const sidebar = (
    <div className="test-sidebar">
      {button(
        l("Overview"),
        () => {
          open();
        },
        "flask",
        page.kind === "Overview",
      )}
      {button(
        l("All tests"),
        () => {
          show({ kind: "All tests" });
        },
        "task",
        page.kind === "All tests",
      )}
      {button(
        l("Test suites"),
        () => {
          show({ kind: "Test suites" });
        },
        "folder",
        page.kind === "Test suites",
      )}
      <small>{l("Reports")}</small>
      {live &&
        button(
          l("Running") + " #" + String(live.id),
          () => {
            report(live);
          },
          "bolt",
        )}
      {button(
        l("Run history"),
        () => {
          show({ kind: "Run history" });
        },
        "history",
        page.kind === "Run history",
      )}
      {button(
        l("Compare runs"),
        () => {
          analysis("Compare runs");
        },
        "copy",
        page.kind === "Compare runs",
      )}
      {button(
        l("Trends"),
        () => {
          analysis("Trends");
        },
        "sliders",
        page.kind === "Trends",
      )}
      <div className="line">
        <small>{tr("Tests")}</small>
        <button
          className="mini"
          aria-label={tr("New test")}
          onClick={() => {
            show({ kind: "New test", family: "Request" });
          }}
        >
          <Icon name="add" />
        </button>
      </div>
      {tests.map((t) => (
        <button
          key={t.id}
          className="tool"
          aria-pressed={t === active}
          onClick={() => {
            edit(t);
          }}
        >
          <Icon name={icons[t.family]} />
          {t.name}
          {saved[t.id] !== t ? " •" : ""}
        </button>
      ))}
    </div>
  );
  function listing(list: Test[]) {
    return (
      <div className="test-list">
        {list.map((t) => (
          <div key={t.id}>
            <button
              className="mini"
              onClick={() => {
                edit(t);
              }}
            >
              <Icon name={icons[t.family]} />
              {t.name}
            </button>
            <small>
              {t.performance
                ? summary(t.profile) + " · " + l(t.input)
                : l(t.variant)}
            </small>
            <button
              onClick={() => {
                edit(t, true);
              }}
            >
              {l("Set up")}
              <Icon name="next" />
            </button>
          </div>
        ))}
      </div>
    );
  }
  function pageView(): ReactNode {
    const requests = targets(entries);
    if (page.kind === "New test") {
      const library: Source[] = [
        ...requests.map((r) => ({ name: r.path, targets: [r] })),
        ...tests
          .filter((t) => t.steps.length)
          .map((t) => ({
            name: l("Test") + " · " + t.name,
            targets: t.steps.map((s) => s.target),
          })),
      ];
      return (
        <Create
          initial={page.family}
          scope={page.source}
          tests={tests}
          library={library}
          add={(t) => {
            setTests([...tests, t]);
            edit(t, t.performance);
          }}
          append={(id, s) => {
            const t = tests[id];
            if (t) {
              update({ ...t, steps: [...t.steps, ...s.targets.map(newStep)] });
              edit(t);
            }
          }}
        />
      );
    }
    if (page.kind === "Run history")
      return (
        <>
          <h2>{l("Run history")}</h2>
          <small>
            {l("One entry per run. Individual sends stay in request history.")}
          </small>
          <RunList runs={runs} open={report} />
        </>
      );
    if (page.kind === "Compare runs" || page.kind === "Trends")
      return (
        <Analysis
          runs={runs}
          initial={page.run}
          trends={page.kind === "Trends"}
          open={report}
        />
      );
    if (page.kind === "Report") {
      const r = page.run,
        running = r === live;
      return (
        <Report
          username={username}
          run={running ? partial(r, progress) : r}
          progress={running ? progress : 1}
          stop={stop}
          busy={!!live}
          repeat={() => {
            run(r.test, r.members);
          }}
          compare={() => {
            analysis("Compare runs", r);
          }}
        />
      );
    }
    if (page.kind === "Edit" && active)
      return (
        <Designer
          test={active}
          tests={tests}
          setup={page.setup}
          requests={[...requests, ...samples]}
          username={username}
          environments={entries
            .filter((e) => e.kind === "environment")
            .map((e) => e.name)}
          running={!!live}
          changed={saved[active.id] !== active}
          change={(patch) => {
            update({ ...active, ...patch });
          }}
          save={() => {
            setSaved((old) => {
              const next = old.slice();
              next[active.id] = active;
              return next;
            });
          }}
          run={() => {
            run(active);
          }}
          profiles={profiles}
          keep={(p) => {
            setProfiles((old) => [
              p,
              ...old.filter((q) => q.preset !== p.preset),
            ]);
          }}
        />
      );
    const suite = page.kind === "Test suites";
    return (
      <>
        <div className="line">
          <h2>{page.kind === "Overview" ? tr("Tests") : l(page.kind)}</h2>
          <button
            className="primary"
            onClick={() => {
              show({
                kind: "New test",
                family: suite ? "Test suite" : "Request",
              });
            }}
          >
            <Icon name="add" />
            {l(suite ? "New suite" : "New test")}
          </button>
        </div>
        {page.kind === "Overview" ? (
          <>
            <Types
              select={(family) => {
                show({ kind: "New test", family });
              }}
            />
            <h3>{l("Performance profiles")}</h3>
            {listing(tests.filter((t) => t.performance))}
            <div className="line">
              <h3>{l("Recent runs")}</h3>
              <button
                className="mini"
                onClick={() => {
                  show({ kind: "Run history" });
                }}
              >
                <Icon name="history" />
                {l("Run history")}
              </button>
            </div>
            <RunList runs={runs.slice(0, 3)} open={report} />
          </>
        ) : (
          listing(tests.filter((t) => !suite || t.family === "Test suite"))
        )}
      </>
    );
  }
  const key =
    page.kind +
    ("run" in page ? String(page.run.id) : active ? String(active.id) : "");
  const panel = shown ? (
    <section className="test-workspace" key={key}>
      <div className="test-note">
        <Icon name="flask" />
        <strong>{tr("Simulation")}</strong>
        {l(
          "No requests sent. Tests and reports stay in memory until you leave this workspace.",
        )}
      </div>
      {pageView()}
    </section>
  ) : null;
  return {
    sidebar,
    panel,
    open,
    tab,
    resume: () => {
      c.showTests();
    },
    close: () => {
      setTab(false);
      if (shown) c.focus(c.active ?? c.tabs.at(-1));
    },
    tabName:
      active?.name ??
      ("run" in page && page.kind === "Report"
        ? "#" + String(page.run.id)
        : l(page.kind)),
    live: !!live,
  };
}
