import { prefix } from "./platform";
const paths = {
  palette:
    "M12 2a10 10 0 1 0 0 20c2 0 2.8-1.8 1.8-3.4-1.4-2.2-.2-4.1 2.1-4.1H18c2.6 0 4-1.8 4-4C22 5.8 17.7 2 12 2ZM7 10h.5M11 6.8h.5M16 8h.5M6.7 15h.5",
  key: "M14 3a6 6 0 1 1-2.2 11.6L9 17H6v3H2v-4l6.3-6.3A6 6 0 0 1 14 3Z M16.8 7.5a1 1 0 1 1-2 0a1 1 0 0 1 2 0",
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
      TG API Manager
    </span>
  );
}
