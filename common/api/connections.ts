export const drivers = [
  "SQLite",
  "PostgreSQL",
  "MySQL",
  "SQL Server",
  "Oracle",
  "Firebird",
  "HTTP",
  "HTTPS",
  "SOCKS4",
  "SOCKS5",
  "System",
  "PEM",
  "PKCS12",
] as const;
export const sharedFields = ["host", "port", "database", "bypass"] as const;
export const privateFields = [
  "username",
  "password",
  "certificate",
  "key",
] as const;
export type Field =
  (typeof sharedFields)[number] | (typeof privateFields)[number];
export interface Profile extends Partial<Record<Field, string>> {
  name: string;
  driver: (typeof drivers)[number];
  access: "read" | "write";
  scripts?: "ask" | "never" | "selected" | "workspace";
  grantsId?: string;
  shared?: boolean;
  overrides?: Record<string, Partial<Record<Field, string>>>;
}
export function definition(p: Profile) {
  const { name, driver, access } = p;
  return {
    name,
    driver,
    access,
    host: p.host ?? "",
    port: p.port ?? "",
    database: driver === "SQLite" ? "" : (p.database ?? ""),
    bypass: p.bypass ?? "",
  };
}
