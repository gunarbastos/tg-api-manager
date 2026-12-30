import { useRef } from "react";
import type { ScriptResult } from "../../../common/api/script-results";
import type { Report } from "../../../common/api/scripts";
import handlebars from "handlebars/dist/handlebars.min.js?raw";
import { domains } from "./edit/remote";
import { desktop, local, platform, prefix } from "./platform";
import { tr } from "./i18n";

const modes = ["Block", "Selected domains", "Unrestricted"] as const;
interface Policy {
  mode: (typeof modes)[number];
  hosts: string;
}
const policyKey = () =>
  "tgam.visualizer." + platform.server + "." + platform.user;
export function readPolicy(): Policy {
  try {
    const saved = JSON.parse(
      localStorage.getItem(policyKey()) ?? "null",
    ) as Partial<Policy> | null;
    if (
      saved?.mode &&
      modes.includes(saved.mode) &&
      typeof saved.hosts === "string"
    )
      return { mode: saved.mode, hosts: saved.hosts };
  } catch {
    /* The secure default also applies when storage is disabled. */
  }
  return { mode: "Block", hosts: "" };
}
export async function savePolicy(policy: Policy) {
  if (desktop) await local("policy-write", policy);
  localStorage.setItem(policyKey(), JSON.stringify(policy));
}
export function VisualizationSettings({
  value,
  set,
}: {
  value: Policy;
  set: (v: Policy) => void;
}) {
  return (
    <section>
      <h3>
        {tr("Visualization resources")} <small>{tr("This device")}</small>
      </h3>
      <label className="setting-row">
        {tr("External resources")}
        <select
          value={value.mode}
          onChange={(e) => {
            set({ ...value, mode: e.target.value as Policy["mode"] });
          }}
        >
          {modes.map((mode) => (
            <option key={mode} value={mode}>
              {tr(mode)}
            </option>
          ))}
        </select>
      </label>
      {value.mode === "Selected domains" && (
        <label className="setting-row">
          {tr("Selected domains")}
          <input
            value={value.hosts}
            onChange={(e) => {
              set({ ...value, hosts: e.target.value });
            }}
            placeholder={tr("cdn.example.org")}
          />
        </label>
      )}
      {value.mode !== "Block" && (
        <p>
          {tr("External scripts can read and share the visualization data.")}
        </p>
      )}
    </section>
  );
}
function resources({ mode, hosts }: Policy) {
  if (mode === "Unrestricted") return "https: http:";
  if (mode === "Block") return "";
  return (domains(hosts) ?? [])
    .flatMap((name) => ["https://" + name + ":*", "http://" + name + ":*"])
    .join(" ");
}
type Visualization = Extract<ScriptResult, { type: "visualize" }>;
function documentFor(view: Visualization) {
  const allowed = resources(readPolicy());
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval' " + allowed,
    "style-src 'unsafe-inline' " + allowed,
    "img-src data: blob: " + allowed,
    "font-src data: " + allowed,
    "media-src blob: data: " + allowed,
    "connect-src " + (allowed || "'none'"),
  ].join("; ");
  // Handlebars compiles only inside the sandbox. Both inputs stay inert until
  // the inner document's CSP and sandbox flags are in effect.
  const input = JSON.stringify(view).replaceAll("<", "\\u003c");
  return (
    '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><body><script>' +
    handlebars.replaceAll(/<\/script/gi, "<\\/script") +
    "\n;(()=>{try{const payload=JSON.parse(" +
    JSON.stringify(input) +
    "); window.data=payload.data; document.write(Handlebars.compile(payload.template)(window.data));}catch(error){document.body.textContent=String(error)}})();</script>"
  );
}
function Frame({ view, name }: { view: Visualization; name: string }) {
  const ready = useRef(false);
  return (
    <iframe
      title={name}
      className="script-visualization"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      src={
        desktop
          ? location.protocol === "http:"
            ? "http://tgvisualizer.localhost/"
            : "tgvisualizer://localhost/"
          : prefix + "/visualizer.html"
      }
      onLoad={(e) => {
        if (ready.current) return;
        ready.current = true;
        e.currentTarget.contentWindow?.postMessage(documentFor(view), "*");
      }}
    />
  );
}
export function visualizations(report?: Report) {
  return (
    report?.events.flatMap((e) =>
      e.result?.type === "visualize"
        ? [
            {
              view: e.result,
              name: e.message,
              source: e.source,
              phase: e.phase,
              attempt: e.attempt,
            },
          ]
        : [],
    ) ?? []
  );
}
export function Visualizations({
  entries,
}: {
  entries: ReturnType<typeof visualizations>;
}) {
  return (
    <div className="script-visualizations">
      {entries.map(({ name, view, source, phase, attempt }, i) => (
        <section key={i}>
          <strong>{name}</strong> · {source} ·{" "}
          {phase === "pre" ? tr("Pre") : tr("Post")} · {tr("Attempt")} {attempt}
          <Frame view={view} name={name} />
        </section>
      ))}
    </div>
  );
}
