-- Display configuration for amarna (32" 4K panel @ 1.25x -> 3072x1728 logical desktop).
-- Note: Omarchy's graphical Display panel (omarchy-settings) also writes this file.
-- Deploy as a seed/track-local file or reconcile after GUI layout edits.
hl.monitor({
  output = "",
  mode = "highrr",
  position = "auto",
  scale = 1.25,
})

hl.config({
  xwayland = {
    force_zero_scaling = true,
  },
})
