-- Gaming window rules for amarna on Omarchy 4.6+ (required from looknfeel.lua).
-- Routes Steam/Lutris/games silently to workspace 9, inhibits idle while fullscreen,
-- suppresses Proton focus stealing, and auto-hides the cursor during controller play.
local GAMING_WORKSPACE = 9
local GAME_CLASS_PATTERN = "steam_app_.*|steam_proton|gamescope|.*\\.exe"

local function has_tag(win, name)
  for _, tag in ipairs(win and win.tags or {}) do
    if tag:gsub("%*$", "") == name then
      return true
    end
  end
  return false
end

if GAMING_WORKSPACE ~= nil then
  local ws_silent = tostring(GAMING_WORKSPACE) .. " silent"

  hl.window_rule({
    name = "fleet-gaming-workspace",
    match = { class = "^(" .. GAME_CLASS_PATTERN .. "|net\\.lutris\\.Lutris|lutris)$" },
    workspace = ws_silent,
  })

  hl.window_rule({
    name = "fleet-gaming-workspace-steam",
    match = { class = "^steam$", title = ".+" },
    workspace = ws_silent,
  })

  hl.window_rule({
    name = "fleet-gaming-workspace-content",
    match = { content = "game" },
    workspace = ws_silent,
  })
end

hl.window_rule({
  name = "fleet-tag-games-content",
  match = { content = "game" },
  tag = "+game",
})

hl.window_rule({
  name = "fleet-tag-games-class",
  match = { class = "^(" .. GAME_CLASS_PATTERN .. ")$" },
  tag = "+game",
})

hl.window_rule({
  name = "fleet-game-idle-inhibit",
  match = { tag = "game" },
  idle_inhibit = "fullscreen",
})

hl.window_rule({
  name = "fleet-steam-idle-inhibit",
  match = { class = "^steam$" },
  idle_inhibit = "fullscreen",
})

hl.window_rule({
  name = "fleet-float-steam-subwindows",
  match = { class = "^steam$", title = "negative:^Steam$" },
  float = true,
})

hl.window_rule({
  name = "fleet-steam-toasts-no-focus",
  match = { class = "^steam$", title = "^notificationtoasts_.*$" },
  no_initial_focus = true,
})

hl.window_rule({
  name = "fleet-steam-friends-size",
  match = { class = "^steam$", title = "Friends List" },
  size = "460 800",
})

hl.window_rule({
  name = "fleet-float-proton-games",
  match = { class = "^steam_app_\\d+$" },
  float = true,
})

hl.window_rule({
  name = "fleet-steam-games-no-focus-steal",
  match = { class = "^steam_app_.*$", title = "negative:^Battle\\.net.*" },
  focus_on_activate = false,
})

local saved_cursor_timeout = nil
local function update_game_cursor(win)
  local focused_game = has_tag(win, "game")
  if focused_game and saved_cursor_timeout == nil then
    saved_cursor_timeout = hl.get_config("cursor.inactive_timeout")
    if saved_cursor_timeout == 0 then
      hl.config({ cursor = { inactive_timeout = 2 } })
    end
  elseif not focused_game and saved_cursor_timeout ~= nil then
    if saved_cursor_timeout == 0 then
      hl.config({ cursor = { inactive_timeout = 0 } })
    end
    saved_cursor_timeout = nil
  end
end

local function steam_game_id(pid)
  local file = pid and pid > 0 and io.open("/proc/" .. tostring(pid) .. "/environ", "rb")
  if not file then
    return nil
  end
  local env = "\0" .. (file:read("*a") or "")
  file:close()
  local id = env:match("%zSteamGameId=(%d+)%z")
  return id ~= "0" and id or nil
end

hl.on("window.open", function(win)
  if not win or win.floating or has_tag(win, "game") then
    return
  end
  local class = win.class or ""
  if class == "steam" or class:match("browser") or has_tag(win, "terminal") then
    return
  end
  if not steam_game_id(win.pid) then
    return
  end
  hl.dispatch(hl.dsp.window.tag({ tag = "+game", window = win }))
  if (win.fullscreen or 0) == 0 then
    hl.dispatch(hl.dsp.window.fullscreen({ mode = "fullscreen", action = "set", window = win }))
  end
  if GAMING_WORKSPACE ~= nil then
    hl.dispatch(hl.dsp.window.move({ workspace = GAMING_WORKSPACE, follow = false, window = win }))
  end
  update_game_cursor(hl.get_active_window())
end)

hl.on("window.active", update_game_cursor)
hl.on("config.reloaded", function()
  saved_cursor_timeout = nil
  update_game_cursor(hl.get_active_window())
end)
