-- Omarchy 4.6+ ("Quattro") Hyprland entry point (Lua).
-- Bootstraps Omarchy system defaults first so personal modules override cleanly.
-- Never edit /usr/share/omarchy directly; put overrides in sibling ~/.config/hypr/*.lua files.
dofile((os.getenv("OMARCHY_PATH") or "/usr/share/omarchy") .. "/default/hypr/bootstrap.lua")

require("default.hypr.omarchy")

require("hypr.monitors")
require("hypr.input")
require("hypr.bindings")
require("hypr.looknfeel")
require("hypr.autostart")

-- Dynamic toggles, disabled input devices, persisted workspace layouts, and
-- Display panel monitor settings (matches /usr/share/omarchy/config/hypr/hyprland.lua).
require("default.hypr.toggles")
