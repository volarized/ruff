import MonacoEditor from "@monaco-editor/react";
import type { editor } from "monaco-editor";
import { useState } from "react";
import { stringifyToml, type Theme, useTomlEditor } from "shared";
import type { SettingsFormat } from "./api";
import { asToml, parseSettings } from "./settings";

export default function SettingsEditor({
  visible,
  source,
  format,
  theme,
  onChange,
}: {
  visible: boolean;
  source: string;
  format: SettingsFormat;
  theme: Theme;
  onChange: (source: string) => void;
}) {
  const [model, setModel] = useState<editor.ITextModel | null>(null);
  useTomlEditor(visible && format === "toml" ? model : null);

  function handleMount(editor: editor.IStandaloneCodeEditor) {
    const model = editor.getModel();
    if (!model) return;
    setModel(model);

    editor.addAction({
      id: "copyAsRuffToml",
      label: "Copy as ruff.toml",
      contextMenuGroupId: "9_cutcopypaste",
      contextMenuOrder: 3,
      async run() {
        const text = await asToml(model.getValue(), format);
        await navigator.clipboard.writeText(text);
      },
    });

    editor.addAction({
      id: "copyAsPyproject.toml",
      label: "Copy as pyproject.toml",
      contextMenuGroupId: "9_cutcopypaste",
      contextMenuOrder: 4,
      async run() {
        const ruff = await parseSettings(model.getValue(), format);
        await navigator.clipboard.writeText(
          await stringifyToml({ tool: { ruff } }),
        );
      },
    });

    editor.onDidPaste(async ({ range }) => {
      // Only convert whole files. A snippet may be part of a larger TOML value.
      if (!model.getFullModelRange().equalsRange(range)) return;
      const version = model.getVersionId();
      const text = model.getValue();
      try {
        const settings = await convertPaste(text, format);
        if (
          settings !== text &&
          !model.isDisposed() &&
          model.getVersionId() === version
        ) {
          editor.executeEdits("pasteSettings", [{ range, text: settings }]);
        }
      } catch {
        // Leave incomplete or invalid input in the editor for the user to fix.
      }
    });
  }

  return (
    <MonacoEditor
      options={{
        readOnly: false,
        minimap: { enabled: false },
        fontSize: 14,
        roundedSelection: false,
        scrollBeyondLastLine: false,
        contextmenu: true,
      }}
      onMount={handleMount}
      wrapperProps={visible ? {} : { style: { display: "none" } }}
      language={format}
      path={`ruff.${format}`}
      defaultValue={source}
      theme={theme === "light" ? "Ayu-Light" : "Ayu-Dark"}
      onChange={(value) => onChange(value ?? "")}
    />
  );
}

async function convertPaste(text: string, format: SettingsFormat) {
  if (text.trimStart().startsWith("{")) {
    return format === "json" ? text : asToml(text, "json");
  }
  const settings = await parseSettings(text, "toml");
  const ruff = settings.tool?.ruff;
  if (format === "json") return JSON.stringify(ruff ?? settings, null, 2);
  if (ruff == null) return text;
  return stringifyToml(ruff);
}
