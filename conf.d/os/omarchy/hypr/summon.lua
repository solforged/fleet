-- CapsLock / F13 modal app-summon leader for Hyprland on Omarchy 4.6+.
-- Mirrors macOS skhd bindings so macOS and Omarchy share muscle memory.
local APPS = {
  { name = "tern", key = "t", label = "Tern", classes = { "so.stencil.tern" }, exec = { "tern" } },
  { name = "ghostty", key = "T", label = "Ghostty", classes = { "com.mitchellh.ghostty", "ghostty" }, exec = { "ghostty", "xdg-terminal-exec" } },
  { name = "browser", key = "b", label = "Brave", classes = { "brave-browser", "chromium", "google-chrome" }, exec = { "brave", "google-chrome-stable", "omarchy-launch-browser" } },
  { name = "obsidian", key = "n", label = "Obsidian", classes = { "md.obsidian.Obsidian", "obsidian" }, exec = { "obsidian" } },
  { name = "signal", key = "c", label = "Signal", classes = { "signal" }, exec = { "signal-desktop", "omarchy-launch-signal" } },
  { name = "onepassword", key = "o", label = "1Password", classes = { "com.onepassword.OnePassword", "1password" }, exec = { "omarchy-launch-1password", "1password" }, bring = true },
  { name = "files", key = "f", label = "Files", classes = { "folio" }, exec = { "omarchy-launch-files", "folio" }, bring = true },
  { name = "steam", key = "s", label = "Steam", classes = { "steam" }, exec = { "steam" } },
}

-- code:66 is CapsLock (VoidSymbol under kb_options caps:none); code:191 is F13.
local LEADERS = {
  { key = "code:66", name = "CapsLock" },
  { key = "code:191", name = "F13" },
}
local SUBMAP = "summon"
local TIMEOUT_MS = 1000

local M = {}
local state = { seq = 0, return_to = {}, last = {} }
M.apps = APPS

local function shell_quote(str)
  return "'" .. tostring(str):gsub("'", "'\\''") .. "'"
end

local function notify(msg)
  hl.exec_cmd("notify-send " .. shell_quote(msg))
end

local function cmd_present(bin)
  if not bin or bin == "" then
    return false
  end
  if bin:sub(1, 1) == "/" then
    local f = io.open(bin, "r")
    if f then
      f:close()
      return true
    end
    return false
  end
  local path = os.getenv("PATH") or ""
  for dir in path:gmatch("[^:]+") do
    local f = io.open(dir .. "/" .. bin, "r")
    if f then
      f:close()
      return true
    end
  end
  return false
end

local function app_matches(app, win)
  local cls = string.lower(win.class or "")
  local init_cls = string.lower(win.initial_class or "")
  for _, candidate in ipairs(app.classes) do
    local want = string.lower(candidate)
    if cls == want or init_cls == want then
      return true
    end
  end
  return false
end

local function find_app(name)
  for _, app in ipairs(APPS) do
    if app.name == name then
      return app
    end
  end
  return nil
end

local function is_special(win)
  return win.workspace ~= nil and string.sub(win.workspace.name or "", 1, 8) == "special:"
end

local function focus(address)
  local sel = "address:" .. address
  hl.dispatch(hl.dsp.focus({ window = sel }))
  local win = hl.get_window(sel)
  if win and win.floating then
    hl.dispatch(hl.dsp.window.alter_zorder({ window = sel, mode = "top" }))
  end
end

local function app_windows(app)
  local out = {}
  for _, win in ipairs(hl.get_windows({})) do
    if win.mapped and app_matches(app, win) then
      out[#out + 1] = win
    end
  end
  return out
end

local function best_window(app, wins)
  for _, win in ipairs(wins) do
    if win.address == state.last[app.name] then
      return win
    end
  end
  local mon, ws = hl.get_active_monitor(), hl.get_active_workspace()
  local best, best_score = nil, -1
  for _, win in ipairs(wins) do
    local score = 0
    if mon and win.monitor and win.monitor.name == mon.name then
      score = score + 1000
    end
    if ws and win.workspace and win.workspace.id == ws.id then
      score = score + 100
    end
    if not is_special(win) then
      score = score + 10
    end
    if score > best_score or (score == best_score and win.focus_history_id < best.focus_history_id) then
      best, best_score = win, score
    end
  end
  return best
end

local function is_omarchy_launcher(bin)
  return bin ~= nil and (bin:match("^omarchy%-launch%-") ~= nil or bin:match("/omarchy%-launch%-") ~= nil)
end

local function launch(app)
  local prefix = cmd_present("uwsm-app") and "uwsm-app -- " or ""
  for _, cmd in ipairs(app.exec) do
    local bin = string.match(cmd, "^%S+")
    if cmd_present(bin) then
      if is_omarchy_launcher(bin) then
        hl.exec_cmd(cmd)
      else
        hl.exec_cmd(prefix .. cmd)
      end
      return
    end
  end
  notify("Summon: no launcher found for " .. app.name)
end

function M.summon(name)
  local app = find_app(name)
  if not app then
    return
  end
  local active = hl.get_active_window()
  if active and app_matches(app, active) then
    local back = state.return_to[app.name]
    if back and hl.get_window("address:" .. back) ~= nil then
      focus(back)
    end
    return
  end
  if active then
    state.return_to[app.name] = active.address
  end
  local wins = app_windows(app)
  if #wins == 0 then
    launch(app)
    return
  end
  local target = best_window(app, wins)
  state.last[app.name] = target.address
  local here = hl.get_active_workspace()
  local on_here = here and target.workspace and target.workspace.id == here.id
  if here and (app.bring and not on_here or is_special(target)) then
    hl.dispatch(
      hl.dsp.window.move({ window = "address:" .. target.address, workspace = tostring(here.id), follow = false })
    )
  end
  focus(target.address)
end

local function set_submap(name)
  hl.dispatch(hl.dsp.submap(name))
end

local function enter_summon()
  if hl.get_current_submap() == SUBMAP then
    set_submap("reset")
    return
  end
  set_submap(SUBMAP)
  state.seq = state.seq + 1
  local seq = state.seq
  hl.timer(function()
    if seq == state.seq and hl.get_current_submap() == SUBMAP then
      set_submap("reset")
    end
  end, { timeout = TIMEOUT_MS, type = "oneshot" })
end

local function key_spec(key)
  if string.match(key, "^%u$") then
    return "SHIFT + " .. string.lower(key)
  end
  return key
end

local function show_reference()
  local lines = { "Tap Caps Lock (or F13), then:" }
  for _, app in ipairs(APPS) do
    local shown = app.key == string.lower(app.key) and app.key or ("Shift-" .. string.lower(app.key))
    lines[#lines + 1] = shown .. "  " .. app.label
  end
  local text = table.concat(lines, "\n")
  if cmd_present("zenity") then
    hl.exec_cmd("zenity --info --no-markup --title='Summon shortcuts' --text=" .. shell_quote(text))
  else
    notify(text)
  end
end

for _, leader in ipairs(LEADERS) do
  hl.bind(leader.key, enter_summon, {
    submap_universal = true,
    description = "Summon leader (" .. leader.name .. ")",
  })
end

o.window({ title = "^Summon shortcuts$" }, {
  float = true,
  center = true,
})

hl.define_submap(SUBMAP, function()
  for _, app in ipairs(APPS) do
    hl.bind(key_spec(app.key), function()
      set_submap("reset")
      local ok, err = pcall(M.summon, app.name)
      if not ok then
        notify("Summon error: " .. tostring(err))
      end
    end, { description = "Summon " .. app.name })
  end
  hl.bind("SHIFT + slash", function()
    set_submap("reset")
    show_reference()
  end, { description = "Summon shortcut reference" })
  hl.bind("escape", hl.dsp.submap("reset"))
  hl.bind("CTRL + c", hl.dsp.submap("reset"))
end)

return M
