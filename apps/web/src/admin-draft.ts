import { useEffect, useState } from "react";
import {
  smtpDefaults,
  type AdministrationChanges,
  type Directory,
  type ProviderConfig,
} from "../../../common/api/accounts";
import { api, errorMessage } from "./api";
import { problem } from "./feedback";
import type { AdminCategory } from "./Administration";

export const blankProvider = {
  key: "",
  label: "",
  issuer: "",
  client: "",
  background: "#ffffff",
  foreground: "#1f1f1f",
  icon: "",
  enabled: false,
  callback: "",
  github: false,
  registration: false,
  secret: "",
};
type ProviderDraft = ProviderConfig & { secret: string };
function init(directory: Directory) {
  return {
    directory,
    policy: directory.policy,
    registration: directory.registration,
    smtp: directory.smtp,
    password: "",
    recipient: "",
    providers: directory.providers.map((p) => ({ ...p, secret: "" })),
    selected: -1,
    readingIcon: false,
  };
}
type Draft = ReturnType<typeof init>;
export type AdminEditor = Draft & {
  update: (patch: Partial<Draft>) => void;
  editProvider: (provider: ProviderDraft) => void;
};

// Keep one in-memory draft for the lifetime of Settings, independent of the
// mounted categories, search results and immediate directory operations.
export function useAdminDraft(visible: boolean): AdminEditor | undefined {
  const [draft, set] = useState<Draft>();
  const load = visible && !draft;
  useEffect(() => {
    if (!load) return;
    let active = true;
    void api<Directory>("/admin", {})
      .then((directory) => {
        if (active) set(init(directory));
      })
      .catch((e: unknown) => {
        if (active) problem(errorMessage(e));
      });
    return () => {
      active = false;
    };
  }, [load]);
  if (!draft) return;
  function update(patch: Partial<Draft>) {
    set((old) => old && { ...old, ...patch });
  }
  function editProvider(provider: ProviderDraft) {
    set((old) => {
      if (!old) return old;
      const providers = [...old.providers];
      const selected = old.selected < 0 ? providers.length : old.selected;
      providers[selected] = provider;
      return { ...old, selected, providers };
    });
  }
  return { ...draft, update, editProvider };
}

function different(a: object, b: object) {
  return Object.entries(a).some(([k, v]) => v !== Reflect.get(b, k));
}
export function adminChanges(d: Draft): AdministrationChanges | undefined {
  const changes: AdministrationChanges = {};
  const original = d.directory;
  if (different(d.policy, original.policy)) changes.policy = d.policy;
  if (different(d.registration, original.registration))
    changes.registration = d.registration;
  if (!d.smtp) {
    if (original.smtp) changes.smtp = null;
  } else if (d.password || different(d.smtp, original.smtp ?? smtpDefaults)) {
    changes.smtp = { ...d.smtp, password: d.password };
  }
  const providers: AdministrationChanges["providers"] = [];
  for (const p of original.providers) {
    if (!d.providers.some((x) => x.callback === p.callback))
      providers.push({ key: p.key, remove: true });
  }
  for (const p of d.providers) {
    const old = original.providers.find((x) => x.callback === p.callback);
    if (!old || different(p, { ...old, secret: "" })) providers.push(p);
  }
  if (providers.length) changes.providers = providers;
  return Object.keys(changes).length ? changes : undefined;
}

type Issue = {
  page: AdminCategory;
  field: string;
  message: string;
  provider?: number;
};
export function adminIssue(
  d: Draft,
  changes: AdministrationChanges,
): Issue | undefined {
  const { policy, registration, smtp } = changes;
  if (policy) {
    const field = [
      "hours",
      "rememberHours",
      "rotate",
      "days",
      "total",
    ] as const;
    const bad = field.find(
      (k) => !Number.isInteger(policy[k]) || policy[k] < 1 || policy[k] > 87600,
    );
    if (bad || policy.total < policy.rotate)
      return {
        page: "Sessions and service logs",
        field: bad ?? "total",
        message: "Check session durations and logging limits.",
      };
  }
  if (registration) {
    for (const k of ["verificationHours", "temporaryHours"] as const) {
      if (
        !Number.isInteger(registration[k]) ||
        registration[k] < (k === "verificationHours" ? 1 : 0) ||
        registration[k] > 87600
      )
        return {
          page: "Registration",
          field: k,
          message: "Check registration settings.",
        };
    }
    if (registration.domains.includes("@"))
      return {
        page: "Registration",
        field: "domains",
        message: "Enter email domains without @.",
      };
  }
  if (smtp) {
    if (
      !smtp.host.trim() ||
      !Number.isInteger(smtp.port) ||
      smtp.port < 1 ||
      smtp.port > 65535
    )
      return {
        page: "Email",
        field: smtp.host.trim() ? "port" : "host",
        message: "Check SMTP host, port and encryption.",
      };
    const sender = document.createElement("input");
    sender.type = "email";
    sender.required = true;
    sender.value = smtp.sender;
    if (!sender.validity.valid)
      return {
        page: "Email",
        field: "sender",
        message: "Enter a valid email address.",
      };
  } else if (
    smtp === null &&
    (d.registration.verify || d.registration.notify)
  ) {
    return {
      page: "Registration",
      field: d.registration.verify ? "verify" : "notify",
      message:
        "Resolve pending verification and turn off verification and notifications first.",
    };
  }
  if (changes.providers) {
    for (const [provider, p] of d.providers.entries()) {
      const issue = (field: string, message: string): Issue => ({
        page: "Authentication providers",
        field,
        message,
        provider,
      });
      if (!/^[a-z0-9][a-z0-9-]{2,49}$/.test(p.key))
        return issue(
          "key",
          "Use a lowercase provider key (3–50 letters, digits or hyphens).",
        );
      if (
        !p.callback &&
        (d.directory.providers.some((x) => x.key === p.key) ||
          d.providers.some((x, i) => i < provider && x.key === p.key))
      )
        return issue("key", "Provider keys must be unique.");
      if (!p.label.trim()) return issue("label", "Missing or invalid field.");
      if (URL.parse(p.issuer)?.protocol !== "https:")
        return issue("issuer", "Use a valid HTTPS issuer.");
      if (!p.client.trim()) return issue("client", "Missing or invalid field.");
      if (!p.callback && !p.secret.trim())
        return issue("secret", "Enter the client secret.");
    }
  }
  return undefined;
}
