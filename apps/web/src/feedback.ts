import { tr, notice } from "./i18n";
import type { WarningKey } from "../../../common/api/preferences";
import { account } from "./account-preferences";
import { platform, desktop, prefix, call } from "./platform";

export const defaultFeedback = {
  loadRemote: false,
  allow: "",
  block: "",
};
export type FeedbackOptions = typeof defaultFeedback;
function storageKey() {
  return JSON.stringify([
    "tgam-feedback",
    desktop ? platform.server : prefix,
    platform.user,
  ]);
}
export function readFeedback(): FeedbackOptions {
  const prefs = { ...defaultFeedback };
  try {
    const raw: unknown = JSON.parse(
      localStorage.getItem(storageKey()) ?? "null",
    );
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>))
        if (
          Object.hasOwn(prefs, k) &&
          typeof v === typeof Reflect.get(prefs, k)
        )
          Object.assign(prefs, { [k]: v });
    }
  } catch {
    /* Storage can be disabled. Keep remote resources blocked by default. */
  }
  return prefs;
}
export function saveFeedback(value: FeedbackOptions) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(value));
    window.dispatchEvent(new Event("tgam-feedback"));
    return true;
  } catch {
    toast(tr("Couldn’t save remote content preferences."));
    return false;
  }
}

export async function muteWarning(key: WarningKey) {
  try {
    await call("/settings", { preferences: { [key]: false } });
    account[key] = false;
  } catch {
    toast(tr("Couldn’t save this warning preference."));
  }
}
function button(label: string, action: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = notice(label);
  el.addEventListener("click", action);
  return el;
}
interface Decision {
  title: string;
  message?: string;
  groups?: { title: string; items: string[] }[];
  accept?: string;
  cancel?: string;
  alternative?: { label: string; action: () => void };
  optOut?: WarningKey;
  signal?: AbortSignal;
}

// Use the native top layer so an error inside an existing modal has its own
// focus trap. Dismissing a question (including Escape) never accepts it.
export function decide(input: Decision) {
  return new Promise<boolean>((resolve) => {
    if (input.signal?.aborted) {
      resolve(false);
      return;
    }
    const dialog = document.createElement("dialog");
    dialog.className = "feedback-dialog";
    dialog.setAttribute("aria-label", notice(input.title));
    if (!input.accept) dialog.setAttribute("role", "alertdialog");
    const title = document.createElement("h2");
    title.textContent = notice(input.title);
    dialog.append(title);
    if (input.message) {
      const detail = document.createElement("p");
      detail.textContent = notice(input.message);
      dialog.append(detail);
    }
    for (const group of input.groups ?? []) {
      if (!group.items.length) continue;
      const heading = document.createElement("h3");
      heading.textContent =
        notice(group.title) + " (" + String(group.items.length) + ")";
      const list = document.createElement("ul");
      for (const text of group.items) {
        const item = document.createElement("li");
        item.textContent = text;
        list.append(item);
      }
      dialog.append(heading, list);
    }
    const mute = document.createElement("input");
    if (input.optOut) {
      const label = document.createElement("label");
      label.className = "check";
      mute.type = "checkbox";
      label.append(mute, tr("Don’t ask again for this warning"));
      dialog.append(label);
    }
    const actions = document.createElement("footer");
    const dismiss = () => {
      dialog.close();
    };
    if (input.accept) actions.append(button(input.cancel ?? "Cancel", dismiss));
    if (input.alternative)
      actions.append(
        button(input.alternative.label, () => {
          dialog.close("alternative");
        }),
      );
    const accept = button(input.accept ?? "OK", () => {
      dialog.close("yes");
    });
    accept.className = "primary";
    actions.append(accept);
    dialog.append(actions);
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        input.signal?.removeEventListener("abort", dismiss);
        if (dialog.returnValue === "alternative" && !input.signal?.aborted)
          input.alternative?.action();
        const yes = dialog.returnValue === "yes" && !input.signal?.aborted;
        if (yes && mute.checked && input.optOut) void muteWarning(input.optOut);
        resolve(yes);
      },
      { once: true },
    );
    input.signal?.addEventListener("abort", dismiss, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}
const openErrors = new Set<string>();
export function problem(message: string, title = "Action failed") {
  if (!message || openErrors.has(message)) return;
  openErrors.add(message);
  void decide({ title, message }).finally(() => openErrors.delete(message));
}

export async function copyText(
  text: string,
  failure = "Couldn’t copy the text.",
) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    problem(failure, tr("Copy failed"));
  }
}
export function clearFeedback() {
  document
    .querySelectorAll<HTMLDialogElement>("dialog.feedback-dialog[open]")
    .forEach((dialog) => {
      dialog.close("cancel");
    });
  document.querySelectorAll(".feedback-stack").forEach((stack) => {
    stack.remove();
  });
}
function surface() {
  return (
    document.activeElement?.closest("dialog[open]") ??
    Array.from(document.querySelectorAll("dialog[open]")).at(-1) ??
    document.body
  );
}
export function toast(
  message: string,
  action?: { label: string; run: () => void },
) {
  if (!message) return;
  message = notice(message);
  const host = surface();
  let stack = host.querySelector<HTMLElement>(":scope > .feedback-stack");
  if (!stack) {
    stack = document.createElement("div");
    stack.className = "feedback-stack";
    host.append(stack);
  }
  if (
    Array.from(stack.children).some(
      (el) => el.firstChild?.textContent === message,
    )
  )
    return;
  const item = document.createElement("div");
  item.className = "feedback-toast";
  const text = document.createElement("span");
  text.setAttribute("role", "status");
  text.textContent = message;
  item.append(text);
  let timer: number;
  function dismiss() {
    window.clearTimeout(timer);
    item.remove();
    if (!stack?.childElementCount) stack?.remove();
  }
  function schedule() {
    window.clearTimeout(timer);
    if (!item.matches(":hover,:focus-within"))
      timer = window.setTimeout(dismiss, action ? 8000 : 4500);
  }
  if (action)
    item.append(
      button(action.label, () => {
        dismiss();
        action.run();
      }),
    );
  const close = button("×", dismiss);
  close.setAttribute("aria-label", tr("Dismiss"));
  item.append(close);
  item.addEventListener("pointerenter", () => {
    window.clearTimeout(timer);
  });
  item.addEventListener("pointerleave", schedule);
  item.addEventListener("focusin", () => {
    window.clearTimeout(timer);
  });
  item.addEventListener("focusout", () => {
    queueMicrotask(schedule);
  });
  stack.append(item);
  if (host instanceof HTMLDialogElement) {
    const rect = host.getBoundingClientRect();
    stack.style.top = String(Math.max(8, rect.top + 12)) + "px";
    stack.style.right =
      String(Math.max(8, window.innerWidth - rect.right + 12)) + "px";
    stack.style.bottom = "auto";
  }
  schedule();
}

// Keep the visual cue after the toast fades, until the user edits the field.
export function invalid(message: string, selector: string) {
  toast(message);
  const host = surface();
  requestAnimationFrame(() => {
    const element = host.querySelector<HTMLElement>(selector);
    if (!element || element.getAttribute("aria-invalid") === "true") return;
    element.setAttribute("aria-invalid", "true");
    const clear = () => {
      element.removeAttribute("aria-invalid");
      element.removeEventListener("input", clear);
      element.removeEventListener("change", clear);
      element.removeEventListener("click", clear);
    };
    if (element.matches("button"))
      element.addEventListener("click", clear, { once: true });
    element.addEventListener("input", clear, { once: true });
    element.addEventListener("change", clear, { once: true });
    element.scrollIntoView({ block: "nearest" });
  });
}

// This input never becomes part of the MCP command, review text or reply.
export function privateEntry(scope: string, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.className = "feedback-dialog";
    const heading = document.createElement("h2");
    heading.textContent = tr("Set secure variable");
    const label = document.createElement("label");
    label.textContent = scope;
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "new-password";
    input.maxLength = 65536;
    label.append(input);
    const actions = document.createElement("footer");
    const cancel = () => {
      dialog.close();
    };
    actions.append(
      button(tr("Cancel"), cancel),
      button(tr("Save"), () => {
        dialog.close("save");
      }),
    );
    dialog.append(heading, label, actions);
    document.body.append(dialog);
    dialog.onclose = () => {
      signal.removeEventListener("abort", cancel);
      if (!signal.aborted && dialog.returnValue === "save")
        resolve(input.value);
      else reject(Error("Cancelled."));
      input.value = "";
      dialog.remove();
    };
    signal.addEventListener("abort", cancel, { once: true });
    dialog.showModal();
  });
}
