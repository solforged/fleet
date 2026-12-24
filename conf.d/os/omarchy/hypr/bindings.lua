-- Personal Hyprland keybindings layered after Omarchy defaults.
-- Preserves Omarchy Quickshell chords (Super+Space, Super+Alt+Space, Super+Ctrl+T/W,
-- XF86 audio/brightness/media OSD) while restoring cross-OS fleet muscle memory.
local mod = "SUPER"

local function has_tag(win, name)
  for _, tag in ipairs(win and win.tags or {}) do
    if tag:gsub("%*$", "") == name then
      return true
    end
  end
  return false
end

local function layer_has_keyboard()
  for _, layer in ipairs(hl.get_layers()) do
    if layer.mapped and layer.layer >= 2 and layer.keyboard_interactivity ~= 0 then
      return true
    end
  end
  return false
end

local function dispatch_shortcut(mods, key)
  local win
  if not layer_has_keyboard() then
    win = hl.get_active_window()
    if not win then
      return
    end
  end
  hl.dispatch(hl.dsp.send_key_state({ mods = mods, key = key, state = "down", window = win }))
  hl.timer(function()
    hl.dispatch(hl.dsp.send_key_state({ mods = mods, key = key, state = "up", window = win }))
  end, { timeout = 50, type = "oneshot" })
end

local function clipboard_key(key)
  return function()
    local terminal = not layer_has_keyboard() and has_tag(hl.get_active_window(), "terminal")
    dispatch_shortcut(terminal and "CTRL SHIFT" or "CTRL", key)
  end
end

local function toggle_pop()
  local win = hl.get_active_window()
  if not win then
    return
  end
  if win.pinned then
    hl.dispatch(hl.dsp.window.pin({ window = win }))
    hl.dispatch(hl.dsp.window.float({ action = "off", window = win }))
    hl.dispatch(hl.dsp.window.tag({ tag = "-pop", window = win }))
    return
  end
  if not win.floating then
    hl.dispatch(hl.dsp.window.float({ action = "on", window = win }))
  end
  hl.dispatch(hl.dsp.window.resize({ x = 1300, y = 900, relative = false, window = win }))
  hl.dispatch(hl.dsp.window.center({ window = win }))
  hl.dispatch(hl.dsp.window.pin({ window = win }))
  hl.dispatch(hl.dsp.window.alter_zorder({ window = win, mode = "top" }))
  hl.dispatch(hl.dsp.window.tag({ tag = "+pop", window = win }))
end

hl.on("window.move_to_workspace", function(win, ws)
  if not (win and ws and win.monitor and ws.monitor) then
    return
  end
  if win.monitor.id == ws.monitor.id or not has_tag(win, "pop") then
    return
  end
  local target = "address:" .. win.address
  hl.timer(function()
    hl.dispatch(hl.dsp.window.center({ window = target }))
  end, { timeout = 1, type = "oneshot" })
end)

-- Universal clipboard (Ctrl+Shift in terminals, Ctrl elsewhere).
hl.bind(mod .. " + C", clipboard_key("C"), { description = "Copy" })
hl.bind(mod .. " + V", clipboard_key("V"), { description = "Paste" })
hl.bind(mod .. " + X", function() dispatch_shortcut("CTRL", "X") end, { description = "Cut" })
hl.bind(mod .. " + A", function() dispatch_shortcut("CTRL", "A") end, { description = "Select all" })

-- Primary terminal via xdg-terminals.list (Tern first, Ghostty fallback).
hl.bind(mod .. " + Return", hl.dsp.exec_cmd("uwsm app -- xdg-terminal-exec"), { description = "Terminal" })

-- Window management extras.
hl.bind(mod .. " + O", toggle_pop, { description = "Pop out window" })
hl.bind(mod .. " + P", hl.dsp.layout("togglesplit"), { description = "Toggle split" })
hl.bind(mod .. " + BackSpace", function()
  local ws = hl.get_active_workspace()
  if not ws or not ws.id or ws.id < 1 then
    return
  end
  local next_layout = ws.tiled_layout == "scrolling" and "dwindle" or "scrolling"
  hl.workspace_rule({ workspace = tostring(ws.id), layout = next_layout })
  local label = next_layout == "scrolling" and "Scrolling layout" or "Dwindle layout"
  hl.exec_cmd("notify-send -t 1500 'Workspace layout' '" .. label .. "'")
end, { description = "Toggle dwindle / scrolling layout" })

-- Vim-direction focus, swap, and group movement.
for _, d in ipairs({
  { "H", "left" },
  { "J", "down" },
  { "K", "up" },
  { "L", "right" },
}) do
  hl.bind(mod .. " + " .. d[1], hl.dsp.focus({ direction = d[2] }), { description = "Focus " .. d[2] })
  hl.bind(mod .. " + SHIFT + " .. d[1], hl.dsp.window.swap({ direction = d[2] }), { description = "Swap " .. d[2] })
  hl.bind(mod .. " + ALT + " .. d[1], hl.dsp.window.move({ into_group = d[2] }), { description = "Move into group " .. d[2] })
end

-- Fine/coarse window resize (minus/equal: code:20/21).
hl.bind(mod .. " + code:20", hl.dsp.window.resize({ x = -100, y = 0, relative = true }), { description = "Shrink width" })
hl.bind(mod .. " + code:21", hl.dsp.window.resize({ x = 100, y = 0, relative = true }), { description = "Grow width" })
hl.bind(mod .. " + SHIFT + code:20", hl.dsp.window.resize({ x = 0, y = -100, relative = true }), { description = "Shrink height" })
hl.bind(mod .. " + SHIFT + code:21", hl.dsp.window.resize({ x = 0, y = 100, relative = true }), { description = "Grow height" })
hl.bind(mod .. " + ALT + code:20", hl.dsp.window.resize({ x = -25, y = 0, relative = true }), { description = "Shrink width fine" })
hl.bind(mod .. " + ALT + code:21", hl.dsp.window.resize({ x = 25, y = 0, relative = true }), { description = "Grow width fine" })

-- CapsLock / F13 modal app-summon leader matching macOS skhd.
require("hypr.summon")
