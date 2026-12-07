import init, { parse, type Problem } from "toml_wasm";
import {
  getLanguageService,
  type JSONSchema,
} from "vscode-json-languageservice";
import { TextDocument } from "vscode-languageserver-textdocument";

export { stringify } from "toml_wasm";

export function parseSettings(text: string) {
  const { json, errors } = parse(text);
  // A partial document is useful for editing, but must never be applied as settings.
  if (errors.length) throw new Error(errors[0].message);
  return JSON.parse(json);
}

const service = getLanguageService({});

export async function configure(schema: JSONSchema) {
  service.configure({
    schemas: [
      {
        uri: "inmemory://playground/settings.schema.json",
        fileMatch: ["settings.json"],
        schema,
      },
    ],
  });
  await init();
}

function jsonDocument(json: string) {
  const doc = TextDocument.create("inmemory:///settings.json", "json", 1, json);
  return { doc, ast: service.parseJSONDocument(doc) };
}

export async function validate(text: string): Promise<Problem[]> {
  const { json, spans, errors } = parse(text);
  const { doc, ast } = jsonDocument(json);
  const problems = errors.map(({ message, range }) => {
    // A missing value has an empty span after the '='. Underline the
    // preceding token instead of the first word on the following line.
    if (range.start === range.end) {
      const end = text.slice(0, range.start).trimEnd().length;
      range = { start: Math.max(0, end - 1), end };
    }
    return { message, range };
  });

  const diagnostics = await service.doValidation(doc, ast);
  if (!diagnostics.length) return problems;

  const sourceRanges = new Map(spans);
  for (const { message, range: jsonRange } of diagnostics) {
    const range = sourceRanges.get(doc.offsetAt(jsonRange.start));
    if (!range || range.start === range.end) continue;
    // Don't report a second error for values synthesized by the recovering parser.
    const hasSyntaxError = errors.some(
      ({ range: error }) =>
        error.start >= range.start && error.start <= range.end,
    );
    if (hasSyntaxError) continue;
    problems.push({
      range,
      message: typeof message === "string" ? message : message.value,
    });
  }
  return problems;
}
