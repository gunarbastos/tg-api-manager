import { useState } from "react";
import { XMLSerializer } from "@xmldom/xmldom";
import { readEnvelope } from "../../../common/api/soap";
import { tr } from "./i18n";
import { desktop, local, prefix } from "./platform";

async function validate(source: string, schemas: string[]) {
  const { body } = readEnvelope(source);
  const parts = Array.from(body.children);
  if (
    !parts.length ||
    parts.length > 8 ||
    schemas.some((s) => s.includes("\0"))
  )
    throw Error();
  if (desktop) return local<string>("validate-soap", { source, schemas });
  const documents = parts.map((element) =>
    [new XMLSerializer().serializeToString(element), ...schemas].join("\0"),
  );
  const asset = new URL(prefix + "/xsd.wasm", document.baseURI).href;
  return new Promise<string>((resolve, reject) => {
    const worker = new Worker(new URL("./xsd.worker.ts", import.meta.url), {
      type: "module",
    });
    const timer = setTimeout(() => {
      finish();
    }, 10000);
    function finish(result?: string) {
      clearTimeout(timer);
      worker.terminate();
      if (result === undefined) reject(Error());
      else resolve(result);
    }
    worker.onerror = () => {
      finish();
    };
    worker.onmessage = (event: MessageEvent<{ result?: string }>) => {
      finish(event.data.result);
    };
    worker.postMessage({ asset, documents });
  });
}

export function SoapValidation({
  source,
  schemas,
}: {
  source: string;
  schemas: string[];
}) {
  const [result, set] = useState<{
    source: string;
    schemas: string[];
    text?: string;
  }>();
  const current =
    result?.source === source && result.schemas === schemas
      ? result
      : undefined;
  async function check() {
    set({ source, schemas });
    try {
      const issues = await validate(source, schemas);
      set({ source, schemas, text: issues || tr("No schema errors.") });
    } catch {
      set({
        source,
        schemas,
        text: tr("Unable to validate the SOAP message."),
      });
    }
  }
  return (
    <>
      <button
        disabled={!!current && current.text === undefined}
        onClick={() => void check()}
      >
        {tr("Validate XML")}
      </button>
      {current?.text && (
        <pre role="status" className="soap-validation">
          {current.text}
        </pre>
      )}
    </>
  );
}
