import { tr } from "./i18n";
import { invalid, problem } from "./feedback";
import { choosePassword, desktop, platform, profiles } from "./platform";
import { startProvider, ProviderButton } from "./accounts";
import type {
  Provider,
  SignIn,
  OidcStart,
  ProviderSignup,
  RegistrationOptions,
} from "../../../common/api/accounts";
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
  const [options, configure] = useState<RegistrationOptions>();
  const [step, setStep] = useState<
    "change" | "signup" | "help" | "confirm" | "message" | ""
  >(location.hash.startsWith("#verify=") ? "confirm" : "");
  const [change, setChange] = useState("");
  const [enrollment, enroll] = useState<ProviderSignup>();
  const [message, inform] = useState("");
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
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    void api<{ remember: boolean }>("/session-policy")
      .then((p) => {
        setAvailable(p.remember);
        if (!p.remember) keep(false);
      })
      .catch(() => undefined);
  }, []);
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
      void api<RegistrationOptions>("/auth/registration")
        .then(configure)
        .catch(() => undefined);
    if (!setup)
      void api<Provider[]>("/auth/providers")
        .then(list)
        .catch(() => undefined);
  }, [setup]);
  async function finish(reply: SignIn) {
    setBusy(false);
    ask("");
    start(undefined);
    if ("change" in reply) {
      setChange(reply.change);
      setStep("change");
    } else if ("enroll" in reply) {
      enroll(reply);
      setStep("signup");
    } else if ("pending" in reply) {
      inform(
        reply.pending === "approval"
          ? tr("Waiting for administrator approval.")
          : reply.pending === "email"
            ? tr("Check your email to verify your account.")
            : tr("Your account is ready. Sign in to continue."),
      );
      setStep("message");
    } else if ("challenge" in reply) {
      ask(reply.challenge);
      start(undefined);
      setBusy(false);
    } else if (reauth) await reauth(reply.user.id);
    else authChanged();
  }
  function back() {
    if (step === "change")
      void api("/auth/change", { change, cancel: true }).catch(() => undefined);
    if (location.hash.startsWith("#verify="))
      history.replaceState(null, "", location.pathname);
    setStep("");
    setChange("");
    enroll(undefined);
    recover(false);
    ask("");
    start(undefined);
  }
  async function submitStep(data: FormData, submitter: HTMLElement | null) {
    const username = field(data, "username").trim();
    if (step === "help") {
      await api("/auth/email", {
        username,
        resend: submitter?.getAttribute("value") === "resend",
      });
      inform(tr("If the account is eligible, check your email for a link."));
      setStep("message");
      return;
    }
    if (step === "confirm") {
      const reply = await api<SignIn>("/auth/verify-email", {
        code: location.hash.slice(8),
      });
      history.replaceState(null, "", location.pathname);
      await finish(reply);
      return;
    }
    const password = field(data, "password");
    if (!enrollment && password !== field(data, "confirmPassword")) {
      invalid(tr("Passwords don’t match."), 'input[name="confirmPassword"]');
      return;
    }
    if (step === "change") {
      await finish(
        await api<SignIn>("/auth/change", { change, password, remember }),
      );
      return;
    }
    const body = {
      username,
      displayName: field(data, "displayName").trim(),
      email: field(data, "email").trim(),
    };
    await finish(
      enrollment
        ? await api<SignIn>("/auth/finish", {
            ...body,
            enroll: enrollment.enroll,
            remember,
          })
        : await api<SignIn>("/auth/register", { ...body, password }),
    );
  }
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (step) {
      setBusy(true);
      try {
        await submitStep(data, event.nativeEvent.submitter);
      } catch (e) {
        problem(errorMessage(e));
      } finally {
        setBusy(false);
      }
      return;
    }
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
            step ||
            challenge ||
            attempt?.receipt ||
            (recovery ? "recover" : "login")
          }
          onSubmit={(e) => {
            void submit(e);
          }}
          noValidate={!step}
        >
          {step ? (
            <>
              <h1>
                {step === "change"
                  ? tr("Change temporary password")
                  : step === "signup"
                    ? tr("Create account")
                    : step === "confirm"
                      ? tr("Verify email")
                      : step === "help"
                        ? tr("Email recovery")
                        : tr("Sign in")}
              </h1>
              {step === "message" && <p role="status">{message}</p>}
              {(step === "signup" || step === "help") && (
                <label>
                  {tr("Username")}
                  <input
                    name="username"
                    defaultValue={enrollment?.username}
                    required
                    maxLength={64}
                    autoComplete="username"
                  />
                </label>
              )}
              {step === "signup" && (
                <>
                  <label>
                    {tr("Display name")}
                    <input
                      name="displayName"
                      defaultValue={enrollment?.displayName}
                      required
                      maxLength={100}
                    />
                  </label>
                  <label>
                    {tr("Email")}
                    <input
                      name="email"
                      type="email"
                      autoComplete="email"
                      defaultValue={enrollment?.email}
                      required={
                        enrollment?.requireEmail ?? options?.requireEmail
                      }
                    />
                  </label>
                </>
              )}
              {(step === "change" || (step === "signup" && !enrollment)) && (
                <>
                  <label>
                    {tr("New password · 15–128 characters")}
                    <input
                      required
                      type="password"
                      autoComplete="new-password"
                      name="password"
                    />
                  </label>
                  <label>
                    {tr("Confirm password")}
                    <input
                      required
                      type="password"
                      name="confirmPassword"
                      autoComplete="new-password"
                    />
                  </label>
                </>
              )}
              {step !== "message" && (
                <button className="primary" disabled={busy}>
                  {step === "signup"
                    ? tr("Create account")
                    : step === "change"
                      ? tr("Set password")
                      : step === "confirm"
                        ? tr("Verify email")
                        : tr("Send password reset link")}
                </button>
              )}
              {step === "help" && (
                <button value="resend" disabled={busy}>
                  {tr("Resend verification email")}
                </button>
              )}
              <button disabled={busy} type="button" onClick={back}>
                {step === "change"
                  ? tr("Sign out")
                  : step === "message"
                    ? tr("Sign in")
                    : tr("Back")}
              </button>
            </>
          ) : challenge || attempt || recovery ? (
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
              {recovery && options?.recovery && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setStep("help");
                  }}
                >
                  {tr("Email recovery")}
                </button>
              )}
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
              {available && (
                <label className="check">
                  <input
                    type="checkbox"
                    name="remember"
                    checked={remember}
                    onChange={(e) => {
                      keep(e.target.checked);
                    }}
                  />{" "}
                  {tr("Remember me")}
                </label>
              )}

              <button className="primary" disabled={busy}>
                {setup ? tr("Create account") : tr("Sign in")}
              </button>
              {!setup && !picked && (
                <>
                  {options?.signup && !reauth && (
                    <button
                      type="button"
                      onClick={() => {
                        setStep("signup");
                      }}
                    >
                      {tr("Create account")}
                    </button>
                  )}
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
