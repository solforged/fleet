-- Display configuration for amarna (32" 4K panel @ 1.25x -> 3072x1728 logical desktop).
-- Omarchy's Display panel saves per-monitor choices in ~/.local/state/omarchy/monitors/settings
-- (applied after this file via default.hypr.toggles -> default.hypr.monitor-settings) rather
-- than editing monitors.lua, so this file stays safely symlinked from the fleet repo.
-- Uncomment below to ignore Display panel state and let this file alone own monitor rules:
-- omarchy_monitor_panel_settings = false
--
-- Note: xwayland.force_zero_scaling = true is already set by default/hypr/envs.lua.
hl.monitor({
  output = "",
  mode = "highrr",
  position = "auto",
  scale = 1.25,
})
