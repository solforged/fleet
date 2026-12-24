import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { parakeetStatus } from "./cache.mjs";

export default function (pi: ExtensionAPI) {
  const settings = pi.pi.settings;
  const mic = lookup("stt.enabled")!;
  const roles = lookup("modelRoles")!;
  function refresh() {
    const selected = settings.getModelRole("dictation") === "local/parakeet-tdt-0.6b-v2";
    mic.override(settings, selected && parakeetStatus() === "cached");
  }

  // Don't let a preset switch route the microphone to an unprepared model.
  lookup("stt.submitTrigger")!.override(settings, "never");
  const unsubscribe = roles.listen(settings, refresh);
  pi.on("session_shutdown", unsubscribe);
  pi.on("session_start", refresh);
  pi.on("session_switch", refresh);
  pi.registerCommand("dictation", {
    description: "Recheck local dictation after models pull parakeet",
    handler: async (_args, ctx) => {
      refresh();
      if (mic.get(settings)) ctx.ui.notify("Parakeet ready. Hold Space or use the Tern mic.", "info");
      else if (parakeetStatus() !== "cached") ctx.ui.notify("Run `models pull parakeet`, then /dictation.", "warning");
      else ctx.ui.notify("Select local/parakeet-tdt-0.6b-v2 for dictation.", "warning");
    },
  });
}
