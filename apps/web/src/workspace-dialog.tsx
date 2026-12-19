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
import { api, errorMessage, RequestError } from "./api";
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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector("input")?.focus();
  }, []);
  function choose(value: string) {
    setHex(value);
    if (workspaceColorPattern.test(value)) setColor(value.toLowerCase());
    setError("");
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
      setError("Enter a workspace name.");
      return;
    }
    if (!workspaceColorPattern.test(hex)) {
      setError("Enter a color in #RRGGBB format.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = workspace
        ? await api<WorkspaceResponse>(
            "/workspaces/" + workspace.id,
            input,
            "PATCH",
          )
        : await api<WorkspaceResponse>("/workspaces", input);
      if (workspace) {
        onSaved(saved.workspace);
        close();
      } else window.location.assign("/workspaces/" + saved.workspace.id);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401)
        window.location.reload();
      setError(errorMessage(err));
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
            {workspace ? "Edit workspace" : "Create workspace"}
          </h2>
          <button
            type="button"
            className="icon"
            aria-label="Close"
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
            aria-label="Choose icon and color"
            aria-expanded={expanded}
            aria-controls="picker"
            title="Choose icon and color"
            onClick={() => {
              setExpanded(!expanded);
            }}
          >
            <Badge workspace={{ icon, color }} />
            <Icon name="down" />
          </button>
          <label>
            Workspace name
            <input
              name="name"
              defaultValue={workspace?.name}
              required
              maxLength={100}
            />
          </label>
        </div>
        <div id="picker" hidden={!expanded}>
          <div className="picker-label">Icon</div>
          <div className="symbols" role="group" aria-label="Icon">
            {workspaceIcons.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={icon === key}
                aria-label={key}
                title={key}
                onClick={() => {
                  setIcon(key);
                }}
              >
                <Icon name={key} />
              </button>
            ))}
          </div>
          <div className="picker-label">Color</div>
          <div className="swatches" role="group" aria-label="Color">
            {palette.map(([name, value]) => (
              <button
                key={value}
                type="button"
                aria-label={name}
                aria-pressed={value === color}
                title={name}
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
            <label htmlFor="hex">Custom color</label>
            <input
              aria-label="Custom color picker"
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
          Description <small>Optional</small>
          <textarea
            name="description"
            defaultValue={workspace?.description}
            rows={3}
            maxLength={1000}
          />
        </label>
        <div className="form-error" role="alert">
          {error}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {workspace ? "Save changes" : "Create workspace"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
