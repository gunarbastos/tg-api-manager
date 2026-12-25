import { tr, labelText } from "./i18n";
import { invalid, problem } from "./feedback";
import { prefix } from "./platform";
import { desktop } from "./platform";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import {
  workspaceIcons,
  workspaceColorPattern,
  type Workspace,
  type WorkspaceIcon,
  type WorkspaceAppearance,
  type WorkspaceResponse,
  type CreateWorkspaceRequest,
} from "../../../common/api/index.js";
import { api, errorMessage } from "./api";
import { field } from "./forms";
import { Icon } from "./icons";

const palette = [
  ["Blue", "#84adff"],
  ["Teal", "#60d4c3"],
  ["Green", "#9bd781"],
  ["Yellow", "#ffda70"],
  ["Orange", "#ffba7c"],
  ["Red", "#ff8585"],
  ["Pink", "#ff99bb"],
  ["Purple", "#baa2ff"],
] as const;

function background(color: string) {
  // Dark custom strokes need a light tile. Keep the selected stroke unchanged.
  const [r, g, b] = [1, 3, 5].map(
    (i) => Number.parseInt(color.slice(i, i + 2), 16) / 255,
  );
  const linear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance =
    0.2126 * linear(r ?? 0) + 0.7152 * linear(g ?? 0) + 0.0722 * linear(b ?? 0);
  return luminance < 0.18
    ? "#e4e8f0"
    : "color-mix(in srgb, currentColor 14%, #121417)";
}

export function Badge({ workspace }: { workspace: WorkspaceAppearance }) {
  return (
    <span
      className="badge"
      style={{
        color: workspace.color,
        background: background(workspace.color),
      }}
    >
      <Icon name={workspace.icon} />
    </span>
  );
}

export function WorkspaceDialog({
  workspace,
  onClose,
  onSaved,
}: {
  workspace: Workspace | null;
  onClose: () => void;
  onSaved: (saved: Workspace) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [icon, setIcon] = useState<WorkspaceIcon>(workspace?.icon ?? "box");
  const [color, setColor] = useState<string>(
    () =>
      workspace?.color ??
      palette[Math.floor(Math.random() * palette.length)]?.[1] ??
      "#84adff",
  );
  const [hex, setHex] = useState(color);
  const [expanded, setExpanded] = useState(false);

  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector("input")?.focus();
  }, []);
  function choose(value: string) {
    setHex(value);
    if (workspaceColorPattern.test(value)) setColor(value.toLowerCase());
  }
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const input: CreateWorkspaceRequest = {
      name: field(data, "name").trim(),
      description: field(data, "description").trim(),
      icon,
      color,
    };
    if (!input.name) {
      invalid(tr("Enter a workspace name."), 'input[name="name"]');
      return;
    }
    if (!workspaceColorPattern.test(hex)) {
      setExpanded(true);
      invalid(tr("Use #RRGGBB."), "#hex");
      return;
    }
    setBusy(true);

    try {
      const saved = workspace
        ? await api<WorkspaceResponse>(
            "/workspaces/" + workspace.id,
            input,
            "PATCH",
          )
        : await api<WorkspaceResponse>("/workspaces", input);
      if (workspace || desktop) {
        onSaved(saved.workspace);
        close();
      } else
        window.location.assign(prefix + "/workspaces/" + saved.workspace.id);
    } catch (err) {
      problem(errorMessage(err), tr("Couldn’t save workspace"));
      setBusy(false);
    }
  }
  function close() {
    ref.current?.close();
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          void submit(e);
        }}
        noValidate
      >
        <div className="line">
          <h2 id="dialog-title">
            {workspace ? tr("Edit workspace") : tr("Create workspace")}
          </h2>
          <button
            type="button"
            className="icon"
            aria-label={tr("Close")}
            disabled={busy}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="name-line">
          <button
            type="button"
            className="appearance"
            aria-label={tr("Choose icon and color")}
            aria-expanded={expanded}
            aria-controls="picker"
            title={tr("Choose icon and color")}
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            <Badge workspace={{ icon, color }} />
            <Icon name="down" />
          </button>
          <label>
            {tr("Workspace name")}
            <input name="name" defaultValue={workspace?.name} maxLength={100} />
          </label>
        </div>
        <div id="picker" hidden={!expanded}>
          <div className="picker-label">{tr("Icon")}</div>
          <div className="symbols" role="group" aria-label={tr("Icon")}>
            {workspaceIcons.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={icon === key}
                aria-label={labelText(key)}
                title={labelText(key)}
                onClick={() => {
                  setIcon(key);
                }}
              >
                <Icon name={key} />
              </button>
            ))}
          </div>
          <div className="picker-label">{tr("Color")}</div>
          <div className="swatches" role="group" aria-label={tr("Color")}>
            {palette.map(([name, value]) => (
              <button
                key={value}
                type="button"
                aria-label={tr(name)}
                aria-pressed={value === color}
                title={tr(name)}
                style={{ background: value }}
                onClick={() => {
                  choose(value);
                }}
              >
                {value === color && <Icon name="check" />}
              </button>
            ))}
          </div>
          <div className="custom">
            <label htmlFor="hex">{tr("Custom color")}</label>
            <input
              aria-label={tr("Custom color picker")}
              type="color"
              value={color}
              onChange={(e) => {
                choose(e.target.value);
              }}
            />
            <input
              id="hex"
              value={hex}
              spellCheck={false}
              aria-invalid={!workspaceColorPattern.test(hex)}
              onChange={(e) => {
                choose(e.target.value);
              }}
            />
          </div>
        </div>
        <label>
          {tr("Description") + " "}
          <small>{tr("Optional")}</small>
          <textarea
            name="description"
            defaultValue={workspace?.description}
            rows={3}
            maxLength={1000}
          />
        </label>

        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {tr("Cancel")}
          </button>
          <button className="primary" disabled={busy}>
            {workspace ? tr("Save changes") : tr("Create workspace")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
