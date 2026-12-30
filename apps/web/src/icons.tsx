import { tr } from "./i18n";
import { prefix } from "./platform";
const paths = {
  languages:
    "M2 5h12M8 2v3M12 5C11 11 7 15 2 17M5 8c1 3 3 5 6 7M12 22l5-13 5 13m-8-4h6",
  wand: "M3 18 15 6l3 3L6 21z M12 9l3 3M5 2v6M2 5h6m11-4v4m-2-2h4m-2 11v6m-3-3h6",
  swagger:
    "M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M9 6c-4 0 0 6-4 6 4 0 0 6 4 6M15 6c4 0 0 6 4 6-4 0 0 6-4 6M9 12h.01M12 12h.01M15 12h.01",
  eye: "M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  eyeOff:
    "M3 3l18 18M9 5a11 11 0 0 1 13 7l-3 4M6 6l-4 6q6 10 15 6M9 9a4 4 0 0 0 6 6",
  undo: "M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v2",
  redo: "m15 5 6 6-6 6m6-6H10a6 6 0 0 0-6 6v2",
  bold: "M6 4h8a4 4 0 0 1 0 8H6zm0 8h9a4 4 0 0 1 0 8H6z",
  italic: "M11 4h9M4 20h9M15.5 4l-7 16",
  strike: "M18 7c-1-5-12-5-12 0 0 3 4 4 6 5m4 2c5 5-6 10-11 3M2 12h20",
  link: "m9 15 6-6M10 7l2-2a5 5 0 0 1 7 7l-2 2m-3 3-2 2a5 5 0 0 1-7-7l2-2",
  image:
    "M3 3h18v18H3z M3 17l5-5 4 4 4-6 5 6M9 7.5A1.5 1.5 0 1 1 6 7.5a1.5 1.5 0 1 1 3 0",
  quote: "M4 6h6v6c0 4-2 6-5 6l3-6H4zm10 0h6v6c0 4-2 6-5 6l3-6h-4z",
  indent: "M3 5h18M3 19h18M12 10h9M12 14h9M4 9l3 3-3 3",
  outdent: "M3 5h18M3 19h18M12 10h9M12 14h9M7 9l-3 3 3 3",
  bullets: "M3 5h1M3 12h1M3 19h1M9 5h12M9 12h12M9 19h12",
  numbered:
    "M3 4l1-1v5M3 8h2M2 15a2 2 0 0 1 4 0l-4 5h4M10 5h11M10 12h11M10 19h11",
  task: "M2 5l2 2 3-4M2 12l2 2 3-4M2 19l2 2 3-4M11 5h10M11 12h10M11 19h10",
  expand: "M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6",
  collapse: "M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6",
  table: "M3 4h18v16H3zM3 9h18M3 14h18M9 9v11m6-11v11",
  more: "M5 12h.4M12 12h.4M19 12h.4",
  block: "M3 3h18v18H3zM9 9l-3 3 3 3m6-6 3 3-3 3",
  copy: "M9 9h12v12H9z M5 15H3V3h12v2",
  copyRaw: "M8 9H5V3h12v6M8 6h9M6 12l-4 4 4 4m12-8 4 4-4 4m-5-9-3 10",
  bookmark: "M5 3h14v18l-7-4-7 4z M9 9h6m-3-3v6",
  book: "M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14",
  sliders: "M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z",
  warning: "M12 3 1.5 21h21L12 3z M12 10v4m0 3v.3",
  keyboard:
    "M2 5h20v14H2z M6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8",
  shield:
    "M12 2 3.5 5v6c0 5 4.5 9 8.5 11 4-2 8.5-6 8.5-11V5L12 2z M8 12l3 3 5-6",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM15 15l6 6",
  palette:
    "M12 2a10 10 0 1 0 0 20c2 0 2.8-1.8 1.8-3.4-1.4-2.2-.2-4.1 2.1-4.1H18c2.6 0 4-1.8 4-4C22 5.8 17.7 2 12 2ZM7 10h.5M11 6.8h.5M16 8h.5M6.7 15h.5",
  key: "M14 3a6 6 0 1 1-2.2 11.6L9 17H6v3H2v-4l6.3-6.3A6 6 0 0 1 14 3Z M16.8 7.5a1 1 0 1 1-2 0a1 1 0 0 1 2 0",
  mail: "M3 5h18v14H3z M3 6l9 7 9-7",
  users:
    "M9 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8M2 20v-2c0-5 14-5 14 0v2 M16 4a4 4 0 0 1 0 8 M18 14q4 1 4 4v2",
  side: "M3 4h18v16H3z M12 4v16",
  stack: "M3 4h18v16H3z M3 12h18",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  box: "m12 2 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5",
  edit: "M4 16 16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1z M14 6l3 3 M13 20h8",
  folder:
    "M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18",
  server: "M3 4h18v6H3z M3 14h18v6H3z M6 7h1 M6 17h1",
  database:
    "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0",
  cloud: "M6 19a5 5 0 0 1-.9-9.9 7 7 0 0 1 13.7 1.1A4.5 4.5 0 0 1 18 19Z",
  terminal: "M3 4h18v16H3z M6 8l4 4-4 4 M13 16h4",
  globe:
    "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M3 12h18 M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
  code: "M7 7l-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16",
  layers: "m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  branch:
    "M6 3v13 M6 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5 M18 3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5 M18 8c0 8-9 4-12 8",
  flask: "M9 3h6 M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3 M7 14h10",
  import: "M12 3v12m-5-5 5 5 5-5 M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",
  export: "M12 15V3m-5 5 5-5 5 5 M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",
  history: "M3 4v5h5 M3 9a9 9 0 1 1 .5 7 M12 7v5l3 2",
  add: "M12 5v14 M5 12h14",
  next: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  exit: "M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5",
  close: "m6 6 12 12 M18 6 6 18",
  back: "M20 12H4l7-7 M4 12l7 7",
  check: "m4 12 5 5L20 6",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className={name === "swagger" ? "swagger-icon" : undefined}
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Brand() {
  return (
    <span className="brand">
      <img src={prefix + "/icon.svg"} width="28" height="28" alt="" />
      {tr("TG API Manager")}
    </span>
  );
}
const paneIcons: Record<string, keyof typeof paths> = {
  Params: "sliders",
  Body: "block",
  Headers: "layers",
  Authorization: "key",
  Variables: "grid",
  Settings: "sliders",
  Scripts: "code",
  Examples: "flask",
  Docs: "book",
  "Swagger UI": "swagger",
  "WSDL Web": "code",
  Response: "import",
  Description: "book",
  Raw: "code",
  Results: "terminal",
  Hex: "grid",
  "Sent request": "export",
};
export function PaneIcon({ label }: { label: string }) {
  return <Icon name={paneIcons[label] ?? "block"} />;
}
