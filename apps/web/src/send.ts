import { tr, formatMessage } from "./i18n";
import { decide, toast } from "./feedback";
import {
  available,
  environmentContext,
  type Choices,
} from "../../../common/api/environments";
import { jsonComments } from "../../../common/api/json";
import { referencedTemporary } from "../../../common/api/prepare";
import type { Client, Tab } from "./client";
import { desktop, RequestError } from "./platform";
import {
  type Result,
  type Execution,
  type Library,
  type TlsSettings,
  tlsPolicy,
  lineage,
  field,
} from "../../../common/api/rest";
import {
  mergeSession,
  scriptChain,
  type Program,
  type PhaseInput,
  type Outcome,
  type Report,
  type TransferFailure,
} from "../../../common/api/scripts";
import type { Confirmation } from "../../../common/api/oauth";

type Failure = { transport: string; elapsed: number };
function failure(r: Failure): TransferFailure {
  const message = r.transport;
  const type = /timed out/i.test(message)
    ? "timeout"
    : /certificate|ssl/i.test(message) && !/check the server/i.test(message)
      ? "tls"
      : /ENOTFOUND|EAI_AGAIN|DNS|resolve/i.test(message)
        ? "dns"
        : /redirect/i.test(message)
          ? "redirect"
          : /exceeds/i.test(message)
            ? "limit"
            : /blocked|prohibited/i.test(message)
              ? "policy"
              : "connection";
  return {
    message,
    type,
    code: /ECONNREFUSED|refused/i.test(message)
      ? "CONNECTION_REFUSED"
      : type.toUpperCase(),
    elapsed: r.elapsed,
  };
}

import { choice, fileSend, InputFailure, Cancelled } from "./files";
export async function send(
  c: Client,
  t: Tab,
  controller: AbortController,
  skip: boolean,
) {
  const id = crypto.randomUUID();
  const files = fileSend(c, t, id, controller.signal);
  try {
    await run(files, id, c, t, controller, skip);
  } finally {
    files.finish();
  }
}
async function run(
  files: ReturnType<typeof fileSend>,
  id: string,
  c: Client,
  t: Tab,
  controller: AbortController,
  skip: boolean,
) {
  const { signal } = controller,
    started = Math.round(performance.now());
  let environment = c.environmentFor(t.item);
  const original = t.item;
  let item = structuredClone(t.item);
  if (t.alternative)
    item.request = {
      ...item.request,
      mode: t.alternative.mode,
      body: t.alternative.body,
      form: t.alternative.form,
      ...(t.alternative.payload ? { payload: t.alternative.payload } : {}),
    };
  t.sent = structuredClone(item);
  if (item.request.mode === "JSON" && item.request.stripComments) {
    const parsed = jsonComments(item.request.body);
    if (parsed.unfinished) {
      const accepted = await choice(
        c,
        t,
        signal,
        "Unclosed JSON block comment. Send the original source including all comments for this Send?",
        "Send original",
      );
      if (!accepted) throw new Cancelled();
    } else item.request.body = parsed.active;
    delete item.request.stripComments;
  }
  if (t.authChoice) item.settings.auth = t.authChoice;
  const initialTimeout = t.timeout,
    initialVerify = t.verify,
    displayedPolicy = c.tls;
  const sessions = c.sessions;
  const now = () => Math.round(performance.now());
  const report: Report = { phase: "Preparing", events: [] };
  // Fetch a single up-to-date snapshot, including personal key metadata, before running shared code.
  const snapshot = await c.call<
    Library & { tls: TlsSettings; choices?: Choices }
  >("?settings=1", undefined, "GET", signal);
  signal.throwIfAborted();
  const selected = environmentContext(
    snapshot.entries,
    c.workspace,
    snapshot.choices ?? {},
    item.parent,
  ).environment;
  if (!c.automation && selected !== environment) {
    const next = snapshot.entries.find((e) => e.id === selected);
    if (!next)
      throw new RequestError(
        409,
        "Choose an available environment before sending.",
      );
    const prior =
      c.library.entries.find((e) => e.id === environment)?.name ??
      "No environment";
    if (
      !(await decide({
        title: tr("Environment changed"),
        message: formatMessage("The selection changed from {old} to {next}.", {
          old: prior,
          next: next.name,
        }),
        accept: formatMessage("Send using {name}", { name: next.name }),
        cancel: tr("Abort"),
        signal,
      }))
    )
      throw new Cancelled();
    await c.refresh();
    signal.throwIfAborted();
    if (
      c.library.version !== snapshot.version ||
      original !== t.item ||
      c.savingSelection ||
      c.environmentFor(t.item) !== selected
    )
      throw new RequestError(
        409,
        "The request or environment changed again. Review it before sending.",
      );
    environment = selected;
    t.sentEnvironment = selected;
  }
  const session = sessions.get(environment) ?? [];
  const env =
    snapshot.entries.find(
      (e) => e.id === environment && e.kind === "environment",
    ) ?? null;
  const root = snapshot.entries.find((e) => e.kind === "workspace");
  if (
    !root ||
    (c.automation && c.automation.version !== snapshot.version) ||
    (!env && environment) ||
    (item.parent && !snapshot.entries.some((e) => e.id === item.parent))
  )
    throw new RequestError(
      409,
      "Request context changed. Review and send again.",
    );
  const parents = [
    { ...root, name: snapshot.workspaceName ?? root.name },
    ...lineage(snapshot.entries, item.parent),
  ];
  if (
    (env && !available(env, parents)) ||
    c.environmentFor(t.item) !== environment
  )
    throw new RequestError(409, "Environment changed. Review and send again.");
  const verify = tlsPolicy(displayedPolicy, parents, initialVerify).verify;
  const program: Program = {
    timezoneOffset: new Date().getTimezoneOffset(),
    uuids: Array.from({ length: 32 }, () => crypto.randomUUID()),
    files: files.metadata,
    id,
    item: { ...item, settings: { ...item.settings, book: {} } },
    location: desktop ? "desktop" : "server",
    parents,
    environment: env?.personal ? null : env,
    timeout: initialTimeout,
    verify,
    session,
    oauth: (snapshot.oauth ?? []).map(({ name, id }) => ({ name, id })),
    personal: [
      ...(env?.personal
        ? env.settings.variables.filter((v) => v.enabled).map((v) => v.key)
        : []),
      ...snapshot.personal
        .filter((p) => !p.environment || p.environment === environment)
        .map((p) => p.key),
    ],
  };
  const authSource = [...parents, item]
    .reverse()
    .find((x) => x.settings.auth.mode !== "Inherit");
  if (authSource?.settings.book?.unsupportedAuth && !t.authChoice)
    throw new InputFailure("Choose temporary authentication.", "Authorization");
  if (t.authChoice) t.sent.settings.auth = t.authChoice;
  const missing =
    !!item.settings.book?.unsupportedBody &&
    !t.alternative &&
    !item.request.body;
  item = { ...item, settings: { ...item.settings } };
  delete item.settings.book;
  const scripted =
    !skip &&
    (["pre", "post"] as const).some((k) =>
      scriptChain([...parents, item], k).some((s) => s.active),
    );
  if (scripted && c.automation && !c.automation.scripts)
    throw Error(
      "Script execution disabled. Explicitly skip scripts or request access.",
    );
  const seconds = snapshot.tls.scriptTimeout ?? 5;
  function update() {
    if (scripted) c.patch(t, { report: { ...report } });
  }
  let cleanup = false;
  async function phase(input: PhaseInput) {
    const key = input.start ? "pre" : "post";
    report.phase = key === "pre" ? "Pre-request" : "Post-response";
    update();
    const time = now();
    try {
      const out = await c.call<Outcome>("/scripts", input, "POST", signal);
      signal.throwIfAborted();
      if (Array.isArray(out.events)) {
        for (const event of out.events) {
          if (
            Object.is(event, null) ||
            typeof event.message !== "string" ||
            typeof event.source !== "string" ||
            event.phase !== key ||
            !["pass", "fail", "log", "warn", "done", "error"].includes(
              event.kind,
            ) ||
            report.events.length >= 3000
          )
            throw new RequestError(400, "Invalid script report.");
          report.events.push(event);
        }
      }
      if (typeof out.failure === "string")
        throw new RequestError(400, out.failure);
      if (
        !Array.isArray(out.events) ||
        !Array.isArray(out.session) ||
        out.session.length > 500 ||
        out.session.some(
          (row) =>
            !Array.isArray(row) ||
            !Object.is(row.length, 2) ||
            typeof row[0] !== "string" ||
            !row[0] ||
            row[0].trim() !== row[0] ||
            row[0].length > 256 ||
            JSON.stringify(row[1]).length > 65536,
        ) ||
        !Array.isArray(out.changes) ||
        out.changes.some(
          (change) =>
            Object.is(change, null) ||
            !(
              parents.some((p) => p.id === change.id) ||
              (env && env.id === change.id)
            ),
        )
      )
        throw new RequestError(400, "Invalid script output.");
      return out;
    } finally {
      report[key] = (report[key] ?? 0) + now() - time;
      update();
    }
  }
  const request: Execution = {
    ...(env?.personal ? { personalRevision: env.revision } : {}),
    transfer: files.transfer,
    item,
    environment,
    timeout: initialTimeout,
    verify,
  };
  try {
    if (scripted) {
      // Hydrate only the isolated script snapshot, never the library cache.
      await Promise.all(
        [...parents, ...(program.environment ? [program.environment] : [])].map(
          async (e) => {
            if (e.settings.variables.some((v) => v.secure))
              e.settings.variables = await c.call(
                "/script-variables",
                { id: e.id, revision: e.revision },
                "POST",
                signal,
              );
          },
        ),
      );
      cleanup = true;
      const pre = await phase({ id, seconds, start: program });
      if (typeof pre.verify !== "boolean" || !Number.isInteger(pre.timeout))
        throw new RequestError(400, "Invalid script settings.");
      request.verify = pre.verify;
      request.timeout = pre.timeout;
      report.verify = pre.verify;
      request.item = {
        ...item,
        request: pre.request,
        settings: { ...item.settings, auth: pre.auth, headers: pre.headers },
      };
      request.script = {
        id,
        hooks: true,
        version: snapshot.version,
        shared: pre.shared,
        temporary: pre.temporary,
        literal: pre.literal,
      };
    } else if (session.length) {
      request.script = {
        id,
        hooks: false,
        version: snapshot.version,
        shared: [...parents, ...(env && !env.personal ? [env] : [])].flatMap(
          (e) => e.settings.variables,
        ),
        temporary: session.map(([k, v]) =>
          field(k, typeof v === "string" ? v : JSON.stringify(v)),
        ),
        literal: false,
      };
    }
    if (missing && request.item.request.mode === "None")
      throw new InputFailure(
        "Choose a temporary body or send without a body.",
        "Body",
      );
    for (let attempt = 1; attempt <= 2; attempt++) {
      signal.throwIfAborted();
      if (request.script) {
        const overlay = request.script;
        overlay.temporary = referencedTemporary(
          request.item,
          overlay.hooks ? [] : parents,
          overlay.literal,
          overlay.temporary,
        );
        if (!overlay.hooks && !overlay.temporary.length) delete request.script;
      }
      report.phase = attempt === 1 ? "Sending" : "Retrying";
      update();
      await files.prepare(request.item.request);
      const execute = async (confirmed?: string) => {
        if (!["GET", "HEAD", "OPTIONS"].includes(request.item.request.method))
          t.delivery = new AbortController();
        try {
          return await c.call<
            | Result
            | Confirmation
            | Failure
            | { destination: string }
            | { review: string; tls: boolean; oauth: boolean }
          >(
            "/execute",
            {
              ...request,
              ...(c.automation
                ? {
                    automation: {
                      origins: c.automation.origins,
                      restricted: c.automation.restricted,
                      insecure: c.automation.insecure,
                      oauth: c.automation.oauth,
                    },
                    expectedVersion: c.automation.version,
                    withoutPersonal: !c.automation.overrides,
                  }
                : {}),
              confirmed,
              transfer:
                desktop || files.transfer.origin
                  ? files.transfer
                  : { id, files: {} },
            },
            "POST",
            signal,
          );
        } finally {
          t.delivery?.abort();
          delete t.delivery;
        }
      };
      let result = await execute();
      let stamp: string | undefined;
      for (let round = 0; round < 5; round++) {
        if ("review" in result) {
          const a = c.automation;
          if (!a || (result.oauth && !a.oauth))
            throw Error("OAuth use is disabled.");
          const target = result.review;
          const remember = a.restricted && !a.origins.includes(target);
          const answer = await a.review(
            "Send " +
              request.item.request.method +
              " to " +
              target +
              (result.tls ? "" : " without TLS verification") +
              "?",
            remember,
          );
          if (!answer) throw Error("Destination rejected.");
          if (remember) a.origins.push(target);
          if (answer === 2) a.trust(target);
          if (!result.tls) a.insecure = target;
          result = await execute(stamp);
          continue;
        }
        if ("destination" in result) {
          await files.destination(result.destination, request.timeout);
          result = await execute(stamp);
          continue;
        }
        if (!("confirm" in result)) break;
        if (stamp)
          throw Error("Destination or token changed. Review and send again.");

        const message = result.confirm;
        const accepted = c.automation
          ? await c.automation.review(message)
          : await new Promise<boolean>((finish) => {
              if (signal.aborted || c.environmentFor(t.item) !== environment) {
                finish(false);
                return;
              }
              signal.addEventListener(
                "abort",
                () => {
                  finish(false);
                },
                { once: true },
              );
              c.patch(t, { confirm: { message, finish } });
            });
        c.patch(t, { confirm: undefined });
        if (!accepted) {
          throw new Cancelled();
        }
        stamp = result.stamp;
        result = await execute(stamp);
        if ("confirm" in result)
          throw new RequestError(
            409,
            "Destination or token changed. Review and send again.",
          );
      }
      signal.throwIfAborted();
      if ("review" in result || "destination" in result || "confirm" in result)
        throw Error("Review destination and send again.");
      report.http = (report.http ?? 0) + result.elapsed;
      const error = "transport" in result ? failure(result) : null;
      const response = "transport" in result ? null : result;
      if (response?.trace) {
        files.trace.push(...response.trace);
        response.trace = files.trace.slice();
      }
      if (response && !scripted) delete response.url;
      c.patch(t, { result: response, failure: error?.message ?? "" });
      if (scripted) {
        // Only the execution host has the original response. Never feed the
        // presentation copy back to a script or upload a desktop response.
        const out = await phase({ id, seconds, end: { error } });
        if (
          !out.verdict ||
          !["success", "failure"].includes(out.verdict.status) ||
          typeof out.verdict.reason !== "string" ||
          out.verdict.reason.length > 4000 ||
          typeof out.retry !== "boolean"
        ) {
          throw new RequestError(400, "Invalid request outcome.");
        }
        if (out.retry) {
          if (
            attempt !== 1 ||
            !request.script?.hooks ||
            !Array.isArray(out.shared) ||
            !Array.isArray(out.temporary)
          )
            throw new RequestError(400, "Invalid script retry.");
          const status = response
            ? "HTTP " + String(response.status)
            : (error?.message ?? "Transport error");
          report.firstAttempt = {
            status,
            elapsed: result.elapsed,
            reason: out.verdict.reason,
          };
          report.events.push({
            phase: "post",
            source: "TGAM",
            kind: "log",
            message: status + " · Retrying once at script request",
          });
          request.script.shared = out.shared;
          request.script.temporary = out.temporary;
          continue;
        }
        report.verdict = out.verdict;
        cleanup = false;
        report.phase = "Applying variables";
        update();
        await c.commit(async () => {
          signal.throwIfAborted();
          if (sessions !== c.sessions)
            throw new RequestError(409, "Session ended.");
          const current = sessions.get(environment) ?? [];
          const next = mergeSession(session, out.session, current);
          if (out.changes.length && c.automation && !c.automation.variables)
            throw Error("Shared variable writes are disabled.");
          if (out.changes.length) {
            await c.call("/variables", out.changes, "POST", signal);
            if (c.automation)
              report.changedVariables = out.changes.map(({ id, key }) => ({
                id,
                key,
              }));
          }
          signal.throwIfAborted();
          sessions.set(environment, next);
        });
        if (out.changes.length)
          void c.refresh().catch(() => {
            if (!c.automation)
              toast(tr("Variables saved. Couldn’t reload them."), {
                label: "Reload",
                run: () => {
                  c.run(() => c.refresh());
                },
              });
          });
      }
      break;
    }
  } catch (err) {
    if (
      !signal.aborted &&
      (report.phase === "Pre-request" ||
        report.phase === "Post-response" ||
        report.phase === "Applying variables" ||
        (err instanceof Error &&
          err.message === "Scripts cannot select local files."))
    ) {
      const reason = err instanceof Error ? err.message : "Execution failed.";
      report.verdict = { status: "failure", reason };
      c.patch(t, { executionFailed: true, report: { ...report } });
    }
    throw err;
  } finally {
    if (cleanup) void c.call("/scripts", { id }).catch(() => undefined);
    report.total = now() - started;
    if (!t.executionFailed)
      report.phase = signal.aborted ? "Cancelled" : "Finished";
    update();
  }
}
