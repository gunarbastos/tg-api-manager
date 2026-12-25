import { tr } from "../i18n";
import type { Snapshot } from "../../../../common/api/interchange";
import type { Client } from "../client";
import { decide, problem } from "../feedback";
import { errorMessage } from "../platform";
import { forPreview } from "./assets";
import { branch, configure, overlay, publicationDrafts } from "./publication";
import { OperationError } from "./spec";
import { generate, initial } from "./write";

export interface SwaggerPreview extends Pick<
  ReturnType<typeof generate>,
  "assets" | "embedded" | "operations" | "issues"
> {
  root: string;
  focus: string;
  title: string;
  key: string;
  data: unknown;
  saved: boolean;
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
    let out: ReturnType<typeof generate>;
    try {
      out = generate(s, new Set([root, ...rows.map((r) => r.unit.id)]), {
        ...initial,
        format: "OpenAPI 3.2.0",
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : errorMessage(e);
      const target = e instanceof OperationError ? e : undefined;
      const empty = !rows.some(
        ({ unit, blocked }) =>
          unit.kind === "request" &&
          !blocked &&
          unit.settings.book?.publish?.included,
      );
      const setup = () => {
        c.setupSwagger(root, scope, target?.id ?? focus);
      };
      const review = () => {
        c.run(() => configure(c, scope));
      };

      if (
        await decide({
          title: tr("Cannot preview Swagger UI"),
          message: empty
            ? tr("No requests are included in") + " " + api.name + "."
            : message,
          cancel: tr("Close"),
          alternative: empty
            ? { label: "Review operations", action: review }
            : { label: "Set up Swagger UI", action: setup },
          accept:
            target?.section === "Parameters"
              ? tr("Edit parameters")
              : target
                ? tr("Edit path")
                : empty
                  ? tr("Set up Swagger UI")
                  : tr("Review operations"),
        })
      ) {
        if (empty) setup();
        else await configure(c, target?.id ?? scope, target?.section);
      }
      return;
    }
    const { data, assets, embedded, operations, issues } = out;
    const info = {
      root,
      focus,
      title: api.name + " · Swagger UI",
      key: crypto.randomUUID(),
      data: forPreview(data, assets),
      saved: saved || !drafts.length,
      assets,
      embedded,
      operations,
      issues,
    };
    if (embedded.length || Object.keys(assets).length) {
      c.reviewPreview(info);
    } else c.preview(info);
  });
}
