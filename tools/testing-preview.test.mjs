import assert from "node:assert/strict";
import test from "node:test";
import {
  fixtures,
  grouped,
  makeTest,
  templates,
} from "../apps/web/src/testing/model.ts";
import {
  inputRow,
  metrics,
  simulate,
  suiteRun,
} from "../apps/web/src/testing/simulation.ts";

test("each test template produces a deterministic simulation without changing the plan", () => {
  const library = fixtures();
  for (const [family, variants] of Object.entries(templates)) {
    for (const variant of variants) {
      const t = makeTest(library.length, family, variant, variant);
      const original = structuredClone(t);
      const run = () =>
        family === "Test suite"
          ? suiteRun(
              t,
              grouped(t, library).filter((m) => m.family !== "Test suite"),
              149,
              "now",
            )
          : simulate(t, 149, "now");
      const result = run();
      const values = metrics(result);
      assert.ok(values.requests > 0, variant);
      assert.ok(Number.isFinite(values.rate), variant);
      assert.deepEqual(metrics(run()), values, variant);
      assert.deepEqual(t, original, variant);
      if (result.parts.length)
        assert.equal(
          values.requests,
          result.parts.reduce(
            (total, part) => total + metrics(part).requests,
            0,
          ),
        );
    }
  }
});

test("a request cap applies to every step in a repeated workflow", () => {
  const t = makeTest(20, "Performance", "Fixed iterations", "Random orders");
  assert.equal(t.input, "Random data");
  assert.deepEqual(inputRow(t, 12), inputRow(structuredClone(t), 12));
  const first = simulate(t, 150, "now");
  assert.equal(first.iterations, 3000);
  assert.equal(metrics(first).requests, 3000);
  assert.ok(metrics(first).rate <= 200.001);
  const multi = simulate({ ...t, steps: [...t.steps, ...t.steps] }, 150, "now");
  assert.equal(multi.iterations, 3000);
  assert.equal(metrics(multi).requests, 6000);
  assert.ok(metrics(multi).rate <= 200.001);
});

test("duration-based runs keep twenty clients active without a rate cap and sample large results", () => {
  const t = makeTest(21, "Performance", "Fixed duration", "Catalog");
  const r = simulate(t, 151, "now");
  assert.equal(t.profile.limited, false);
  assert.equal(r.seconds, 300);
  assert.ok(r.items.every((a) => a.clients === 20));
  assert.ok(r.items.length < r.iterations);
  assert.equal(metrics(r).requests, r.iterations);
});

test("conditional workflows retain skipped steps and separate failed checks from transport errors", () => {
  const plan = makeTest(22, "Workflow", "Conditional workflow", "Checkout");
  const r = simulate(plan, 152, "now");
  assert.equal(r.iterations, 4);
  assert.equal(metrics(r).skipped, 3);
  assert.equal(metrics(r).requests, 13);
  assert.ok(r.items.some((a) => a.status === "Error" && !a.code));
  assert.ok(
    r.items.some((a) => a.status === "Failed" && a.checks.some((c) => !c.pass)),
  );
  assert.equal(
    metrics(simulate({ ...plan, scenario: "Clean" }, 153, "now")).status,
    "Passed",
  );
});
