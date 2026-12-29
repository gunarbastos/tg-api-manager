import type { Pool, PoolClient } from "pg";
import { createTransport } from "nodemailer";
import {
  registrationDefaults,
  type Registration,
  type Enrollment,
  type MailConfig,
} from "../../../common/api/accounts.js";
import {
  deny,
  issueCode,
  required,
  token,
  seal,
  unseal,
} from "./account-codes.js";
import { digest } from "./session.js";
import { hashPassword } from "./password.js";
import { Problem } from "./library.js";

type Body = Record<string, unknown>;
export interface Identity {
  key: string;
  subject: string;
  email: string;
  verified: boolean;
}
type Mail = {
  smtp: MailConfig | null;
  secret: Buffer | null;
  registration: Registration;
};

export async function settings(db: PoolClient | Pool): Promise<Mail> {
  const {
    rows: [row],
  } = await db.query<Mail>(
    "SELECT smtp,smtp_secret AS secret,registration FROM service_policy",
  );
  if (!row) throw new Problem("Missing service policy.");
  return {
    ...row,
    registration: { ...registrationDefaults, ...row.registration },
  };
}
export function address(input: unknown, mandatory = false) {
  if (!mandatory && (input == null || input === "")) return null;
  const v = required(input, 254).trim().toLowerCase();
  if (!/^[^\s,@<>:;"\\()[\]]+@[a-z0-9.-]+$/i.test(v))
    throw new Problem("Enter a valid email address.");
  return v;
}
export async function passwordHash(input: unknown) {
  if (
    typeof input !== "string" ||
    Array.from(input).length < 15 ||
    Array.from(input).length > 128
  )
    throw new Problem("Use 15 to 128 characters.");
  return hashPassword(input);
}
export async function configureRegistration(db: PoolClient, input: unknown) {
  const r = input as Registration | null;
  if (
    !r ||
    typeof r !== "object" ||
    Object.keys(r).length !== Object.keys(registrationDefaults).length ||
    !Object.entries(registrationDefaults).every(([key, d]) => {
      const v = r[key as keyof Registration];
      return (
        typeof v === typeof d &&
        (typeof v !== "number" || (Number.isInteger(v) && v >= 0 && v <= 87600))
      );
    }) ||
    !r.verificationHours
  )
    throw new Problem("Check registration settings.");
  const domains = r.domains
    .toLowerCase()
    .split(/[,\s]+/)
    .filter(Boolean);
  if (
    domains.some(
      (x) => !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*[a-z0-9-]+$/.test(x),
    )
  )
    throw new Problem("Enter email domains without @.");
  if ((r.verify || r.notify) && !(await settings(db)).smtp)
    throw new Problem("Configure email delivery first.");
  await db.query("UPDATE service_policy SET registration=$1", [
    {
      ...r,
      domains: domains.join(", "),
      requireEmail: r.verify || r.requireEmail,
    },
  ]);
  return {};
}
function transport(mail: Mail, master: Buffer) {
  const c = mail.smtp;
  if (!c) throw new Problem("Configure email delivery first.");
  return createTransport({
    host: c.host,
    port: c.port,
    secure: c.encryption === "TLS",
    requireTLS: c.encryption === "STARTTLS",
    ignoreTLS: c.encryption === "None",
    ...(c.username && mail.secret
      ? {
          auth: { user: c.username, pass: unseal(master, "smtp", mail.secret) },
        }
      : {}),
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
}
async function send(
  mail: Mail,
  master: Buffer,
  to: string,
  subject: string,
  text: string,
) {
  if (!mail.smtp) throw new Problem("Configure email delivery first.");
  try {
    await transport(mail, master).sendMail({
      from: { name: mail.smtp.name, address: mail.smtp.sender },
      to: { address: to, name: "" },
      subject: "TGAM · " + subject,
      text,
    });
  } catch {
    throw new Problem(
      "Email delivery failed. Check SMTP settings and recipient.",
      502,
    );
  }
}
export async function configureSMTP(db: PoolClient, b: Body, master: Buffer) {
  const old = await settings(db);
  if (b.smtp === null) {
    if (
      old.registration.verify ||
      old.registration.notify ||
      (await db.query("SELECT 1 FROM users WHERE awaiting_email LIMIT 1"))
        .rowCount
    )
      throw new Problem(
        "Resolve pending verification and turn off verification and notifications first.",
      );
    await db.query("UPDATE service_policy SET smtp=NULL,smtp_secret=NULL");
    return {};
  }
  const c = b.smtp as MailConfig | undefined;
  if (
    !c ||
    !Number.isInteger(c.port) ||
    c.port < 1 ||
    c.port > 65535 ||
    !["None", "TLS", "STARTTLS"].includes(c.encryption)
  )
    throw new Problem("Check SMTP host, port and encryption.");
  const smtp: MailConfig = {
    host: required(c.host).trim(),
    port: c.port,
    encryption: c.encryption,
    username: c.username ? required(c.username) : "",
    sender: address(c.sender, true) ?? deny(),
    name: c.name ? required(c.name) : "",
  };
  const keep =
    old.smtp &&
    (["host", "port", "username", "encryption"] as const).every(
      (k) => smtp[k] === old.smtp?.[k],
    );
  const secret = !smtp.username
    ? null
    : b.password
      ? seal(master, "smtp", required(b.password, 2048))
      : keep
        ? old.secret
        : null;
  if (smtp.username && !secret)
    throw new Problem("Enter the SMTP password for this server.");
  const mail = { ...old, smtp, secret };
  if (b.action === "testEmail") {
    await send(
      mail,
      master,
      address(b.to, true) ?? deny(),
      "Test email",
      "TG API Manager SMTP test.",
    );
    return {};
  }
  try {
    await transport(mail, master).verify();
  } catch {
    throw new Problem(
      "SMTP connection failed. Check server, encryption and credentials.",
    );
  }
  await db.query("UPDATE service_policy SET smtp=$1,smtp_secret=$2", [
    smtp,
    secret,
  ]);
  return {};
}

export async function sendVerification(
  db: PoolClient,
  mail: Mail,
  master: Buffer,
  base: string,
  id: string,
  email: string,
) {
  const code = token();
  await db.query(
    `INSERT INTO email_confirmations(user_id,email,digest,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 hour')
 ON CONFLICT(user_id) DO UPDATE SET email=$2,digest=$3,expires_at=excluded.expires_at`,
    [id, email, digest(code), mail.registration.verificationHours],
  );
  await send(
    mail,
    master,
    email,
    "Verify your email",
    "Confirm your TGAM registration:\n" +
      base +
      "/#verify=" +
      code +
      "\n\nValid for " +
      String(mail.registration.verificationHours) +
      " hours.",
  );
}
async function notify(
  db: PoolClient,
  mail: Mail,
  master: Buffer,
  base: string,
  username: string,
  approval: boolean,
) {
  if (!mail.smtp || !mail.registration.notify) return;
  const { rows } = await db.query<{ email: string }>(
    "SELECT email FROM users WHERE administrator AND enabled AND activated AND email IS NOT NULL",
  );
  const subject = approval
    ? "Registration awaiting approval"
    : "New registration";
  await Promise.all(
    rows.map(async ({ email }) => {
      try {
        await send(
          mail,
          master,
          email,
          subject,
          subject +
            " · @" +
            username +
            "\n" +
            base +
            "\nSettings → Administration → Accounts",
        );
      } catch {
        console.warn("TGAM registration notification delivery failed.");
      }
    }),
  );
}
export async function verifyEmail(
  db: PoolClient,
  master: Buffer,
  base: string,
  code: unknown,
): Promise<Enrollment> {
  const hash = digest(required(code));
  const {
    rows: [u],
  } = await db.query<{
    id: string;
    username: string;
    pending: boolean;
    approval: boolean;
  }>(
    `SELECT id,username,awaiting_email AS pending,awaiting_approval AS approval FROM users u JOIN email_confirmations c ON u.id=c.user_id AND u.email=c.email WHERE c.digest=$1 AND c.expires_at>now() AND enabled FOR UPDATE OF u`,
    [hash],
  );
  if (
    !u ||
    !(await db.query("DELETE FROM email_confirmations WHERE digest=$1", [hash]))
      .rowCount
  )
    deny();
  await db.query(
    "UPDATE users SET verified=true,awaiting_email=false WHERE id=$1",
    [u.id],
  );
  if (u.pending)
    await notify(db, await settings(db), master, base, u.username, u.approval);
  return { pending: u.approval ? "approval" : "ready" };
}
export async function register(
  db: PoolClient,
  b: Body,
  master: Buffer,
  base: string,
  identity?: Identity,
): Promise<Enrollment> {
  const mail = await settings(db),
    r = mail.registration;
  if (!identity && !r.signup) deny();
  const username = required(b.username, 64).trim(),
    name = required(b.displayName, 100).trim();
  const email = address(b.email, r.requireEmail || !!r.domains);
  if (r.domains && !r.domains.split(", ").includes(email?.split("@")[1] ?? ""))
    throw new Problem("Registration is unavailable for this email domain.");
  const verified = !!(
    email &&
    identity?.verified &&
    identity.email.toLowerCase() === email &&
    r.trustProvider
  );
  const pending = (r.verify || !!r.domains) && !verified;
  if (pending && !mail.smtp)
    throw new Problem("This domain requires a verified provider email.");
  const hash = identity ? "!" : await passwordHash(b.password);
  const {
    rows: [u],
  } = await db.query<{ id: string }>(
    `INSERT INTO users(username,display_name,email,password_hash,verified,awaiting_email,awaiting_approval)
 VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [username, name, email, hash, verified, pending, r.approval],
  );
  if (!u) deny();
  if (identity)
    await db.query(
      "INSERT INTO identities(provider,subject,user_id) VALUES($1,$2,$3)",
      [identity.key, identity.subject, u.id],
    );
  if (pending && email)
    await sendVerification(db, mail, master, base, u.id, email);
  else await notify(db, mail, master, base, username, r.approval);
  return { pending: pending ? "email" : r.approval ? "approval" : "ready" };
}
export async function emailHelp(
  db: PoolClient,
  master: Buffer,
  base: string,
  b: Body,
) {
  const mail = await settings(db);
  if (!mail.smtp) deny();
  const {
    rows: [u],
  } = await db.query<{
    id: string;
    email: string;
    verified: boolean;
    awaiting_email: boolean;
    awaiting_approval: boolean;
  }>(
    "SELECT id,email,verified,awaiting_email,awaiting_approval FROM users WHERE lower(username)=lower($1) AND enabled AND activated AND email IS NOT NULL FOR UPDATE",
    [required(b.username, 64).trim()],
  );
  if (u) {
    if (b.resend === true && !u.verified)
      await sendVerification(db, mail, master, base, u.id, u.email);
    else if (
      u.verified &&
      !u.awaiting_approval &&
      !u.awaiting_email &&
      b.resend !== true
    ) {
      const link = await issueCode(db, u.id, "reset", base);
      await send(
        mail,
        master,
        u.email,
        "Password reset",
        "Set a new TGAM password within 30 minutes:\n" + link.url,
      );
    }
  }
  return {};
}
