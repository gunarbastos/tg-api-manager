import { prepare, type BuildInput } from "./package-builder.js";
process.once("message", (input: BuildInput) => {
  void prepare(input).then(
    (result) => process.send?.({ result }),
    (e: unknown) =>
      process.send?.({
        error:
          e instanceof Error
            ? e.message.slice(0, 600)
            : "Could not prepare packages.",
      }),
  );
});
