import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeTaskName,
  renderTaskEnvironment,
} from "./lib/task-config.mjs";

test("normalizes task names for branches and Compose projects", () => {
  assert.equal(normalizeTaskName(" Add SOAP support "), "add-soap-support");
});

test("rejects empty task names", () => {
  assert.throws(() => normalizeTaskName("---"), /letter or number/);
});

test("renders an isolated task environment", () => {
  const environment = renderTaskEnvironment(
    "api-health",
    [41000, 41001, 41002, 41003, 41004, 41005],
    "secret",
  );

  assert.match(environment, /COMPOSE_PROJECT_NAME=tgam-api-health/);
  assert.match(environment, /WEB_PORT=41000/);
  assert.match(environment, /API_PORT=41001/);
  assert.match(environment, /POSTGRES_PORT=41002/);
  assert.match(environment, /DESKTOP_PORT=41003/);
  assert.match(environment, /TGAM_ECHO_PORT=41004/);
  assert.match(environment, /TGAM_CONSENT_PORT=41005/);
  assert.match(environment, /TGAM_OAUTH_PASSWORD=[a-f0-9]{18}/);
  assert.match(environment, /POSTGRES_PASSWORD=secret/);
});
