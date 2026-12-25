import { tr } from "./i18n";
import { invalid, problem } from "./feedback";
import { choosePassword, desktop, platform, profiles } from "./platform";
import { startProvider, ProviderButton } from "./accounts";
import type { Provider, SignIn, OidcStart } from "../../../common/api/accounts";
import { useEffect, useState, type SubmitEvent } from "react";
import type { LoginRequest, SetupRequest } from "../../../common/api/index.js";
import { api, authChanged, errorMessage, RequestError } from "./api";
import { Brand } from "./icons";

export function field(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
}

export function Authentication({
  setup,
  reauth,
}: {
  setup: boolean;
  reauth?: (id: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [providers, list] = useState<Provider[]>([]),
    [attempt, start] = useState<OidcStart>(),
    [challenge, ask] = useState("");
  const [recovery, recover] = useState(location.hash.startsWith("#reset=")),
    [remember, keep] = useState(desktop);
  const initial = location.hash.slice(7);
  const picker = desktop && !setup && platform.applePasswords;
  const [offered, offer] = useState(false);
  const [picked, select] = useState("");
  async function pick() {
    if (!picker || busy) return;
    offer(true);
    setBusy(true);

    try {
      const username = await choosePassword();
      if (username) select(username);
    } catch (err) {
      problem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!setup)
      void api<Provider[]>("/auth/providers")
        .then(list)
        .catch(() => undefined);
  }, [setup]);
  async function finish(reply: SignIn) {
    if ("challenge" in reply) {
      ask(reply.challenge);
      start(undefined);
      setBusy(false);
    } else if (reauth) await reauth(reply.user.id);
    else authChanged();
  }
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (challenge || attempt || recovery) {
      setBusy(true);

      try {
        const code = field(data, "code").trim();
        if (recovery) {
          const password = field(data, "password");
          if (password !== field(data, "confirmPassword")) {
            invalid(
              tr("Passwords don’t match."),
              'input[name="confirmPassword"]',
            );
            return;
          }
          await api("/auth/recover", {
            code: code.split("#reset=").at(-1),
            password,
          });
          history.replaceState(null, "", location.pathname);
          recover(false);
        } else
          await finish(
            await api<SignIn>(challenge ? "/auth/factor" : "/auth/finish", {
              challenge,
              receipt: attempt?.receipt,
              code,
              remember,
              ...(reauth ? { resumeUser: platform.user } : {}),
            }),
          );
      } catch (e) {
        problem(errorMessage(e));
      } finally {
        setBusy(false);
      }
      return;
    }
    const login: LoginRequest = {
      username: picked || field(data, "username").trim(),
      password: field(data, "password"),
      remember: data.has("remember"),
      ...(reauth ? { resumeUser: platform.user } : {}),
    };
    const input: SetupRequest = {
      ...login,
      setupKey: field(data, "setupKey"),
      displayName: field(data, "displayName").trim(),
      confirmPassword: field(data, "confirmPassword"),
    };
    if (
      !login.username ||
      (!picked && !login.password) ||
      (setup && (!input.setupKey.trim() || !input.displayName))
    ) {
      invalid(tr("Complete the required fields."), "input:invalid");
      return;
    }
    if (
      setup &&
      (Array.from(login.password).length < 15 ||
        Array.from(login.password).length > 128)
    ) {
      invalid(tr("Use 15 to 128 characters."), 'input[name="password"]');
      return;
    }
    if (setup && login.password !== input.confirmPassword) {
      invalid(tr("Passwords don’t match."), 'input[name="confirmPassword"]');
      return;
    }

    setBusy(true);
    try {
      const reply = await api<SignIn>(
        setup ? "/setup" : "/auth/login",
        setup ? input : picked ? { ...login, applePassword: true } : login,
      );
      select("");
      await finish(reply);
    } catch (err) {
      select("");
      if (err instanceof RequestError && err.status === 409)
        window.location.reload();
      problem(errorMessage(err));
      setBusy(false);
    }
  }
  return (
    <main className="center">
      <div className="auth">
        <Brand />
        <form
          className="card"
          key={
            challenge || attempt?.receipt || (recovery ? "recover" : "login")
          }
          onSubmit={(e) => {
            void submit(e);
          }}
          noValidate
        >
          {challenge || attempt || recovery ? (
            <>
              <h1>
                {recovery
                  ? tr("Set password")
                  : challenge
                    ? tr("Two-factor authentication")
                    : tr("Complete sign-in")}
              </h1>
              {attempt && !desktop && (
                <a href={attempt.url} target="_blank" rel="noreferrer">
                  {tr("Open provider")}
                </a>
              )}
              <label>
                {recovery
                  ? tr("Activation link, reset link or recovery code")
                  : challenge
                    ? tr("Authenticator or backup code")
                    : tr("One-time code from your browser")}
                <input
                  autoComplete="one-time-code"
                  name="code"
                  defaultValue={recovery ? initial : ""}
                />
              </label>
              {recovery && (
                <>
                  <label>
                    {tr("New password · 15–128 characters")}
                    <input
                      type="password"
                      name="password"
                      autoComplete="new-password"
                    />
                  </label>
                  <label>
                    {tr("Confirm password")}
                    <input
                      type="password"
                      name="confirmPassword"
                      autoComplete="new-password"
                    />
                  </label>
                </>
              )}

              <button className="primary" disabled={busy}>
                {recovery ? tr("Set password") : tr("Verify")}
              </button>
              <button
                type="button"
                onClick={() => {
                  ask("");
                  start(undefined);
                  recover(false);

                  if (recovery)
                    history.replaceState(null, "", location.pathname);
                }}
              >
                {tr("Back")}
              </button>
            </>
          ) : (
            <>
              <h1>{setup ? tr("Create your first account") : tr("Sign in")}</h1>
              {desktop && <small>{platform.name}</small>}
              {setup && (
                <label>
                  {tr("Setup key")}
                  <input
                    name="setupKey"
                    type="password"
                    autoComplete="off"
                    required
                  />
                </label>
              )}
              {picked ? (
                <>
                  <p>
                    {tr("Use the saved password for") + " "}
                    <strong>{picked}</strong>?
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void profiles("discardPassword", {
                        server: platform.server,
                      })
                        .catch((err: unknown) => {
                          problem(errorMessage(err));
                        })
                        .finally(() => {
                          select("");
                          setBusy(false);
                        });
                    }}
                  >
                    {tr("Enter manually")}
                  </button>
                </>
              ) : (
                <>
                  <label>
                    {tr("Username")}
                    <input
                      name="username"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={64}
                      required
                      onClick={(event) => {
                        if (picker && !offered && !event.currentTarget.value)
                          void pick();
                      }}
                    />
                  </label>
                  {picker && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void pick();
                      }}
                    >
                      {tr("Passwords…")}
                    </button>
                  )}
                </>
              )}
              {setup && (
                <label>
                  {tr("Display name")}
                  <input
                    name="displayName"
                    autoComplete="name"
                    maxLength={100}
                    required
                  />
                </label>
              )}
              {!picked && (
                <label>
                  {tr("Password")}
                  {setup && <small>{tr("15–128 characters")}</small>}
                  <input
                    name="password"
                    type="password"
                    autoComplete={setup ? "new-password" : "current-password"}
                    required
                  />
                </label>
              )}
              {setup && (
                <label>
                  {tr("Confirm password")}
                  <input
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    required
                  />
                </label>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  name="remember"
                  checked={remember}
                  onChange={(e) => {
                    keep(e.target.checked);
                  }}
                />{" "}
                {tr("Remember me for 30 days")}
              </label>

              <button className="primary" disabled={busy}>
                {setup ? tr("Create account") : tr("Sign in")}
              </button>
              {!setup && !picked && (
                <>
                  {providers.map((p) => (
                    <ProviderButton
                      key={p.key}
                      p={p}
                      start={() => {
                        setBusy(true);

                        void startProvider(p.key)
                          .then(start)
                          .catch((err: unknown) => {
                            problem(errorMessage(err));
                          })
                          .finally(() => {
                            setBusy(false);
                          });
                      }}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      recover(true);
                    }}
                  >
                    {tr("Forgot password or activate account")}
                  </button>
                </>
              )}
            </>
          )}
        </form>
      </div>
    </main>
  );
}
