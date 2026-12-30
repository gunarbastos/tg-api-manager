import { tr } from "../i18n";
import type { Snapshot } from "../../../../common/api/interchange";
import type { Client } from "../client";
import { decide, problem } from "../feedback";
import { errorMessage } from "../platform";
import { forPreview } from "./assets";
import { branch, configure, overlay, publicationDrafts } from "./publication";
import { OperationError } from "./spec";
import { compileDocument, initial } from "./write";

export interface SwaggerPreview extends Pick<
  ReturnType<typeof compileDocument>,
  "assets" | "embedded" | "operations" | "issues" | "diagnostics"
> {
  review: import("./Findings").ReviewData;
  wsdl?: boolean;
  root: string;
  focus: string;
  title: string;
  key: string;
  data: unknown;
  saved: boolean;
}

export function preparePreview(
  s: Snapshot,
  root: string,
  title: string,
  focus: string,
  saved: boolean,
): SwaggerPreview {
  const rows = branch(s.items, root);
  const wsdl = s.items.find((u) => u.id === root)?.settings.protocol === "SOAP";
  const out = compileDocument(
    s,
    new Set([root, ...rows.map((r) => r.unit.id)]),
    { ...initial, format: wsdl ? "WSDL" : "OpenAPI 3.2.0" },
  );
  const { data, assets, embedded, operations, issues } = out;
  return {
    review: {
      version: s.version,
      dismissed: s.dismissed,
      items: [
        { id: root, name: title },
        ...rows.map(({ unit: { id, name } }) => ({ id, name })),
      ],
    },
    diagnostics: out.diagnostics,
    root,
    focus,
    wsdl,
    title: title + (wsdl ? " · WSDL Web" : " · Swagger UI"),
    key: crypto.randomUUID(),
    data: wsdl ? data : forPreview(data, assets),
    saved,
    assets,
    embedded,
    operations,
    issues,
  };
}

export function presentPreview(c: Client, info: SwaggerPreview) {
  const review = !!(info.embedded.length || Object.keys(info.assets).length);
  if (review) c.reviewPreview(info);
  else c.preview(info);
  return review;
}

export function openPreview(
  c: Client,
  root: string,
  focus = "",
  saved = false,
  scope = root,
) {
  c.run(async () => {
    const snapshot = await c.call<Snapshot>("/exchange");
    const drafts = publicationDrafts(c, root);
    const s = saved ? snapshot : overlay(snapshot, drafts);
    const api = s.items.find((x) => x.id === root);
    if (!api) {
      problem(
        tr("This API is no longer available."),
        tr("Cannot preview Swagger UI"),
      );
      return;
    }
    const rows = branch(s.items, root);
    const soap = api.settings.protocol === "SOAP";
    let info: SwaggerPreview;
    try {
      info = preparePreview(s, root, api.name, focus, saved || !drafts.length);
    } catch (e) {
      const message = e instanceof Error ? e.message : errorMessage(e);
      const target = e instanceof OperationError ? e : undefined;
      const empty = !rows.some(
        ({ unit, blocked }) =>
          unit.kind === "request" &&
          !blocked &&
          (unit.settings.book?.wsdl ?? unit.settings.book?.publish)?.included,
      );
      const setup = () => {
        c.setupSwagger(root, scope, target?.id ?? focus);
      };
      const review = () => {
        c.run(() => configure(c, scope));
      };

      if (
        await decide({
          title: soap
            ? tr("Cannot preview WSDL Web")
            : tr("Cannot preview Swagger UI"),
          message: empty
            ? tr("No requests are included in") + " " + api.name + "."
            : message,
          cancel: tr("Close"),
          alternative: empty
            ? { label: "Review operations", action: review }
            : {
                label: soap ? "Set up WSDL Web" : "Set up Swagger UI",
                action: setup,
              },
          accept:
            target?.section === "Parameters"
              ? tr("Edit parameters")
              : target
                ? tr("Edit path")
                : empty
                  ? soap
                    ? tr("Set up WSDL Web")
                    : tr("Set up Swagger UI")
                  : tr("Review operations"),
        })
      ) {
        if (empty) setup();
        else await configure(c, target?.id ?? scope, target?.section);
      }
      return;
    }
    presentPreview(c, info);
  });
}
