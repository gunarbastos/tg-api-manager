import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import type { HealthResponse } from "../../../common/api/index.js";

import "./styles.less";

type ConnectionState = "checking" | "connected" | "unavailable";

function App() {
  const [connection, setConnection] = useState<ConnectionState>("checking");
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/health", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Health request failed with ${String(response.status)}`,
          );
        }

        return (await response.json()) as HealthResponse;
      })
      .then((result) => {
        setHealth(result);
        setConnection("connected");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }

        setConnection("unavailable");
      });

    return () => {
      controller.abort();
    };
  }, []);

  return (
    <main className="shell">
      <section className="card">
        <div className="brand-mark" aria-hidden="true">
          TG
        </div>
        <p className="eyebrow">Tio Gunny&apos;s API Manager</p>
        <h1>Something useful is taking shape.</h1>
        <p className="summary">
          The TGAM foundation is running. Workspaces, requests, environments,
          and the rest come next—only when their scope is agreed.
        </p>
        <div className={`status status-${connection}`}>
          <span className="status-dot" aria-hidden="true" />
          <span>
            {connection === "checking" && "Checking the API…"}
            {connection === "connected" &&
              `API ${health?.version ?? ""} and PostgreSQL are ready`}
            {connection === "unavailable" && "The API is not reachable"}
          </span>
        </div>
      </section>
    </main>
  );
}

const root = document.getElementById("root");

if (root === null) {
  throw new Error("Missing root element");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
