import moment from "moment-timezone";
import "moment/dist/locale/pt-br.js";
import "moment/dist/locale/ja.js";
type Options = {
  format?: string;
  zone?: string;
  locale?: string;
  disambiguation?: "earlier" | "later" | "reject";
  keepLocalTime?: boolean;
};
function zoneInfo(zone: string) {
  if (zone === "UTC" || zone === "Z") return 0;
  const offset = /^([+-])(\d\d):?(\d\d)$/.exec(zone);
  if (offset && Number(offset[2]) < 24 && Number(offset[3]) < 60)
    return (
      (offset[1] === "-" ? -1 : 1) *
      (Number(offset[2]) * 60 + Number(offset[3]))
    );
  const rules = moment.tz.zone(zone);
  if (!rules) throw Error("Unknown time zone " + zone);
  return rules;
}
export function date(input: string | number | Date, options: Options = {}) {
  const {
    format,
    zone,
    locale,
    keepLocalTime,
    disambiguation = "reject",
  } = options;
  if (
    typeof input !== "number" &&
    typeof input !== "string" &&
    !(input instanceof Date)
  )
    throw Error("Expected a date, string or epoch milliseconds");
  const language = (locale ?? "en")
    .toLowerCase()
    .replace(/^ja-jp$/, "ja")
    .replace(/^en-us$/, "en");
  if (!moment.locales().includes(language))
    throw Error("Unknown date locale " + language);
  const value =
    typeof input === "string"
      ? moment.parseZone(input, format ?? moment.ISO_8601, language, true)
      : moment.utc(input);
  if (!value.isValid()) throw Error("Invalid date");
  value.locale(language);
  if (!zone) return value;
  const rules = zoneInfo(zone);
  const local =
    keepLocalTime ??
    (typeof input === "string" &&
      !(format
        ? /Z/.test(format)
        : /[T ]\d\d.*(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(input)));
  if (typeof rules === "number")
    return value.utcOffset(
      (rules < 0 ? "-" : "+") +
        String(Math.floor(Math.abs(rules) / 60)).padStart(2, "0") +
        ":" +
        String(Math.abs(rules) % 60).padStart(2, "0"),
      local,
    );
  if (!local) return value.tz(zone);
  // Test possible offsets on either side of the wall time. A gap has no
  // matching instant, a fold has two.
  const wall = value.utcOffset(0, true).valueOf();
  const offsets = [
    ...new Set([-1, 0, 1].map((d) => rules.utcOffset(wall + d * 86400000))),
  ];
  const choices = offsets.map((n) => wall + n * 60000).sort((a, b) => a - b);
  const exact = choices.filter((t) => t - rules.utcOffset(t) * 60000 === wall);
  if (exact.length !== 1 && !["earlier", "later"].includes(disambiguation))
    throw Error(
      exact.length ? "Ambiguous local time" : "Nonexistent local time",
    );
  const times = exact.length ? exact : choices;
  const selected = times.at(disambiguation === "later" ? -1 : 0);
  if (selected === undefined) throw Error("No matching time zone rules");
  return moment.tz(selected, zone).locale(language);
}
