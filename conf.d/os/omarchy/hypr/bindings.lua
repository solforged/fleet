-- Personal Hyprland keybindings layered after Omarchy defaults.
-- Keeps Omarchy defaults for clipboard (Super+C/V/X/A), terminal (Super+Return),
-- window pop-out (Super+O), resize (Super+[Shift|Alt]+code:20/21), and Quickshell
-- menus/OSD, using o.rebind() wherever a chord replaces an Omarchy default.

-- Relocate Omarchy's Keybindings menu (displaced from Super+K below).
o.bind("SUPER + F1", "Keybindings", { menu = "learn.keybindings" })

-- Window management overrides.
-- Super+P takes Toggle split (displaced from Super+J below).
o.bind("SUPER + P", "Toggle split", hl.dsp.layout("togglesplit"))

-- Replace Omarchy's window transparency bind with a dwindle / scrolling toggle
-- backed by Omarchy's workspace-layout helpers so layouts persist across reloads
-- and Quickshell bar/dock indicators stay in sync.
o.rebind(
  "SUPER + BACKSPACE",
  "Toggle dwindle / scrolling layout",
  'if [ "$(omarchy-hyprland-workspace-layout-current)" = "scrolling" ]; then exec omarchy-hyprland-workspace-layout-toggle dwindle; else exec omarchy-hyprland-workspace-layout-toggle scrolling; fi'
)

-- Vim-direction focus, swap, and group movement.
-- Rebind colliding Omarchy defaults so they do not double-fire:
--   Super+J (toggle split), Super+K (keybindings), Super+L (cycle layout),
--   Super+Alt+K (tmux keybindings), Super+Alt+L (cycle layout back).
for _, d in ipairs({
  { key = "H", dir = "l", label = "left", rebind_focus = false, rebind_group = false },
  { key = "J", dir = "d", label = "down", rebind_focus = true, rebind_group = false },
  { key = "K", dir = "u", label = "up", rebind_focus = true, rebind_group = true },
  { key = "L", dir = "r", label = "right", rebind_focus = true, rebind_group = true },
}) do
  local bind_focus = d.rebind_focus and o.rebind or o.bind
  local bind_group = d.rebind_group and o.rebind or o.bind

  bind_focus("SUPER + " .. d.key, "Focus " .. d.label, hl.dsp.focus({ direction = d.dir }))
  o.bind("SUPER + SHIFT + " .. d.key, "Swap " .. d.label, hl.dsp.window.swap({ direction = d.dir }))
  bind_group("SUPER + ALT + " .. d.key, "Move into group " .. d.label, hl.dsp.window.move({ into_group = d.dir }))
end

-- CapsLock / F13 modal app-summon leader matching macOS skhd.
require("hypr.summon")
