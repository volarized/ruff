import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after, before, describe } from "node:test";
import { initSync } from "toml_wasm";
import schema from "../../../ty.schema.json" with { type: "json" };
import { DEFAULT_SETTINGS, RUFF_SCHEMA } from "../../ruff/src/constants.ts";
import {
  complete,
  configure,
  stringify,
  parseSettings,
  validate,
} from "../src/toml.ts";

// Node can't fetch a file: URL. Use the same wasm-pack output as the worker.
initSync({
  module: readFileSync(
    new URL("../toml_wasm/toml_wasm_bg.wasm", import.meta.url),
  ),
});
await configure(schema);

async function accept(sample, label) {
  const text = sample.replace("|", "");
  const result = await complete(text, sample.indexOf("|"));
  const item = result?.items.find((item) => item.label === label);
  assert.ok(item, `Missing ${label} in ${sample}`);
  const { start, end } = result.range;
  return text.slice(0, start) + item.insertText + text.slice(end);
}

async function markedText(text) {
  return (await validate(text)).map(({ range }) =>
    text.slice(range.start, range.end),
  );
}

test("a missing value doesn't prevent completion or validation in the next table", async () => {
  const prefix = "[environment]\npython-version =\n[rules]\n";
  assert.equal(
    await accept(prefix + "invalid-arg|", "invalid-argument-type"),
    prefix + "invalid-argument-type",
  );
  assert.deepEqual(await markedText(prefix + 'invalid-argument-type = "wat"'), [
    "=",
    '"wat"',
  ]);
  const fixed = await accept(prefix + 'invalid-argument-type = "w|"', '"warn"');
  assert.deepEqual(await markedText(fixed), ["="]);
  assert.deepEqual(
    await markedText(fixed.replace("version =", 'version = "3.14"')),
    [],
  );
});

test("completion edits only the relevant TOML token", async () => {
  assert.equal(await accept("[env|]", "environment"), "[environment]");
  for (const header of ["[[|", "[[over|", "[[over|]", "[[over|]]"]) {
    assert.equal(await accept(header, "overrides"), "[[overrides]]");
  }

  const version = "environment.python-version =";
  for (const value of [" '3.1|'", " |'3.12'", "| '3.12'"]) {
    const text = await accept(`${version}${value} # keep`, '"3.14"');
    assert.equal(text, `${version} '3.14' # keep`);
  }

  const boolean = "[analysis]\nstrict-equality-semantics = ";
  assert.equal(await accept(boolean + "f|", "false"), boolean + "false");
});

test("keys can be dotted, quoted or inside an inline table", async () => {
  for (const prefix of [
    "environment.",
    '# 🐍\r\n["env\\u0069ronment"]\r\n',
    'environment = { python = "bin", ',
  ]) {
    const text = await accept(prefix + "python-v|", "python-version");
    assert.equal(text, prefix + "python-version");
  }

  const rule = "invalid-argument-type";
  for (const key of ["'invalid-arg|'", '"invalid-=ar|g"']) {
    const quote = key[0];
    const text = await accept(`[rules]\n${key} = "warn"`, rule);
    assert.equal(text, `[rules]\n${quote}${rule}${quote} = "warn"`);
  }
});

test("completion respects comments and string boundaries", async () => {
  const line = '[rules]\r\nall = "wa|\r\n# keep';
  assert.equal(
    await accept(line, '"warn"'),
    '[rules]\r\nall = "warn"\r\n# keep',
  );
  const text = 'baseline = """\n[rules]\ninvalid-arg\n"""';
  assert.equal(await complete(text, text.indexOf('\n"""')), null);
  assert.equal(await complete("# comment", 9), null);
});

test("array entries have separate sets of already configured keys", async () => {
  const first = '[[overrides]]\ninclude = ["*.py"]\n';
  const second = '[[overrides]]\nexclude = ["*.pyi"]\n';
  const text = first + "\n" + second;
  const labels = async (offset) =>
    (await complete(text, offset)).items
      .map((item) => item.label)
      .filter((key) => key === "include" || key === "exclude");
  assert.deepEqual(await labels(first.length), ["exclude"]);
  assert.deepEqual(await labels(text.length), ["include"]);
});

test("table headers distinguish arrays of tables and resolve nested rules", async () => {
  assert.deepEqual(
    (await complete("[[", 2)).items.map(({ label }) => label),
    ["overrides"],
  );
  const prefix = "[[overrides]]\ninclude = ['*.py']\n";
  assert.equal(
    await accept(prefix + "[overrides.ru|]", "rules"),
    prefix + "[overrides.rules]",
  );
  assert.deepEqual(
    await markedText(prefix + '[overrides.rules]\nall = "bad"'),
    ['"bad"'],
  );
});

test("diagnostics retain their original UTF-16 ranges in arrays, inline tables and dotted keys", async () => {
  for (const [text, token] of [
    ['# 🐍\r\n[src]\r\ninclude = ["📦", false,]', "false"],
    ['environment = { python-version = "3.99" }', '"3.99"'],
    ['environment.pythn-version = "3.13"', "pythn-version"],
    ['[rules]\nall = "error"\nall = "ignore"', "all"],
  ]) {
    assert.deepEqual(await markedText(text), [token], text);
  }
});

test("TOML values with no JSON equivalent don't pass as optional settings", async () => {
  assert.deepEqual(
    await markedText("[analysis]\nstrict-equality-semantics = nan"),
    ["nan"],
  );
  assert.deepEqual(await markedText("[environment]\npython = 2025-12-31"), [
    "2025-12-31",
  ]);
});

test("legacy ZIP settings round-trip through the worker's TOML serializer", () => {
  const settings = {
    environment: { "python-version": "3.14" },
    overrides: [{ include: ["*.py"], rules: { all: "ignore" } }],
  };
  assert.deepEqual(parseSettings(stringify(settings)), settings);
});

test("settings reject incomplete assignments and duplicate keys", () => {
  const text = 'line-length =\n[format]\nquote-style = "single"';
  assert.throws(() => parseSettings(text));
  assert.throws(() => parseSettings("line-length = 88\nline-length = 79"));
});

describe("ruff.toml", () => {
  before(() => configure(RUFF_SCHEMA));
  after(() => configure(schema));

  test("the starter inherits Ruff's default selection", async () => {
    assert.deepEqual(await validate(DEFAULT_SETTINGS), []);
    const settings = parseSettings(DEFAULT_SETTINGS);
    assert.equal(settings.lint.select, undefined);
    assert.deepEqual(settings.lint["extend-select"], []);
  });

  test("complete rule selectors inside arrays and underline only the invalid selector", async () => {
    assert.equal(
      await accept('[lint]\nignore = ["F401", "B0|"]', '"B006"'),
      '[lint]\nignore = ["F401", "B006"]',
    );
    const text = '[lint]\nignore = ["F401", "ZZZ"]';
    const [problem] = await validate(text);
    assert.equal(text.slice(problem.range.start, problem.range.end), '"ZZZ"');
    assert.match(problem.message, /Unknown rule selector/);
  });

  test("complete nested tables and formatter options", async () => {
    assert.equal(await accept("[lint.is|]", "isort"), "[lint.isort]");
    const text = '[format]\nquote-style = "other"';
    assert.deepEqual(await markedText(text), ['"other"']);
    const fixed = await accept(text.replace("other", "s|"), '"single"');
    assert.deepEqual(await validate(fixed), []);
    assert.deepEqual(parseSettings(fixed), {
      format: { "quote-style": "single" },
    });
  });
});
