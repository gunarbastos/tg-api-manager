import { desktop, platform } from "./platform";
import { useState, type SubmitEvent } from "react";
import type {
  AuthResponse,
  LoginRequest,
  SetupRequest,
} from "../../../common/api/index.js";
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
  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const login: LoginRequest = {
      username: field(data, "username").trim(),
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
      !login.password ||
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
      const reply = await api<AuthResponse>(
        setup ? "/setup" : "/auth/login",
        setup ? input : login,
      );
      if (reauth) await reauth(reply.user.id);
      else authChanged();
    } catch (err) {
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
          onSubmit={(e) => {
            void submit(e);
          }}
          noValidate
        >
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
          <label>
            Username
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={64}
              required
            />
          </label>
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
          <label>
            Password{setup && <small>15–128 characters</small>}
            <input
              name="password"
              type="password"
              autoComplete={setup ? "new-password" : "current-password"}
              required
            />
          </label>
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
            <input type="checkbox" name="remember" defaultChecked={desktop} />{" "}
            Remember me for 30 days
          </label>
          <div className="form-error" role="alert">
            {error}
          </div>
          <button className="primary" disabled={busy}>
            {setup ? "Create account" : "Sign in"}
          </button>
        </form>
      </div>
    </main>
  );
}
