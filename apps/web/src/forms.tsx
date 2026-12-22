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
  const [error, setError] = useState("");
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
    setError("");
    try {
      const username = await choosePassword();
      if (username) select(username);
    } catch (err) {
      setError(errorMessage(err));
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
      setError("");
      try {
        const code = field(data, "code").trim();
        if (recovery) {
          const password = field(data, "password");
          if (password !== field(data, "confirmPassword")) {
            setError("Passwords do not match.");
            return;
          }
          await api("/auth/recover", {
            code: code.split("#reset=").at(-1),
            password,
          });
          history.replaceState(null, "", location.pathname);
          recover(false);
          setError("Password set. Sign in to continue.");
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
        setError(errorMessage(e));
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
      setError("Complete all fields.");
      return;
    }
    if (
      setup &&
      (Array.from(login.password).length < 15 ||
        Array.from(login.password).length > 128)
    ) {
      setError("Use 15 to 128 characters for your password.");
      return;
    }
    if (setup && login.password !== input.confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setError("");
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
      setError(errorMessage(err));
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
                  ? "Set password"
                  : challenge
                    ? "Two-factor authentication"
                    : "Complete sign-in"}
              </h1>
              {attempt && !desktop && (
                <a href={attempt.url} target="_blank" rel="noreferrer">
                  Open provider
                </a>
              )}
              <label>
                {recovery
                  ? "Activation link, reset link or recovery code"
                  : challenge
                    ? "Authenticator or backup code"
                    : "One-time code from your browser"}
                <input
                  autoComplete="one-time-code"
                  name="code"
                  defaultValue={recovery ? initial : ""}
                />
              </label>
              {recovery && (
                <>
                  <label>
                    New password · 15–128 characters
                    <input
                      type="password"
                      name="password"
                      autoComplete="new-password"
                    />
                  </label>
                  <label>
                    Confirm password
                    <input
                      type="password"
                      name="confirmPassword"
                      autoComplete="new-password"
                    />
                  </label>
                </>
              )}
              <div className="form-error" role="alert">
                {error}
              </div>
              <button className="primary" disabled={busy}>
                {recovery ? "Set password" : "Verify"}
              </button>
              <button
                type="button"
                onClick={() => {
                  ask("");
                  start(undefined);
                  recover(false);
                  setError("");
                  if (recovery)
                    history.replaceState(null, "", location.pathname);
                }}
              >
                Back
              </button>
            </>
          ) : (
            <>
              <h1>{setup ? "Create your first account" : "Sign in"}</h1>
              {desktop && <small>{platform.name}</small>}
              {setup && (
                <label>
                  Setup key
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
                    Use the saved password for <strong>{picked}</strong>?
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
                          setError(errorMessage(err));
                        })
                        .finally(() => {
                          select("");
                          setBusy(false);
                        });
                    }}
                  >
                    Enter manually
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Username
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
                      Passwords…
                    </button>
                  )}
                </>
              )}
              {setup && (
                <label>
                  Display name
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
                  Password{setup && <small>15–128 characters</small>}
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
                  Confirm password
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
                Remember me for 30 days
              </label>
              <div className="form-error" role="alert">
                {error}
              </div>
              <button className="primary" disabled={busy}>
                {setup ? "Create account" : "Sign in"}
              </button>
              {!setup && !picked && (
                <>
                  {providers.map((p) => (
                    <ProviderButton
                      key={p.key}
                      p={p}
                      start={() => {
                        setBusy(true);
                        setError("");
                        void startProvider(p.key)
                          .then(start)
                          .catch((err: unknown) => {
                            setError(errorMessage(err));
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
                      setError("");
                    }}
                  >
                    Forgot password or activate account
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
