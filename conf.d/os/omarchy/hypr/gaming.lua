-- Additive gaming window rules for amarna on Omarchy 4.6+ (required from looknfeel.lua).
-- Omarchy's default/hypr/apps/{games,steam,battlenet}.lua already handle core +game
-- tagging, fullscreen idle_inhibit, Steam float/tile & Friends List sizing, Proton
-- float, native Linux Steam SteamGameId tagging/fullscreening, and 2-second controller
-- cursor auto-hide. Only host-specific workspace routing and missing rules live here.
local GAMING_WORKSPACE = 9

-- Tag extra game surfaces that default/hypr/apps/games.lua does not cover so
-- Omarchy's +game idle-inhibit and controller cursor-hide rules apply to them too.
o.window("^(gamescope|.*\\.exe)$", { tag = "+game" })

if GAMING_WORKSPACE ~= nil then
  local ws_silent = tostring(GAMING_WORKSPACE) .. " silent"

  -- Route all +game windows (Omarchy's defaults plus gamescope/*.exe above) to workspace 9.
  o.window({ tag = "game" }, { workspace = ws_silent })

  -- Route Steam, Lutris, and non-numeric steam_app_* launchers (e.g. Battle.net) to workspace 9.
  o.window("^(steam_app_.*|net\\.lutris\\.Lutris|lutris)$", { workspace = ws_silent })
  o.window({ class = "^steam$", title = ".+" }, { workspace = ws_silent })
end

-- Keep Steam toast popups from grabbing focus.
o.window({ class = "^steam$", title = "^notificationtoasts_.*$" }, { no_initial_focus = true })

-- Prevent Proton games from stealing focus when launching silently on workspace 9,
-- while leaving Battle.net launcher activation intact.
o.window({ class = "^steam_app_.*$", title = "negative:^Battle\\.net.*" }, { focus_on_activate = false })

-- Move native Linux Steam games (tagged +steam-game via SteamGameId in
-- default/hypr/apps/steam.lua, or detected via SteamGameId directly if this
-- listener runs first) silently to the gaming workspace without duplicating
-- steam.lua's tagging or fullscreening.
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

local function is_native_steam_game(win)
  if o.has_tag(win, "steam-game") then
    return true
  end
  local class = win.class or ""
  if class == "steam" or class:match("^steam_app_") then
    return false
  end
  if o.has_tag(win, "chromium-based-browser") or o.has_tag(win, "firefox-based-browser") or o.has_tag(win, "terminal") then
    return false
  end
  if win.floating and not o.has_tag(win, "omarchy-mode-opened") then
    return false
  end
  return steam_game_id(win.pid) ~= nil
end

if GAMING_WORKSPACE ~= nil then
  hl.on("window.open", function(win)
    if not win or (win.workspace and win.workspace.id == GAMING_WORKSPACE) then
      return
    end
    if not is_native_steam_game(win) then
      return
    end
    hl.dispatch(hl.dsp.window.move({ workspace = tostring(GAMING_WORKSPACE), follow = false, window = win }))
  end)
end
