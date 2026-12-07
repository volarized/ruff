import { type Remote, wrap } from "comlink";
import { editor, languages, MarkerSeverity, Range } from "monaco-editor";
import { useEffect, useState } from "react";
import type { Span } from "toml_wasm";
import type { JSONSchema } from "vscode-json-languageservice";
import type { TomlWorker } from "./toml.worker";
import Worker from "./toml.worker?worker";

// Monaco is configured once per playground. Defer the worker and WASM download
// until a TOML model is opened or settings need converting.
let worker: Promise<Remote<TomlWorker>> | undefined;
let schema: JSONSchema;

export function configureToml(settingsSchema: JSONSchema) {
  schema = settingsSchema;
}

function getWorker() {
  if (!worker) {
    const client = wrap<TomlWorker>(new Worker());
    worker = client.configure(schema).then(() => client);
  }
  return worker;
}

export async function parseToml(text: string) {
  return (await getWorker()).parseSettings(text);
}

export async function stringifyToml(settings: unknown) {
  return (await getWorker()).stringify(settings);
}

function toRange(model: editor.ITextModel, { start, end }: Span) {
  return Range.fromPositions(
    model.getPositionAt(start),
    model.getPositionAt(end),
  );
}

interface Result {
  model: editor.ITextModel;
  version: number;
  markers: editor.IMarkerData[];
  error: string | null;
}

export function useTomlEditor(model: editor.ITextModel | null) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    if (!model) return;
    const ready = getWorker();
    let disposed = false;
    const isCurrent = (version: number) =>
      !disposed && !model.isDisposed() && model.getVersionId() === version;

    const provider = languages.registerCompletionItemProvider("toml", {
      triggerCharacters: ["[", ".", "=", '"', "'", " "],
      async provideCompletionItems(current, position, _context, token) {
        if (current !== model) return;
        const version = model.getVersionId();
        const cancelled = () =>
          token.isCancellationRequested || !isCurrent(version);
        const service = await ready;
        if (cancelled()) return;
        const result = await service.complete(
          model.getValue(),
          model.getOffsetAt(position),
        );
        if (!result || cancelled()) return;

        const range = toRange(model, result.range);
        const kind = result.isValue
          ? languages.CompletionItemKind.Value
          : languages.CompletionItemKind.Property;
        return {
          suggestions: result.items.map((item) => ({
            ...item,
            filterText: item.insertText,
            range,
            kind,
          })),
        };
      },
    });

    const validate = async () => {
      const version = model.getVersionId();
      try {
        const service = await ready;
        if (!isCurrent(version)) return;
        const problems = await service.validate(model.getValue());
        if (!isCurrent(version)) return;
        const markers = problems.map(({ message, range }) => ({
          ...toRange(model, range),
          severity: MarkerSeverity.Error,
          message,
        }));
        editor.setModelMarkers(model, "toml", markers);
        setResult({ model, version, markers, error: null });
      } catch (error) {
        if (!isCurrent(version)) return;
        editor.setModelMarkers(model, "toml", []);
        setResult({ model, version, markers: [], error: String(error) });
      }
    };
    void validate();
    let timer: ReturnType<typeof setTimeout>;
    const changed = model.onDidChangeContent(() => {
      clearTimeout(timer);
      timer = setTimeout(validate, 100);
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      provider.dispose();
      changed.dispose();
      if (!model.isDisposed()) editor.setModelMarkers(model, "toml", []);
    };
  }, [model]);

  return model &&
    result?.model === model &&
    result.version === model.getVersionId()
    ? result
    : null;
}
