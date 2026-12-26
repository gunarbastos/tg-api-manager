import { inheritProtocol } from "../../../../common/api/soap";
import { privateEntry } from "../feedback";
import { applyLanguages, languageState, tr, locale } from "../i18n";
import { account, accountValues } from "../account-preferences";
import { safe } from "../../../../common/api/mcp-mask";
import { listen } from "@tauri-apps/api/event";
import {
  call,
  local,
  platform,
  RequestError,
  type HistoryEntry,
} from "../platform";
import { Client, makeTab, type Tab } from "../client";
import type { Session } from "../session";
import {
  restoreBindings,
  remember,
  clearFiles,
  release,
  native,
  type Binding,
} from "../files";
import {
  newItem,
  lineage,
  tlsPolicy,
  type Item,
  type Kind,
  type SecureChange,
  type SecureResult,
} from "../../../../common/api/rest";
import { slots } from "../../../../common/api/payload";
import { type WorkspaceList } from "../../../../common/api/workspaces";
import type { OAuthStatus } from "../../../../common/api/oauth";
import type {
  ImportRecord,
  Snapshot,
} from "../../../../common/api/interchange";
import {
  tools,
  allowed,
  permitted,
  object,
  patch,
  need,
  fields,
  validateArgs,
  checkPlan,
  type Access,
  type Activity,
  type Args,
  type Command,
  type WorkspaceAudit,
} from "../../../../common/api/mcp";
import { report, range, view, base64 } from "./results";
import { preparePreview, presentPreview } from "../exchange/openPreview";
import {
  contextInfo,
  configuration,
  swaggerContext,
  validateSwagger,
} from "./swagger";
import {
  assertFresh,
  draftStamp,
  reviewSetup,
  checkDraftPlan,
} from "./swagger-setup";
import {
  storeProposal,
  currentProposal,
  prepareChanges,
  output,
  type Proposal,
} from "./exchange";

type Ask = (
  message: string,
  remember: boolean,
  signal: AbortSignal,
) => Promise<number>;
interface Run {
  c: Client;
  t: Tab;
  stop: AbortController;
}
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
function revision(t: Tab) {
  return t.generation ?? 0;
}
function page(rows: unknown[], args: Args) {
  const start = Number(args.offset ?? 0);
  return {
    total: rows.length,
    items: rows.slice(start, start + Math.min(200, Number(args.limit ?? 100))),
  };
}
function chunk(content: string, offset: number) {
  if (
    offset > content.length ||
    (offset > 0 && /[\uDC00-\uDFFF]/.test(content.charAt(offset)))
  )
    throw Error("Invalid page offset.");
  let nextOffset = Math.min(offset + 6000, content.length);
  if (/[\uDC00-\uDFFF]/.test(content.charAt(nextOffset))) nextOffset--;
  return {
    offset,
    total: content.length,
    nextOffset,
    text: content.slice(offset, nextOffset),
  };
}
function describe(t: Tab, client: Client) {
  const environment = client.environmentFor(t.item);
  return {
    draft: t.key,
    id: t.item.id,
    name: t.item.name,
    kind: t.item.kind,
    revision: revision(t),
    savedRevision: t.item.revision,
    active: client.active === t && client.visible,
    environment: client.library.entries.some(
      (e) => e.id === environment && e.personal,
    )
      ? null
      : environment,
    modified: t.modified,
    conflict: t.conflict,
  };
}
function bindings(t: Tab) {
  return slots(t.item.request, true).map((slot) => {
    const b = t.next.get(slot) ?? t.files.get(slot);
    return { slot, available: !!b, name: b?.name, size: b?.size };
  });
}
function message(e: unknown) {
  if (e instanceof RequestError)
    return { error: safe(e.message), status: e.status };
  if (e instanceof TypeError || e instanceof SyntaxError)
    return { error: "Invalid data for this operation." };
  return {
    error: safe(
      e instanceof Error
        ? e.message
        : typeof e === "string"
          ? e
          : "Operation failed.",
    ),
  };
}
function supplied(args: Args, t: Tab, a: Access) {
  if (args.attachments === undefined) return;
  need(a, "generate_files");
  const ids = slots(t.item.request);
  for (const entry of args.attachments as unknown[]) {
    if (
      Object.keys(object(entry)).some(
        (k) => !["name", "slot", "text", "base64"].includes(k),
      )
    )
      throw Error("Only slot, name and content are accepted.");
    const { name, slot, text, base64: encoded } = object(entry);
    if (
      typeof slot !== "string" ||
      !ids.includes(slot) ||
      typeof name !== "string" ||
      !name ||
      name.length > 255 ||
      /[/\\\r\n\0]/.test(name) ||
      t.next.has(slot)
    )
      throw Error("Invalid temporary file slot or filename.");
    if ((typeof text === "string") === (typeof encoded === "string"))
      throw Error("Supply exactly one of text or base64.");
    const generated =
      typeof text === "string"
        ? base64(new TextEncoder().encode(text))
        : String(encoded);
    const size = atob(generated).length;
    if (btoa(atob(generated)) !== generated)
      throw Error("Use canonical base64.");
    if (size > 4194304) throw Error("Attachment exceeds 4 MiB.");
    t.next.set(slot, { name, generated, size, modified: "0" });
  }
}
export class Runtime {
  readonly epoch = crypto.randomUUID();
  private active = true;
  private calls: number[] = [];
  private pending = new Map<
    string,
    { w: string; controller: AbortController }
  >();
  private runs = new Map<string, Run>();
  private proposals = new Map<string, Proposal>();
  private pages = new Map<string, { w: string; content: string }>();
  private conversions = new Map<string, string>();
  private undo = new WeakMap<Tab, { revision: number; item: Item }>();
  private off: (() => void)[] = [];
  constructor(
    private session: Session,
    private access: Access,
    private ask: Ask,
    private trust: (origin: string) => void,
    private record: (event: Activity) => void,
  ) {}
  async start() {
    const listeners = await Promise.all([
      listen<Command>("tgam-mcp", (e) => {
        if (e.payload.epoch === this.epoch) void this.handle(e.payload);
      }),
      listen<string>("tgam-mcp-cancel", (e) =>
        this.pending.get(e.payload)?.controller.abort(),
      ),
    ]);
    if (!this.active) {
      listeners.forEach((f) => {
        f();
      });
      return;
    }
    this.off = listeners;
    await local("bridge-on", {
      epoch: this.epoch,
      tools: tools
        .filter((t) => permitted(this.access, t.name))
        .map(({ name, description, annotations, inputSchema }) => ({
          name,
          description,
          annotations,
          inputSchema,
        })),
    });
    const timer = setInterval(() => {
      void this.check();
    }, 2000);
    if (!this.isActive()) clearInterval(timer);
    else
      this.off.push(() => {
        clearInterval(timer);
      });
  }
  private isActive() {
    return this.active;
  }
  private async check() {
    if (this.session.locked || platform.locked || !this.active) {
      this.stop();
      return;
    }
    if (
      !this.pending.size &&
      !this.runs.size &&
      !this.proposals.size &&
      !this.pages.size
    )
      return;
    const list = await call<WorkspaceList>("/workspaces").catch(() => null);
    const valid = (w: string) => list?.workspaces.some((x) => x.id === w);
    for (const [key, p] of this.pages) if (!valid(p.w)) this.pages.delete(key);
    for (const [key, p] of this.proposals)
      if (!valid(p.w) || p.expires < Date.now()) this.proposals.delete(key);
    for (const { w, controller } of this.pending.values())
      if (w && !valid(w)) controller.abort();
    for (const [id, run] of this.runs)
      if (!valid(run.c.workspace)) this.release(id, run);
  }
  private release(id: string, run: Run) {
    run.stop.abort();
    release(run.c, run.t.result?.download);
    this.runs.delete(id);
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    for (const p of this.pending.values()) p.controller.abort();
    for (const [id, r] of this.runs) this.release(id, r);
    for (const f of this.off) f();
    void local("bridge-stop", { epoch: this.epoch }).catch(() => undefined);
  }
  private async handle(cmd: Command) {
    const { id, name, args, agent } = cmd;
    const w = typeof args.workspace === "string" ? args.workspace : "";
    const time = Date.now(),
      controller = new AbortController(),
      signal = controller.signal;
    this.pending.set(id, { w, controller });
    const event: Activity = {
      time,
      agent: agent.slice(0, 64),
      tool: tools.find((t) => t.name === name)?.name ?? "unknown",
      workspace: uuid.test(w) ? w : "",
      resource:
        [args.id, args.draft, args.run].find(
          (v): v is string => typeof v === "string" && uuid.test(v),
        ) ?? "",
      outcome: "Completed",
      approval: "Automatic",
      elapsed: 0,
    };
    const review = async (text: string, remember = false) => {
      signal.throwIfAborted();
      event.approval = "Reviewed";
      const n = await this.ask(text, remember, signal);
      signal.throwIfAborted();
      if (!n) {
        event.approval = "Rejected";
        throw Error("Rejected or expired.");
      }
      return n;
    };
    let result: unknown;
    try {
      const a = this.access;
      if (
        !this.active ||
        this.session.locked ||
        platform.locked ||
        this.session.recovery
      )
        throw Error("Unlock Desktop and complete recovery.");
      this.calls = this.calls.filter((t) => time - t < 60000);
      if (a.calls && this.calls.length >= a.calls) {
        event.outcome = "Rate limited";
        result = {
          error: "Operation rate limit.",
          retryAfterSeconds: Math.ceil(
            (60000 - time + (this.calls[0] ?? time)) / 1000,
          ),
        };
      } else {
        if (a.calls) this.calls.push(time);
        validateArgs(a, name, args);
        if (
          name === "get_language_preferences" ||
          name === "set_language_preferences"
        ) {
          if (name === "set_language_preferences") {
            if (a.mode === "Assisted")
              await review(
                [
                  agent || "MCP",
                  tr("Change account language preferences?"),
                  JSON.stringify(args, null, 2),
                ].join("\n"),
              );
            signal.throwIfAborted();
            await call(
              "/settings",
              { preferences: args },
              "POST",
              signal,
              this.session.user,
            );
          }
          const settings = await call<{ preferences: unknown }>(
            "/settings",
            undefined,
            "GET",
            signal,
            this.session.user,
          );
          signal.throwIfAborted();
          const { applicationLanguage, scriptingLanguage } = accountValues(
            settings.preferences,
          );
          Object.assign(account, { applicationLanguage, scriptingLanguage });
          applyLanguages(account);
          result = languageState();
        } else {
          const { workspaces } = await call<WorkspaceList>(
            "/workspaces",
            undefined,
            "GET",
            signal,
            this.session.user,
          );
          if (name === "list_workspaces")
            result = safe(workspaces.filter((x) => allowed(a, x.id)));
          else {
            const ws = workspaces.find((x) => x.id === w && allowed(a, w));
            if (!ws) throw Error("Workspace unavailable.");
            const approve = async (detail: unknown, mandatory = false) => {
              if (mandatory || a.mode === "Assisted")
                await review(
                  [
                    agent || "MCP",
                    name,
                    ws.name,
                    w,
                    JSON.stringify(safe(detail), null, 2),
                  ].join("\n"),
                );
              signal.throwIfAborted();
            };
            const c = new Client(w, this.session.user);
            c.automation = {
              original: a.visibility === "Original content",
              run: crypto.randomUUID(),
              signal,
              review,
              http: a.http,
              version: 0,
              trust: this.trust,
              variables: a.methods.includes("variables"),
              scripts: a.methods.includes("run_scripts"),
              oauth: a.methods.includes("use_oauth"),
              overrides: a.methods.includes("use_overrides"),
              restricted: a.restricted,
              origins: [...a.origins],
            };
            await c.refresh();
            c.automation.version = c.library.version;
            signal.throwIfAborted();
            const data = await this.dispatch(
              name,
              args,
              c,
              controller,
              approve,
              event,
            );
            signal.throwIfAborted();
            await call(
              "/workspaces/" + w,
              undefined,
              "GET",
              signal,
              this.session.user,
            );
            const projected = [
              "list_items",
              "list_drafts",
              "list_history",
              "list_changes",
              "list_overrides",
              "apply_changes",
              "preview_request",
            ].includes(name)
              ? safe(data)
              : data;
            result = this.bounded(projected, w);
          }
        }
      }
    } catch (e) {
      event.outcome = signal.aborted ? "Cancelled" : "Rejected or failed";
      result = signal.aborted
        ? { error: "Cancelled. Check target effects before repeating." }
        : message(e);
    } finally {
      this.pending.delete(id);
      event.elapsed = Date.now() - time;
      if (this.active) this.record(event);
    }
    if (this.active)
      await local("bridge-reply", { id, result }).catch(() => undefined);
  }
  private bounded(data: unknown, w: string) {
    const content = JSON.stringify(data ?? null);
    if (content.length <= 16000) return data ?? null;
    if (content.length > 33554432)
      throw Error("Result exceeds 32 MiB. Narrow the selection.");
    const id = crypto.randomUUID();
    for (const key of this.pages.keys())
      if (this.pages.size >= 4) this.pages.delete(key);
    this.pages.set(id, { content, w });
    return {
      page: id,
      ...chunk(content, 0),
      truncated: true,
    };
  }
  private async dispatch(
    name: string,
    args: Args,
    c: Client,
    controller: AbortController,
    approve: (detail: unknown, mandatory?: boolean) => Promise<void>,
    event: Activity,
  ): Promise<unknown> {
    const a = this.access,
      w = c.workspace,
      lib = c.library,
      session = this.session;
    const clients = session.clients.filter((x) => x.workspace === w);
    const tabs = clients.flatMap((client) =>
      client.tabs
        .filter((t) => !t.historical && !t.preview && !t.item.personal)
        .map((t) => ({ t, client })),
    );
    const live = tabs.find(({ t }) => t.key === args.draft);
    const assertCurrent = () => {
      controller.signal.throwIfAborted();
      if (
        !live ||
        !session.clients.includes(live.client) ||
        !live.client.tabs.includes(live.t) ||
        live.t.saving ||
        revision(live.t) !== args.revision
      )
        throw Error("Draft changed or unavailable. Read it again.");
    };
    const saved = async () => {
      if (typeof args.id !== "string" || !uuid.test(args.id))
        throw Error("Supply a saved item ID.");
      return c.call<Item>("/items/" + args.id);
    };
    switch (name) {
      case "read_page": {
        const p = this.pages.get(String(args.page));
        if (!p || w !== p.w) throw Error("Page expired.");
        const offset = Number(args.offset);
        return chunk(p.content, offset);
      }
      case "list_items":
        return {
          version: lib.version,
          ...page(
            lib.entries
              .filter(
                (i) =>
                  (!args.parent || i.parent === args.parent) &&
                  (!args.kind || i.kind === args.kind) &&
                  i.name
                    .toLowerCase()
                    .includes(
                      (typeof args.search === "string"
                        ? args.search
                        : ""
                      ).toLowerCase(),
                    ),
              )
              .map(
                ({ kind, id, name, parent, revision, method, settings }) => ({
                  kind,
                  ...(["collection", "folder", "request"].includes(kind)
                    ? { protocol: settings.protocol ?? "REST" }
                    : {}),
                  id,
                  name,
                  parent,
                  revision,
                  method,
                }),
              ),
            args,
          ),
          oauth: lib.oauth?.map(({ id, name, revision }) => ({
            id,
            name,
            revision,
          })),
        };
      case "get_item": {
        const oauth = lib.oauth?.find((o) => o.id === args.id);
        if (oauth) return safe({ oauth, version: lib.version });
        const item = await saved();
        const t = makeTab(item, false);
        if (a.methods.includes("use_files")) await restoreBindings(c, t);
        const result = safe({
          version: lib.version,
          item,
          parents: [
            lib.entries.find((i) => i.kind === "workspace"),
            ...lineage(lib.entries, item.parent),
          ],
          files: bindings(t),
        });
        clearFiles(c, t);
        return result;
      }
      case "create_secure_variable":
      case "secure_variable":
      case "set_secure_variable":
      case "undo_secure_variable": {
        need(a, "variables");
        need(a, "update");
        const scope = await saved();
        const { id, revision: version } = scope;
        if (version !== args.revision) throw Error("Stale saved revision.");
        const key = String(args.key);
        const row = scope.settings.variables.find((v) => v.key === key);
        const target = JSON.stringify([w, id, key]);
        const change: SecureChange = {
          action: name,
          id,
          revision: version,
          key,
        };
        const undo = name === "undo_secure_variable";
        const replace = name === "set_secure_variable";
        if (undo) {
          const receipt = this.conversions.get(target);
          if (!receipt || !row?.secure)
            throw Error("No current MCP conversion to undo.");
          change.receipt = receipt;
        }
        if (replace && !row?.secure) throw Error("Choose a secure variable.");
        const checkDrafts = () => {
          if (
            clients.some((client) =>
              client.tabs.some(
                (t) => t.item.id === id && (t.modified || t.saving),
              ),
            )
          )
            throw Error("Resolve unsaved changes first.");
        };
        checkDrafts();
        if (replace && args.value === undefined) {
          event.approval = "Reviewed";
          change.value = await privateEntry(
            [
              event.agent || "MCP",
              lib.workspaceName,
              scope.name,
              key,
              row?.hasValue ? tr("Replace saved value") : "",
            ]
              .filter(Boolean)
              .join(" · "),
            controller.signal,
          );
        } else {
          if (typeof args.value === "string") change.value = args.value;
          if (!undo || row?.hasValue)
            await approve(
              {
                scope: scope.name,
                key,
                ...(undo
                  ? {
                      warning: tr(
                        "The value will be stored in plaintext and readable by MCP.",
                      ),
                    }
                  : {}),
                ...(replace && row?.hasValue
                  ? { warning: tr("Replace saved value") }
                  : {}),
              },
              !!(replace && row?.hasValue),
            );
        }
        checkDrafts();
        controller.signal.throwIfAborted();
        const result = await c.call<SecureResult>("/secure-variable", change);
        if (result.receipt) this.conversions.set(target, result.receipt);
        else this.conversions.delete(target);
        await Promise.all(clients.map((client) => client.refresh()));
        return { id, revision: result.revision };
      }
      case "list_overrides":
        return lib.personal;
      case "delete_override": {
        const p = lib.personal.find(
          (x) => x.id === args.id && x.revision === args.revision,
        );
        if (!p) throw Error("Personal override changed or unavailable.");
        await approve(p, true);
        await c.call("/personal/" + p.id, { revision: p.revision }, "DELETE");
        return { removed: true };
      }
      case "list_changes":
        return c.call("/changes");
      case "preview_changes":
      case "preview_import":
        return prepareChanges(
          c,
          a,
          args,
          name === "preview_import",
          this.proposals,
        );
      case "preview_swagger_setup": {
        const key = String(args.proposal);
        const previous =
          args.proposal === undefined
            ? undefined
            : currentProposal(this.proposals, key, w, lib.version);
        if (
          previous &&
          (!previous.setup ||
            Object.keys(args).some(
              (k) => !["workspace", "proposal", "choices"].includes(k),
            ))
        )
          throw Error("Revise a Swagger setup with proposal and choices only.");
        if (!previous && args.choices !== undefined)
          throw Error("Preview before choosing suggestions.");
        const prior = previous?.setup;
        const input = prior
          ? {
              ...prior.args,
              choices: {
                ...object(prior.args.choices ?? {}),
                ...object(args.choices ?? {}),
              },
            }
          : args;
        const ctx = await swaggerContext(c, clients, a, input, "draft");
        if (
          previous &&
          (previous.plan.version !== ctx.saved.version ||
            this.proposals.get(key) !== previous)
        )
          throw Error("Workspace changed. Preview again.");
        const { plan, review, result } = reviewSetup(ctx, input, prior);
        if (previous) this.proposals.delete(key);
        const proposal = storeProposal(this.proposals, {
          w,
          plan,
          review: false,
          label: plan.label,
          setup: review,
        });
        return safe({ ...result, proposal, expiresInSeconds: 300 });
      }
      case "open_swagger_preview": {
        const ctx = await swaggerContext(c, clients, a, args);
        const api = ctx.snapshot.items.find((i) => i.id === ctx.root);
        if (!api) throw Error("API unavailable.");
        const focus = ctx.snapshot.items.some(
          (i) => i.id === ctx.scope && i.kind === "request",
        )
          ? ctx.scope
          : "";
        const saved = ctx.source === "saved" || ctx.drafts.length === 0;
        let info;
        try {
          info = preparePreview(ctx.snapshot, ctx.root, api.name, focus, saved);
        } catch {
          return safe({ opened: false, ...validateSwagger(ctx) });
        }
        controller.signal.throwIfAborted();
        if (session.locked || session.recovery || platform.locked)
          throw Error("Unlock Desktop first.");
        let target = ctx.client;
        if (!target) {
          session.open(w);
          target = session.active;
        }
        if (
          !target ||
          target.workspace !== w ||
          !session.clients.includes(target)
        )
          throw Error("Workspace unavailable.");
        if (target.pendingPreview)
          throw Error("Complete the pending image review first.");
        const reused = target.tabs.some((t) => t.preview?.root === ctx.root);
        session.focus(target);
        const imageReview = presentPreview(target, info);
        const included = info.operations.some((o) => o.id === focus);
        return safe({
          ...contextInfo(ctx),
          opened: !imageReview,
          imageReview,
          reused: !imageReview && reused,
          displayed: saved ? "saved" : "draft",
          ...(focus
            ? { focused: !imageReview && included, excluded: !included }
            : {}),
        });
      }
      case "dismiss_swagger_finding": {
        need(a, "validate_swagger");
        const ctx = await swaggerContext(c, clients, a, args);
        const report = validateSwagger(ctx, args.format, {
          includeDismissed: true,
        });
        const finding = report.diagnostics.find(
          (d) => d.key && d.key === args.key && d.severity !== "error",
        );
        if (!finding || args.version !== report.version)
          throw Error("Finding changed. Validate again.");
        await approve({ finding, dismiss: args.dismiss });
        await c.call("/swagger-dismissals", {
          root: ctx.root,
          key: finding.key,
          version: report.version,
          dismiss: args.dismiss,
        });
        window.dispatchEvent(new Event("swagger-dismissals"));
        return { key: finding.key, dismissed: args.dismiss };
      }
      case "validate_swagger":
        return safe(
          validateSwagger(
            await swaggerContext(c, clients, a, args),
            args.format,
            args,
          ),
        );
      case "get_swagger_configuration":
        return safe(
          configuration(
            await swaggerContext(c, clients, a, args),
            args,
            a.visibility,
          ),
        );
      case "export_definitions":
        return output(await c.call<Snapshot>("/exchange"), args);
      case "stage_swagger_setup":
      case "apply_changes": {
        const key = String(args.proposal),
          p = currentProposal(this.proposals, key, w, lib.version);
        const setup = p.setup,
          stage = name === "stage_swagger_setup";
        if (stage !== (setup?.source === "draft"))
          throw Error(
            "Use stage_swagger_setup for draft proposals and apply_changes for saved changes.",
          );
        if (setup?.blocked || (!p.plan.changes.length && setup))
          throw Error("Resolve conflicts and select changes before applying.");
        const freshClients = () =>
          session.clients.filter((x) => x.workspace === w);
        const dirty = () =>
          freshClients().some((x) =>
            x.tabs.some(
              (t) =>
                (t.modified || t.saving || t.conflict) &&
                p.plan.changes.some((u) => u.id === t.item.id),
            ),
          );
        if (setup && stage) {
          const ctx = await swaggerContext(c, clients, a, setup.args, "draft");
          if (
            p.plan.version !== ctx.saved.version ||
            this.proposals.get(key) !== p
          )
            throw Error("Stale proposal. Preview again.");
          assertFresh(ctx, setup);
          const { items, books } = checkDraftPlan(ctx, p.plan, a);
          this.proposals.delete(key);
          await approve({
            label: tr("Stage Swagger UI drafts"),
            review: setup.summary,
          });
          let client = ctx.client;
          if (!client) {
            if (freshClients().length)
              throw Error("Workspace opened. Preview again.");
            session.open(w);
            client = session.active;
            if (!client || client.workspace !== w)
              throw Error("Open the workspace first.");
          }
          await client.refresh();
          const target = client;
          const pending = await target.stagePublication(
            items,
            p.plan.version,
            books,
            () =>
              !controller.signal.aborted &&
              !session.locked &&
              !session.recovery &&
              p.expires >= Date.now() &&
              session.clients.includes(target) &&
              draftStamp({ ...ctx, client: target }) === setup.stamp,
          );
          return safe({
            staged: pending.map(({ tab, before }) => {
              this.undo.set(tab, { item: before, revision: revision(tab) });
              return describe(tab, target);
            }),
          });
        }
        if (setup) {
          const snapshot = await c.call<Snapshot>("/exchange");
          if (
            snapshot.version !== p.plan.version ||
            this.proposals.get(key) !== p
          )
            throw Error("Workspace changed. Preview again.");
          checkPlan(a, snapshot, p.plan);
          if (dirty())
            throw Error(
              "Unsaved changes overlap this setup. Use a draft proposal or resolve them first.",
            );
        }
        this.proposals.delete(key);
        await approve(
          setup
            ? { label: tr("Save Swagger UI setup"), review: setup.summary }
            : {
                label: p.label,
                changes: p.plan.changes,
                delete: p.plan.remove.map(
                  (id) => lib.entries.find((i) => i.id === id)?.name ?? id,
                ),
              },
          p.review,
        );
        if (p.expires < Date.now()) throw Error("Proposal expired.");
        if (setup && dirty()) throw Error("Draft changed. Preview again.");
        const applied = await c.call<{ version: number }>("/exchange", p.plan);
        return {
          ...applied,
          applied: true,
          items: p.plan.changes.map((i) => ({ id: i.id, name: i.name })),
        };
      }
      case "undo_changes": {
        const records = await c.call<ImportRecord[]>("/imports");
        const audit = await c.call<WorkspaceAudit[]>("/changes");
        const latest = records.find(
          (r) => r.version === lib.version && !r.undone,
        );
        if (
          !latest ||
          args.version !== lib.version ||
          !audit.some(
            (r) => r.version === lib.version && r.operation === "exchange",
          )
        )
          throw Error("No current MCP batch to undo.");
        for (const key of [
          "create",
          "update",
          "move",
          "delete",
          "variables",
          "scripts",
          "documentation",
          "examples",
        ])
          need(a, key);
        await approve(latest, true);
        return c.call("/imports/" + latest.id + "/undo", {});
      }
      case "list_drafts":
        return tabs.map(({ t, client }) => describe(t, client));
      case "get_draft": {
        if (!live) throw Error("Draft unavailable.");
        const { t, client } = live;
        return safe({
          ...describe(t, client),
          item: t.item,
          files: a.methods.includes("use_files") ? bindings(t) : undefined,
          override: t.alternative,
          authChoice: t.authChoice,
          timeout: t.timeout,
          verify: t.verify,
        });
      }
      case "create_draft": {
        const kind = typeof args.kind === "string" ? args.kind : "request";
        if (!["collection", "folder", "request", "environment"].includes(kind))
          throw Error("Invalid draft kind.");
        const original = args.id
          ? await saved()
          : newItem(
              kind as Kind,
              typeof args.parent === "string" ? args.parent : null,
            );
        if (!args.id)
          inheritProtocol(original, lineage(lib.entries, original.parent));
        const item = patch(original, args.patch);
        fields(a, original, item);
        await c.call("/validate", item);
        await approve(item);
        if (!clients.length) session.open(w);
        const client =
          clients.find((x) => x.visible) ?? clients[0] ?? session.active;
        if (client?.workspace !== w) throw Error("Open a workspace tab.");
        if (original.settings.variables.some((v) => v.secure)) {
          const current = await client.call<Item>("/items/" + original.id);
          if (current.revision !== original.revision)
            throw Error("Stale saved revision.");
          for (const def of [original, item])
            def.settings.variables = def.settings.variables.map((v) =>
              v.secure
                ? (current.settings.variables.find(
                    (x) => x.secureId === v.secureId,
                  ) ?? v)
                : v,
            );
        }
        const t = makeTab(item, true);
        t.saved = args.id ? original : null;
        t.modified = !args.id || !!args.patch;
        client.tabs.push(t);
        client.focus(t);
        session.focus(client);
        await restoreBindings(client, t);
        return describe(t, client);
      }
      case "pick_file":
      case "save_draft":
      case "discard_draft":
      case "undo_draft":
      case "update_draft": {
        assertCurrent();
        if (!live) throw Error("Missing draft.");
        const { t, client } = live;
        if (t.running) throw Error("Draft busy.");
        if (name === "discard_draft") {
          await approve(t.item, true);
          assertCurrent();
          client.drop(t);
          return { closed: true };
        }
        if (name === "pick_file") {
          need(a, "use_files");
          const slot = String(args.slot);
          if (!slots(t.item.request, true).includes(slot))
            throw Error("Unknown file slot.");
          await approve({ request: t.item.name, slot }, true);
          const [binding] = await native<Binding[]>(c, "pick");
          assertCurrent();
          if (!binding) throw Error("Selection cancelled.");
          t.files.set(slot, binding);
          client.patch(t, { generation: revision(t) + 1 });
          await remember(client, t, slot, binding);
          return bindings(t);
        }
        if (name === "save_draft") {
          if (t.conflict) throw Error("Resolve the draft conflict first.");
          need(a, t.item.id ? "update" : "create");
          fields(a, t.saved ?? undefined, t.item);
          await approve(t.item);
          assertCurrent();
          client.patch(t, { saving: true });
          try {
            const payload = structuredClone(t.item);
            payload.settings.variables = payload.settings.variables.map((v) =>
              v.secure ? { ...v, value: "", hasValue: !!v.value } : v,
            );
            const item = await c.call<Item>("/items", payload);
            item.settings.variables = item.settings.variables.map((v) =>
              v.secure
                ? (t.item.settings.variables.find(
                    (x) => x.secureId === v.secureId,
                  ) ?? v)
                : v,
            );
            if (revision(t) !== args.revision)
              throw Error(
                "Saved the prior draft. Preserve the newer edits and refresh.",
              );
            client.replace(t, item);
            for (const [slot, b] of t.files) await remember(client, t, slot, b);
            await client.refresh();
          } finally {
            client.patch(t, { saving: false });
          }
        } else {
          const undo = this.undo.get(t);
          if (name === "undo_draft" && undo?.revision !== revision(t))
            throw Error("No current edit to undo.");
          const item =
            name === "undo_draft" && undo
              ? undo.item
              : patch(t.item, args.patch);
          fields(a, t.item, item);
          await c.call("/validate", item);
          await approve({ before: t.item, after: item });
          assertCurrent();
          const old = t.item;
          client.edit(t, item);
          if (name === "undo_draft") this.undo.delete(t);
          else this.undo.set(t, { item: old, revision: revision(t) });
        }
        return describe(t, client);
      }
      case "list_history":
        return page(await local<unknown[]>("history", null, w), args);
      case "get_history": {
        const h = await local<HistoryEntry | null>(
          "read",
          null,
          w,
          String(args.id),
        );
        if (!h) throw Error("History unavailable.");
        return {
          time: h.time,
          request: safe(h.item),
          response: view(a, h.result),
          failure:
            a.visibility === "Metadata only" ? !!h.failure : safe(h.failure),
        };
      }
      case "get_result":
      case "read_response":
      case "cancel_request": {
        const run = this.runs.get(String(args.run));
        if (live) need(a, "get_draft");
        const t = run?.c.workspace === w ? run.t : live?.t;
        if (!t) throw Error("Run unavailable.");
        if (name === "get_result") return report(a, t);
        if (name === "read_response") return range(c, t, a, args);
        if (!run || run.c.workspace !== w) throw Error("No matching MCP run.");
        await approve({ run: args.run });
        run.stop.abort();
        return { cancelled: true };
      }
    }
    if (
      ![
        "preview_request",
        "send_request",
        "oauth_status",
        "oauth_grant",
      ].includes(name)
    )
      throw Error("Unknown tool.");
    if (args.draft) {
      need(a, "get_draft");
      if (!live) throw Error("Draft unavailable.");
      if (name === "send_request" || name === "oauth_grant") assertCurrent();
    }
    if (args.id && args.draft) throw Error("Choose a saved item or draft.");
    const original =
      live?.t.item ?? (args.id ? await saved() : newItem("request"));
    if (
      !live &&
      args.revision !== undefined &&
      original.revision !== args.revision
    )
      throw Error("Stale saved revision.");
    const item = patch(original, args.patch);
    if (
      live?.t.alternative &&
      args.patch &&
      ["body", "mode", "payload", "form"].some((k) =>
        Object.hasOwn((args.patch as Args).request ?? {}, k),
      )
    )
      throw Error("Clear the draft’s temporary body before patching its body.");
    if (
      live?.t.authChoice &&
      (args.patch as { settings?: { auth?: unknown } } | undefined)?.settings
        ?.auth
    )
      throw Error(
        "Clear the draft’s temporary authorization before patching authentication.",
      );
    fields(a, original, item);
    if (item.kind !== "request") throw Error("Choose a request.");
    const t = makeTab(item, false);
    c.automationEnvironment =
      args.environment === undefined
        ? live
          ? live.client.environmentFor(live.t.item)
          : c.environmentFor(item)
        : args.environment === null
          ? null
          : (args.environment as string);
    if (live) {
      t.authChoice = live.t.authChoice;
      t.alternative = live.t.alternative;
      t.verify = live.t.verify;
      t.timeout = live.t.timeout;
      c.sessions = live.client.sessions;
    }
    if (typeof args.timeout === "number") t.timeout = args.timeout;
    if (t.authChoice)
      t.item = {
        ...t.item,
        settings: { ...t.item.settings, auth: t.authChoice },
      };
    if (t.alternative) {
      const { body, mode, form, payload } = t.alternative;
      t.item = {
        ...t.item,
        request: {
          ...t.item.request,
          body,
          mode,
          form,
          ...(payload ? { payload } : {}),
        },
      };
    }
    const env = c.environmentFor(item);
    if (name === "oauth_status" || name === "oauth_grant") {
      const auth = (op: string, stamp?: string, attempt?: string) =>
        c.call<OAuthStatus>("/oauth", {
          language: locale(),
          item: t.item,
          environment: env,
          withoutPersonal: !a.methods.includes("use_overrides"),
          op,
          stamp,
          attempt,
        });
      const status = await auth("status");
      let end = status;
      if (name === "oauth_grant") {
        const op = String(args.action);
        if (!["get", "refresh", "remove", "revoke"].includes(op))
          throw Error("Unknown OAuth operation.");
        await approve(
          {
            op,
            request: item.name,
            environment: env,
            provider: status.token,
            login: status.authorization,
            device: status.device,
            revoke: status.revoke,
            verify: status.verify,
          },
          true,
        );
        if (live) assertCurrent();
        end = await auth(op, status.stamp);
        try {
          if (end.code)
            await approve({ deviceCode: end.code, provider: end.url }, true);
          while (end.attempt) {
            await new Promise((resolve) => setTimeout(resolve, 750));
            controller.signal.throwIfAborted();
            end = await auth("poll", status.stamp, end.attempt);
          }
        } finally {
          if (end.attempt)
            await c
              .call(
                "/oauth",
                {
                  item: t.item,
                  environment: env,
                  op: "cancel",
                  attempt: end.attempt,
                },
                "POST",
                new AbortController().signal,
              )
              .catch(() => undefined);
        }
      }
      return {
        acquired: end.acquired,
        expires: end.expires,
        scope: end.scope,
        refreshable: end.refreshable,
        changed: end.changed,
        auto: end.auto,
        hasSecret: end.hasSecret,
      };
    }
    const automation = c.automation;
    if (!automation) throw Error("No execution session.");
    if (name === "preview_request") {
      const verify = tlsPolicy(
        c.tls,
        lineage(lib.entries, item.parent),
        t.verify,
      ).verify;
      return c.call("/execute", {
        item: t.item,
        verify,
        environment: env,
        timeout: t.timeout,
        automation: { preview: true },
        expectedVersion: automation.version,
        withoutPersonal: !automation.overrides,
      });
    }
    await approve({
      item: t.item,
      environment: env,
      scripts: !args.skipScripts,
      attachments: (args.attachments as Args[] | undefined)?.map((x) => x.name),
    });
    if (live) assertCurrent();
    supplied(args, t, a);
    if (a.methods.includes("use_files")) {
      if (live) {
        t.files = new Map(live.t.files);
        for (const slot of slots(t.alternative ?? item.request)) {
          const once = live.t.next.get(slot);
          if (once && !t.next.has(slot)) t.next.set(slot, once);
        }
      } else await restoreBindings(c, t);
    }
    const missing = slots(t.alternative ?? item.request).filter(
      (slot) => !t.next.has(slot) && !t.files.has(slot),
    );
    if (missing.length) {
      if (!live) clearFiles(c, t);
      return { error: "File binding required.", missing };
    }
    for (const [id, r] of this.runs)
      if (this.runs.size >= 20 && !r.t.running) this.release(id, r);
    if (this.runs.size >= 20) throw Error("Too many active runs.");
    const onceTokens: string[] = [];
    if (live) {
      assertCurrent();
      for (const [slot, b] of t.next)
        if (b.token && live.t.next.get(slot) === b) {
          onceTokens.push(b.token);
          live.t.next.delete(slot);
        }
      if (onceTokens.length)
        live.client.patch(live.t, { generation: revision(live.t) + 1 });
    }
    const id = automation.run;
    event.run = id;
    this.runs.set(id, { c, t, stop: controller });
    const done = c.send(t, args.skipScripts === true).finally(() => {
      if (!live) clearFiles(c, t);
      for (const token of onceTokens)
        void native(c, "forget", token).catch(() => undefined);
      for (const client of clients) {
        client.historyVersion++;
        client.notify();
      }
      if (controller.signal.aborted) release(c, t.result?.download);
    });
    if (args.background) {
      void done.catch(() => undefined);
      return { run: id, started: true };
    }
    await done;
    if (t.failure) event.outcome = "Execution failed";
    return { run: id, ...report(a, t) };
  }
}
