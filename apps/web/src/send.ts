import { inspectParts } from "../../../common/api/soap-mime";
import { soapFaultReason } from "../../../common/api/soap";
import { account } from "./account-preferences";
import { cookieScope } from "./target-jar";
import { beginConsole } from "./workspace-console";
import { validResult } from "../../../common/api/script-results";
import { tr, formatMessage } from "./i18n";
import { decide, toast } from "./feedback";
import {
  available,
  environmentContext,
  type Choices,
} from "../../../common/api/environments";
import { jsonComments } from "../../../common/api/json";
import { referencedTemporary } from "../../../common/api/prepare";
import { makeTab } from "./request-tab";
import type { Client, Tab } from "./client";
import { scriptAuthCall } from "./script-auth";
import { syncPackages } from "./sync-packages";
import type {
  Nested,
  NestedBatch,
  NestedResult,
} from "../../../common/api/script-nested";
import type { Suspension, Change } from "../../../common/api/scripts";
import { pinExecution, localExecution, RequestError } from "./platform";
import {
  type Result,
  type Item,
  type Execution,
  type Library,
  type TlsSettings,
  tlsPolicy,
  lineage,
  field,
} from "../../../common/api/rest";
import {
  responseIds,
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

import { choice, restoreBindings, fileSend, Cancelled } from "./files";
export async function send(
  c: Client,
  t: Tab,
  controller: AbortController,
  skip: boolean,
) {
  const id = crypto.randomUUID();
  const files = fileSend(c, t, id, controller.signal);
  const unpin = pinExecution();
  try {
    await run(files, id, c, t, controller, skip);
  } finally {
    unpin();
    files.finish();
  }
}
interface ParentRun {
  logger: ReturnType<typeof beginConsole>;
  id: string;
  depth: number;
  batch: NestedBatch;
  environment: string | null;
  outcome?: Outcome;
  options: Nested["options"];
  prompt: Tab;
}
async function run(
  files: ReturnType<typeof fileSend>,
  id: string,
  c: Client,
  t: Tab,
  controller: AbortController,
  skip: boolean,
  parent?: ParentRun,
) {
  const { signal } = controller,
    started = Math.round(performance.now());
  let environment = c.environmentFor(t.item);
  const original = t.item;
  let item = structuredClone(t.item);
  t.sent = structuredClone(item);
  if (item.request.mode === "JSON" && item.request.stripComments) {
    const parsed = jsonComments(item.request.body);
    if (parsed.unfinished) {
      const accepted = await choice(
        c,
        parent?.prompt ?? t,
        signal,
        "Unclosed JSON block comment. Send the original source including all comments for this Send?",
        "Send original",
      );
      if (!accepted) throw new Cancelled();
    } else item.request.body = parsed.active;
    delete item.request.stripComments;
  }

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
  const session =
    parent && parent.environment === environment
      ? parent.batch.session
      : (sessions.get(environment) ?? []);
  const extra: Change[] = [];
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
  const cookies = cookieScope(c, environment);
  if (localExecution()) files.transfer.connections = snapshot.connections ?? [];
  // Use the request before shared scripts can change its destination.
  function cookieDomain() {
    const fields = new Map(
      [
        ...parents.flatMap((p) => p.settings.variables),
        ...item.settings.variables,
        ...(env?.settings.variables ?? []),
      ]
        .filter((f) => f.enabled)
        .map((f) => [f.key, f.value]),
    );
    for (const [k, v] of session)
      fields.set(k, typeof v === "string" ? v : JSON.stringify(v));
    const base = item.request.base.replace(
      /\{\{([^{}]+)\}\}/g,
      (_: string, key: string) => fields.get(key.trim()) ?? "{{unknown}}",
    );
    return URL.parse(base)?.hostname ?? "";
  }
  const verify = tlsPolicy(displayedPolicy, parents, initialVerify).verify;
  function scriptScope<T extends { settings: Item["settings"] }>(scope: T) {
    const settings = { ...scope.settings };
    delete settings.messageSecurity;
    return { ...scope, settings };
  }
  const program: Program = {
    live: true,
    ...(parent
      ? {
          parentId: parent.id,
          ...(parent.options.iteration
            ? { iteration: parent.options.iteration }
            : {}),
        }
      : {}),
    memory: snapshot.tls.scriptMemory ?? 54,
    concurrency: snapshot.tls.scriptConcurrency ?? 3,
    timezoneOffset: new Date().getTimezoneOffset(),
    files: files.metadata,
    ...(localExecution()
      ? {
          localBindings: {
            connections: snapshot.connections ?? [],
            files: files.tokens,
            environment,
            request: t.item.id || t.key,
          },
        }
      : {}),
    id,
    item: scriptScope({ ...item, settings: { ...item.settings, book: {} } }),
    location: localExecution() ? "desktop" : "server",
    parents,
    environment: env?.personal ? null : env,
    timeout: initialTimeout,
    verify,
    session,
    oauth: (snapshot.oauth ?? []).map(({ name, id }) => ({ name, id })),
    overrides: snapshot.personal.filter(
      (row) => !row.environment || row.environment === environment,
    ),
    privateKeys: env?.personal
      ? env.settings.variables
          .filter((row) => row.enabled)
          .map((row) => row.key)
      : [],
    selectedEnvironment: environment,
    personal: [
      ...(env?.personal
        ? env.settings.variables.filter((v) => v.enabled).map((v) => v.key)
        : []),
      ...snapshot.personal
        .filter((p) => !p.environment || p.environment === environment)
        .map((p) => p.key),
    ],
  };
  item = { ...item, settings: { ...item.settings } };
  delete item.settings.book;
  if (item.request.mode === "SOAP") {
    const policy = [...parents, item].findLast(
      (p) => p.settings.messageSecurity,
    )?.settings.messageSecurity;
    if (policy) item.settings.messageSecurity = policy;
  }
  const scripted =
    (c.automation ||
      (!account.skipScripts &&
        !account.skipScopes[c.workspace] &&
        !parents.some((e) => account.skipScopes[e.id]))) &&
    !skip &&
    (item.request.mode === "SOAP"
      ? (["pre", "transmit", "post"] as const)
      : (["pre", "post"] as const)
    ).some((k) => scriptChain([...parents, item], k).some((s) => s.active));
  if (scripted && c.automation && !c.automation.scripts)
    throw Error(
      "Script execution disabled. Explicitly skip scripts or request access.",
    );
  const seconds = snapshot.tls.scriptTimeout ?? 5;
  function update() {
    if (scripted || report.verdict) c.patch(t, { report: { ...report } });
  }
  const logger = parent
    ? parent.logger.child(item.id || null, item.name, env?.name ?? null)
    : beginConsole(
        c.user,
        c.workspace,
        item.id || null,
        item.name,
        env?.name ?? null,
      );
  const prompt = parent?.prompt ?? t;
  async function child(
    task: Nested,
    batch: NestedBatch,
    childSignal: AbortSignal,
  ): Promise<NestedResult> {
    const childId = crypto.randomUUID();
    let target: Item;
    if (task.saved) {
      const byId = snapshot.entries.find(
        (e) => e.kind === "request" && e.id === task.saved,
      );
      const list = byId
        ? [byId]
        : snapshot.entries.filter(
            (e) => e.kind === "request" && e.name === task.saved,
          );
      const entry = list[0];
      if (!entry || list.length !== 1)
        throw Error("Expected a unique saved request. Use the request ID.");
      target = await c.call<Item>(
        "/items/" + entry.id,
        undefined,
        "GET",
        childSignal,
      );
      if (target.revision !== entry.revision)
        throw Error("Saved request changed during Send.");
    } else if (task.item && task.item.kind === "request") {
      target = task.item;
      target.parent = item.parent;
      target.id = "";
    } else throw Error("Invalid script request");
    const tab = makeTab(target, false);
    tab.timeout = task.options.timeout ?? initialTimeout;
    tab.verify = task.options.verifyTLS ?? verify;
    const level = (parent?.depth ?? 0) + 1;
    if (level > account.nesting) throw Error("Nested request depth exceeded");
    const nested: ParentRun = {
      logger,
      id,
      depth: level,
      batch,
      environment,
      options: task.options,
      prompt,
    };
    const cancel = new AbortController();
    const abort = () => {
      cancel.abort();
    };
    childSignal.addEventListener("abort", abort, { once: true });
    if (task.saved) await restoreBindings(c, tab);
    const childFiles = fileSend(c, tab, childId, cancel.signal, prompt);
    const name = target.name + " · " + childId;
    try {
      childSignal.throwIfAborted();
      await run(
        childFiles,
        childId,
        c,
        tab,
        cancel,
        !task.saved || task.options.scripts === false,
        nested,
      );
      const result = tab.result;
      if (!result)
        throw Error(
          tab.failure ||
            tab.report?.skipped?.reason ||
            "Nested request skipped",
        );
      const {
        headers,
        body,
        elapsed,
        status,
        statusText,
        bytes,
        url,
        raw,
        incomplete,
        truncated,
      } = result;
      const responses = (
        result.responses ?? responseIds(childId, target.id, 1, result)
      ).map((row) => ({ ...row, parentId: row.parentId ?? id }));
      report.responses = [...(report.responses ?? []), ...responses];
      const response = {
        headers,
        body,
        elapsed,
        status,
        bytes,
        responses,
        ...(result.soapDiagnostics
          ? { soapDiagnostics: result.soapDiagnostics }
          : {}),
        ...(result.soapRequest ? { soapRequest: true } : {}),
        ...(statusText ? { statusText } : {}),
        ...(url ? { url } : {}),
        ...(raw !== undefined ? { raw } : {}),
        ...(incomplete ? { incomplete } : {}),
        ...(truncated ? { truncated } : {}),
      };
      const outcome = nested.outcome;
      return {
        response,
        ...(outcome
          ? {
              changes: outcome.changes,
              ...(outcome.personalChanges
                ? { personalChanges: outcome.personalChanges }
                : {}),
              ...(environment === c.environmentFor(target)
                ? { session: outcome.session }
                : {}),
            }
          : {}),
      };
    } finally {
      childSignal.removeEventListener("abort", abort);
      report.events.push({
        source: name,
        phase: report.phase === "Pre-request" ? "pre" : "post",
        kind: "log",
        message:
          target.request.method +
          " · " +
          String(tab.result?.status ?? tab.failure),
      });
      for (const event of tab.report?.events ?? [])
        report.events.push({ ...event, source: name + " · " + event.source });
      tab.result = null;
      childFiles.finish();
      update();
    }
  }
  const secrets = new Set(
    item.settings.variables
      .filter((v) => v.secure && v.value)
      .map((v) => v.value),
  );
  function safeText(text: string) {
    for (const secret of secrets)
      text = text.replaceAll(secret, secret.length < 10 ? "*" : "[redacted]");
    return text;
  }
  function safeEvent(
    event: Outcome["events"][number],
    original = account.originalConsole,
  ) {
    if (!secrets.size || (!c.automation && original)) return event;
    const safe = {
      ...event,
      source: safeText(event.source),
      message: safeText(event.message),
    };
    if (event.result) {
      const text = JSON.stringify(event.result);
      if (text !== safeText(text))
        safe.result = { type: "text", value: "[redacted]" };
    }
    return safe;
  }
  let published = 0;
  async function serve({ call }: Suspension, childSignal: AbortSignal) {
    if (call.op === "events" && Array.isArray(call.payload)) {
      for (const event of call.payload as Outcome["events"]) {
        logger.event(
          safeEvent(event),
          safeEvent(event, false),
          safeEvent(event, true),
        );
        published++;
      }
      return true;
    }
    if (call.op === "requests") {
      const batch = call.payload as NestedBatch;
      if (
        !Array.isArray(batch.requests) ||
        batch.requests.length > (program.concurrency ?? 3) ||
        !Array.isArray(batch.session) ||
        !Array.isArray(batch.changes)
      )
        throw Error("Invalid request batch");
      const results = await Promise.all(
        batch.requests.map((task) =>
          child(task, batch, childSignal).catch((e: unknown): NestedResult => ({
            error: e instanceof Error ? e.message : "Nested request failed",
          })),
        ),
      );
      for (const result of results)
        for (const change of result.changes ?? []) {
          if (parents.some((e) => e.id === change.id) || env?.id === change.id)
            continue;
          const previous = extra.find(
            (x) => x.key === change.key && x.id === change.id,
          );
          if (
            previous &&
            JSON.stringify(previous.after) !== JSON.stringify(change.after)
          )
            throw Error("Nested variable conflict");
          if (!previous) extra.push(change);
        }
      return results;
    }
    if (call.op === "jar") return cookies.call(cookieDomain(), call.payload);
    return scriptAuthCall(
      c,
      item,
      environment,
      call.op,
      call.payload,
      childSignal,
    );
  }
  let cleanup = false;
  async function phase(input: PhaseInput) {
    published = 0;
    const key = input.start ? "pre" : "post";
    report.phase = key === "pre" ? "Pre-request" : "Post-response";
    update();
    const time = now();
    try {
      const phaseSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(seconds * 1000 + 1000),
      ]);
      let out = await c.call<Outcome | Suspension>(
        "/scripts",
        input,
        "POST",
        signal,
      );
      while ("call" in out) {
        const result = await serve(out, phaseSignal).then(
          (value) => ({ value }),
          (e: unknown) => ({
            error: e instanceof Error ? e.message : "Operation failed",
          }),
        );
        phaseSignal.throwIfAborted();
        out = await c.call<Outcome | Suspension>(
          "/scripts",
          { id, seconds, resume: { token: out.token, result } },
          "POST",
          signal,
        );
      }
      signal.throwIfAborted();
      if (Array.isArray(out.shared))
        for (const row of out.shared)
          if (row.secure && row.value) secrets.add(row.value);
      if (Array.isArray(out.events)) {
        for (const event of out.events) {
          if (
            Object.is(event, null) ||
            typeof event.message !== "string" ||
            typeof event.source !== "string" ||
            (event.sourceId != null && typeof event.sourceId !== "string") ||
            event.phase !== key ||
            (event.kind === "result"
              ? !validResult(event.result) ||
                event.attempt === undefined ||
                event.attempt < 1 ||
                event.attempt > 1 + account.retries
              : event.result !== undefined) ||
            ![
              "pass",
              "fail",
              "skipped",
              "result",
              "log",
              "warn",
              "done",
              "error",
            ].includes(event.kind) ||
            report.events.length >= 3000
          )
            throw new RequestError(400, "Invalid script report.");
          if (published > 0) published--;
          else
            logger.event(
              safeEvent(event),
              safeEvent(event, false),
              safeEvent(event, true),
            );
          report.events.push(safeEvent(event));
        }
      }
      if (typeof out.failure === "string")
        throw new RequestError(400, safeText(out.failure));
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
  async function applyVariables(out: Outcome) {
    out.changes.push(...extra);
    // Never silently persist copies of decrypted shared variables into
    // unprotected rows. The user can choose plaintext storage explicitly.
    const copied = out.changes.some(
      ({ after }) =>
        after && !after.secure && safeText(after.value) !== after.value,
    );
    if (
      copied &&
      (c.automation ||
        account.plaintext[c.workspace] === "block" ||
        (account.plaintext[c.workspace] !== "allow" &&
          !(await decide({
            title: tr("Secure"),
            message: tr("Saving will store this value in plaintext."),
            accept: tr("Save"),
            signal,
          }))))
    )
      throw new Cancelled();
    if (parent) {
      parent.outcome = out;
      return;
    }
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
      if (out.personalChanges?.length && c.automation)
        throw Error("Personal changes require an interactive Send.");
      if (out.changes.length || out.personalChanges?.length) {
        await c.call(
          "/variables",
          out.personalChanges?.length
            ? {
                shared: out.changes,
                personal: out.personalChanges,
                environment,
              }
            : out.changes,
          "POST",
          signal,
        );
        if (c.automation)
          report.changedVariables = out.changes.map(({ id, key }) => ({
            id,
            key,
          }));
      }
      signal.throwIfAborted();
      sessions.set(environment, next);
      const before = new Map(current);
      const after = new Map(next);
      const keys = new Set([...before.keys(), ...after.keys()]);
      const changed = [
        ...out.changes.map((ch) => ch.id + " · " + ch.key),
        ...(out.personalChanges ?? []).map(
          (ch) => tr("Personal") + " · " + ch.key,
        ),
        ...[...keys]
          .filter(
            (k) =>
              JSON.stringify(before.get(k)) !== JSON.stringify(after.get(k)),
          )
          .map((k) => tr("Session") + " · " + k),
      ];
      for (const message of changed)
        logger.event({
          source: tr("Variables"),
          phase: "post",
          kind: "log",
          message,
        });
    });
    if (out.changes.length || out.personalChanges?.length)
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
  const request: Execution = {
    ...(!c.automation
      ? {
          controls: {
            revealBasic: account.revealBasic,
            revealBearer: account.revealBearer,
            revealApiKey: account.revealApiKey,
            revealOAuth: account.revealOAuth,
            revealSecure: account.revealSecure,
            revealPersonal: account.revealPersonal,
            revealCookies: account.revealCookies,
            binaryHistory: account.binaryHistory,
            forwardCredentials: account.forwardCredentials,
            forwardFiles: account.forwardFiles,
            capturePrepared: account.capturePrepared,
            captureWire: account.captureWire,
            protectedStreams: account.protectedStreams,
            maskScripts: account.maskScripts,
          },
        }
      : {}),
    previewKiB: account.previewKiB,
    inspectSecrets: !c.automation,
    showSecrets: !!c.automation?.original,
    ...(env?.personal ? { personalRevision: env.revision } : {}),
    transfer: files.transfer,
    item,
    environment,
    timeout: initialTimeout,
    verify,
  };
  try {
    if (scripted || parent) {
      // Hydrate only the isolated script snapshot, never the library cache.
      await Promise.all(
        [...parents, ...(program.environment ? [program.environment] : [])].map(
          async (e) => {
            if (!c.automation && e.settings.variables.some((v) => v.secure))
              e.settings.variables = await c.call(
                "/script-variables",
                { id: e.id, revision: e.revision },
                "POST",
                signal,
              );
            for (const v of e.settings.variables)
              if (v.secure && v.value) secrets.add(v.value);
          },
        ),
      );
      if (parent) {
        program.stagedOverrides = (parent.batch.personalChanges ?? []).filter(
          (c) => !c.environment || c.environment === environment,
        );
        for (const entry of [
          ...program.parents,
          ...(program.environment ? [program.environment] : []),
        ]) {
          const rows = entry.settings.variables;
          for (const change of parent.batch.changes.filter(
            (row) => row.id === entry.id,
          )) {
            const index = rows.findIndex((row) => row.key === change.key);
            if (change.after === null) {
              if (index >= 0) rows.splice(index, 1);
            } else if (index < 0) rows.push(change.after);
            else rows[index] = change.after;
          }
        }
      }
    }
    if (scripted) {
      program.packages = await syncPackages(c, program, signal);
      cleanup = true;
      // Hydration above may replace a whole variable list. Strip message
      // credentials only after that snapshot is complete.
      const pre = await phase({
        id,
        seconds,
        start: {
          ...program,
          retries: account.retries,
          detailed: account.detailedErrors,
          parents: program.parents.map(scriptScope),
        },
      });
      if (pre.skipped !== undefined) {
        if (
          Object.is(pre.skipped, null) ||
          typeof pre.skipped.reason !== "string" ||
          pre.skipped.reason.length > 4000 ||
          typeof pre.skipped.rollback !== "boolean"
        )
          throw new RequestError(400, "Invalid script output.");
        cleanup = false;
        if (!pre.skipped.rollback) await applyVariables(pre);
        report.skipped = {
          reason: safeText(pre.skipped.reason),
          rollback: pre.skipped.rollback,
        };
        return;
      }
      if (typeof pre.verify !== "boolean" || !Number.isInteger(pre.timeout))
        throw new RequestError(400, "Invalid script settings.");
      files.apply(pre.attachments ?? {});
      request.verify = pre.verify;
      request.timeout = pre.timeout;
      report.verify = pre.verify;
      request.item = {
        ...item,
        request: pre.request,
        settings: {
          ...item.settings,
          ...(pre.decompress !== undefined
            ? { decompress: pre.decompress }
            : {}),
          ...(pre.routing ? { routing: pre.routing } : {}),
          auth: pre.auth,
          headers: pre.headers,
        },
      };
      request.script = {
        id,
        seconds,
        hooks: true,
        transmit:
          pre.request.mode === "SOAP" &&
          scriptChain([...parents, item], "transmit").some((s) => s.active),
        version: snapshot.version,
        ...(pre.personalChanges
          ? { personalChanges: pre.personalChanges }
          : {}),
        shared: pre.shared,
        temporary: pre.temporary,
        literal: pre.literal,
      };
    } else if (session.length || parent) {
      request.script = {
        id,
        hooks: false,
        ...(parent
          ? {
              nested: item.id ? ("saved" as const) : ("inline" as const),
              personalChanges: program.stagedOverrides ?? [],
            }
          : {}),
        version: snapshot.version,
        shared: [
          ...parents,
          item,
          ...(env && !env.personal ? [env] : []),
        ].flatMap((e) => e.settings.variables),
        temporary: session.map(([k, v]) =>
          field(k, typeof v === "string" ? v : JSON.stringify(v)),
        ),
        literal: false,
      };
    }
    const originalAttempts: typeof files.trace = [];
    for (let attempt = 1; attempt <= 1 + account.retries; attempt++) {
      signal.throwIfAborted();
      if (request.script) {
        const overlay = request.script;
        overlay.temporary = referencedTemporary(
          request.item,
          overlay.hooks ? [] : parents,
          overlay.literal,
          overlay.temporary,
        );
        if (!overlay.hooks && !overlay.nested && !overlay.temporary.length)
          delete request.script;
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
            | import("../../../common/api/rest").DestinationWarning
            | Confirmation
            | Failure
            | { destination: string }
            | { review: string; tls: boolean; oauth: boolean }
          >(
            "/execute",
            {
              ...cookies.send(request.item.settings.disableCookies),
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
                localExecution() || files.transfer.origin || files.generated()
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
      delete request.destinationChoice;
      let result = await execute();
      let stamp: string | undefined;
      for (let round = 0; round < 5; round++) {
        if ("unfamiliar" in result) {
          if (request.destinationChoice)
            throw new RequestError(
              409,
              "Destination or token changed. Review and send again.",
            );
          const answer = await choice(
            c,
            prompt,
            signal,
            result.confirm,
            "Send once",
            "Remember for me",
          );
          if (!answer) throw new Cancelled();
          request.destinationChoice = {
            stamp: result.destinationStamp ?? result.stamp,
            remember: answer === 2,
          };
          if (result.destinationStamp) stamp = result.stamp;
          result = await execute(stamp);
          continue;
        }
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
          await files.destination(result.destination);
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
              c.patch(prompt, { confirm: { message, finish } });
            });
        c.patch(prompt, { confirm: undefined });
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
      logger.event({
        source: item.name,
        kind: response ? "log" : "error",
        message:
          (response
            ? "HTTP " + String(response.status)
            : (error?.message ?? "Transport error")) +
          " · " +
          String(result.elapsed) +
          " ms",
        phase: "post",
        attempt,
      });
      if (response) {
        if (request.item.request.mode === "SOAP") {
          response.soapRequest = true;
          if (!scripted && !response.truncated && !response.incomplete) {
            const reason = soapFaultReason(
              inspectParts(response)?.body ?? response.body,
            );
            if (reason) report.verdict = { status: "failure", reason };
          }
        }
        if (response.cookieUpdates) {
          cookies.capture(response.cookieUpdates);
          delete response.cookieUpdates;
        }
        report.responses = [
          ...(report.responses ?? []),
          ...responseIds(id, item.id, attempt, response),
        ];
        response.responses = report.responses;
      }
      if (response?.trace) {
        originalAttempts.push(
          ...(response.inspection?.trace ?? response.trace),
        );
        if (response.inspection)
          response.inspection.trace = originalAttempts.slice();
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
            attempt > account.retries ||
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
            reason: safeText(out.verdict.reason),
          };
          report.events.push({
            phase: "post",
            source: "TGAM",
            kind: "log",
            message: status + " · Retrying once at script request",
          });
          logger.event({
            source: "TGAM",
            phase: "post",
            kind: "log",
            message: tr("Retry"),
            attempt,
          });
          request.script.personalChanges = out.personalChanges ?? [];
          request.script.shared = out.shared;
          request.script.temporary = out.temporary;
          continue;
        }
        report.verdict = {
          ...out.verdict,
          reason: safeText(out.verdict.reason),
        };
        cleanup = false;
        await applyVariables(out);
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
      const reason =
        err instanceof Error ? safeText(err.message) : "Execution failed.";
      report.verdict = { status: "failure", reason };
      c.patch(t, { executionFailed: true, report: { ...report } });
    }
    throw err;
  } finally {
    logger.finish(
      signal.aborted
        ? "Cancelled"
        : t.failure ||
            (report.verdict?.status === "failure"
              ? report.verdict.reason || tr("Failure")
              : undefined),
    );
    if (cleanup) void c.call("/scripts", { id }).catch(() => undefined);
    report.total = now() - started;
    if (!t.executionFailed)
      report.phase = signal.aborted
        ? "Cancelled"
        : report.skipped
          ? "Skipped"
          : "Finished";
    update();
  }
}
