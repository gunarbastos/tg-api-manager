import { account } from "./account-preferences";
import type { Tab } from "./client";
import type { Item } from "../../../common/api/rest";

export function requestPane(method: Item["request"]["method"]) {
  return method === "GET" || method === "DELETE"
    ? account.getTab
    : account.otherTab;
}
export function makeTab(item: Item, modified: boolean): Tab {
  return {
    files: new Map(),
    next: new Map(),
    key: crypto.randomUUID(),
    item,
    saved: modified ? null : item,
    modified,
    conflict: false,
    editing: modified,
    pane:
      item.kind === "request"
        ? item.request.mode === "SOAP" &&
          requestPane(item.request.method) === "Swagger UI"
          ? "WSDL Web"
          : requestPane(item.request.method)
        : item.kind === "collection" || item.kind === "folder"
          ? account.containerTab === "Swagger UI" && item.settings.protocol
            ? "WSDL Web"
            : account.containerTab
          : "Variables",
    timeout: account.timeout,
    verify: undefined,
    running: null,
    result: null,
    failure: "",
    saving: false,
  };
}
