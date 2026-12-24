import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@oh-my-pi/pi-coding-agent";
import type { STTController, SttTarget } from "@oh-my-pi/pi-coding-agent/stt";
import { cleanDraft, correctPhrase, insideLiteral, isCommand, readDictionary, remember } from "../dictation/draft.mjs";

interface DraftTarget extends SttTarget {
  text(): string;
  cursor(): number;
  replaceRange(from: number, to: number, text: string): void;
}

// Reloading an extension can bind the new session before disposing the old one.
const originalStart = Symbol.for("fleet.dictation.start");
type Start = STTController["start"] & { [originalStart]?: STTController["start"] };

// omp's plain-text setter would replace attachment and collapsed paste chips with their labels.
function hasChips(ui: ExtensionUIContext, draft: string) {
  const chips = ["chip.paste", "chip.image", "chip.video", "chip.audio", "chip.secret"] as const;
  return draft.includes("#") && chips.some(chip => draft.includes(`${ui.theme.symbols.symbol(chip)} #`));
}

export function dictationActions(file: string) {
  let undo: { after: string; restore: (ui: ExtensionUIContext) => void } | undefined;
  let revision = 0;
  function reset() {
    undo = undefined;
    revision++;
  }

  function edit(transform: (draft: string, ui: ExtensionUIContext) => string | Promise<string | undefined>) {
    return async ({ ui }: ExtensionContext) => {
      const before = ui.getEditorText();
      if (isCommand(before)) return;
      const started = revision;
      let after;
      try {
        after = await transform(before, ui);
      } catch (error) {
        ui.notify(`${file}: ${error instanceof Error ? error.message : String(error)}`, "error");
        return;
      }
      if (after === undefined || after === before) return;
      if (started !== revision || ui.getEditorText() !== before) {
        ui.notify("Draft changed; left it untouched.", "warning");
        return;
      }
      if (hasChips(ui, before) || isCommand(after)) {
        ui.notify("Dictation can't safely replace a draft with attachments or a command.", "warning");
        return;
      }
      ui.setEditorText(after);
      undo = { after, restore: ui => ui.setEditorText(before) };
      revision++;
    };
  }

  // omp commits one segment at each pause. Its clearStatus callback runs once
  // after the last successful commit, unlike stop() which can also cancel.
  function attach(controller: STTController, ui: ExtensionUIContext) {
    const start = (controller.start as Start)[originalStart] ?? controller.start;
    const wrapped: STTController["start"] = function (this: STTController, target, callbacks) {
      const editor = target as DraftTarget;
      if (typeof editor.replaceRange !== "function" || typeof editor.text !== "function" ||
          typeof editor.cursor !== "function" || typeof callbacks.clearStatus !== "function") {
        return start.call(this, target, callbacks);
      }
      const before = editor.text();
      const from = editor.cursor();
      const started = revision;
      let spoken = "";
      const capture: SttTarget = {
        setVolatileText: text => editor.setVolatileText(text),
        clearVolatileText: () => editor.clearVolatileText(),
        commitVolatileText(text) {
          editor.commitVolatileText(text);
          spoken += text;
        },
        deleteBeforeCursor: count => editor.deleteBeforeCursor(count),
        submit: () => editor.submit(),
      };
      return start.call(this, capture, {
        ...callbacks,
        clearStatus() {
          callbacks.clearStatus();
          if (!spoken || started !== revision || controller.start !== wrapped) return;
          const raw = editor.text();
          const end = from + spoken.length;
          // Never infer the spoken span from a diff: typing, moving the caret,
          // or changing conversations during a capture must not restyle prose.
          if (editor.cursor() !== end || raw !== ui.getEditorText() ||
              raw !== before.slice(0, from) + spoken + before.slice(from) ||
              isCommand(raw) || insideLiteral(raw, from)) return;
          try {
            const cleaned = cleanDraft(spoken, readDictionary(file));
            if (cleaned === spoken) return;
            const after = raw.slice(0, from) + cleaned + raw.slice(end);
            if (isCommand(after)) return;
            editor.replaceRange(from, end, cleaned);
            undo = { after, restore: () => editor.replaceRange(from, from + cleaned.length, spoken) };
            revision++;
          } catch (error) {
            callbacks.showWarning(`Dictation cleanup failed: ${error instanceof Error ? error.message : error}`);
          }
        },
      });
    };
    controller.start = Object.assign(wrapped, { [originalStart]: start });
    return () => {
      if (controller.start === wrapped) controller.start = start;
    };
  }

  return {
    attach,
    reset,
    clean: edit(draft => cleanDraft(draft, readDictionary(file))),
    teach: edit(async (draft, ui) => {
      const heard = (await ui.input("Heard phrase"))?.trim();
      if (!heard) return;
      const intended = (await ui.input("Intended text"))?.trim();
      if (!intended) return;
      const saved = await remember(file, heard, intended, (previous: string) =>
        ui.confirm("Replace dictation entry?", `Change “${heard}” from “${previous}” to “${intended}”?`));
      if (!saved) return;
      ui.notify("Dictation entry saved.", "info");
      return correctPhrase(draft, heard, intended);
    }),
    restore({ ui }: ExtensionContext) {
      const last = undo;
      reset();
      if (!last || ui.getEditorText() !== last.after) {
        ui.notify("No unchanged dictation edit to restore.", "warning");
        return;
      }
      last.restore(ui);
    },
  };
}

export default function dictation(pi: ExtensionAPI) {
  const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".omp", "agent");
  const actions = dictationActions(join(agentDir, "dictation.json"));
  let detach: (() => void) | undefined;
  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.ui.composer) return;
    try {
      // This internal subpath only exists in compatible omp builds. A static
      // import would also disable all three manual shortcuts if it disappeared.
      const { STTController } = await import("@oh-my-pi/pi-coding-agent/stt");
      if (typeof STTController?.prototype.start !== "function") throw new Error("No compatible STT controller");
      detach = actions.attach(STTController.prototype, ctx.ui);
    } catch (error) {
      ctx.ui.notify(`Automatic cleanup unavailable; use Ctrl+Alt+V. ${error}`, "warning");
    }
  });
  pi.on("session_shutdown", () => detach?.());
  pi.on("input", actions.reset);
  pi.on("session_switch", actions.reset);
  pi.on("session_clear", actions.reset);
  pi.registerShortcut("ctrl+alt+v", { description: "Clean dictation in the draft", handler: actions.clean });
  pi.registerShortcut("ctrl+alt+d", { description: "Teach a dictation correction", handler: actions.teach });
  pi.registerShortcut("ctrl+alt+u", { description: "Restore the last dictation edit", handler: actions.restore });
}
