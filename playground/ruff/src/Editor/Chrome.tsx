import { loader } from "@monaco-editor/react";
import { useCallback, useRef, useState } from "react";
import { default as initRuff, LogLevel, Workspace } from "ruff_wasm";
import { Header, useTheme, setupMonaco, downloadZip } from "shared";
import { DEFAULT_PYTHON_SOURCE } from "../constants";
import ruffSchema from "../../../../ruff.schema.json";
import type { Playground } from "./api";
import Editor from "./Editor";
import {
  copyAsMarkdown,
  copyAsMarkdownLink,
  persist,
  persistLocal,
  restore,
  settingsFile,
  stringify,
} from "./settings";

function defaultPlayground(): Playground {
  return {
    pythonSource: DEFAULT_PYTHON_SOURCE,
    settingsSource: stringify(Workspace.defaultSettings()),
  };
}

export default function Chrome() {
  const initPromise = useRef<null | Promise<void>>(null);
  const [source, setSource] = useState<Playground | null>(null);
  const [revision, setRevision] = useState(0);
  const [resetCount, setResetCount] = useState(0);
  const [theme, setTheme] = useTheme();

  if (initPromise.current == null) {
    initPromise.current = startPlayground()
      .then(setSource)
      .catch((error) => {
        // oxlint-disable-next-line no-console
        console.error("Failed to initialize playground.", error);
      });
  }

  const handleChange = useCallback((source: Playground) => {
    setSource(source);
    setRevision((revision) => revision + 1);
    persistLocal(source);
  }, []);

  function handleReset() {
    handleChange(defaultPlayground());
    setResetCount((count) => count + 1);
  }

  async function handleDownload() {
    if (!source) return;
    const { format, content } = await settingsFile(source);
    await downloadZip(
      { "main.py": source.pythonSource, [`ruff.${format}`]: content },
      "ruff-playground",
    );
  }

  return (
    <main className="flex flex-col h-full bg-white dark:bg-ayu-background-dark">
      <Header
        theme={theme}
        tool="ruff"
        version={source && `v${Workspace.version()}`}
        onChangeTheme={setTheme}
        edit={revision}
        onShare={async () => {
          if (source) await persist(source);
        }}
        onCopyMarkdownLink={async () => {
          if (source) await copyAsMarkdownLink(source);
        }}
        onCopyMarkdown={async () => {
          if (source) await copyAsMarkdown(source);
        }}
        onDownload={handleDownload}
        onReset={source ? handleReset : undefined}
      />

      <div className="flex grow">
        {source != null && (
          <Editor
            theme={theme}
            source={source}
            resetCount={resetCount}
            onChange={handleChange}
          />
        )}
      </div>
    </main>
  );
}

// Run once during startup. Initializes monaco, loads the wasm file, and restores the previous editor state.
async function startPlayground(): Promise<Playground> {
  const ruff = await initRuff();
  ruff.initLogging(import.meta.env.DEV ? LogLevel.Debug : LogLevel.Info);

  const monaco = await loader.init();
  setupMonaco(monaco, {
    uri: "https://raw.githubusercontent.com/astral-sh/ruff/main/ruff.schema.json",
    fileMatch: ["ruff.json"],
    schema: ruffSchema,
  });

  return (await restore()) ?? defaultPlayground();
}
