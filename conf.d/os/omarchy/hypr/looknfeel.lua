-- Personal window appearance, layout, and window-rule deltas on Omarchy 4.6+.
-- Omarchy defaults (default/hypr/looknfeel.lua, apps/{1password,system,terminals}.lua)
-- already own gaps, borders, shadows/blur, dwindle/scrolling column defaults,
-- 1Password floating/no_screen_share, standard terminal tags, and pop rounding.
hl.config({
  layout = {
    single_window_aspect_ratio = { 16, 10 },
    single_window_aspect_ratio_tolerance = 0,
  },
  scrolling = {
    fullscreen_on_one_column = false,
  },
})

-- Tag Tern so universal Super+C/V clipboard and input-method rules recognize it.
o.window("^so\\.stencil\\.tern$", { tag = "+terminal" })

-- Keep the display awake while mpv plays fullscreen video.
o.window("^mpv$", { idle_inhibit = "fullscreen" })

-- Gaming workspace routing and additive Steam/Proton rules for amarna.
require("hypr.gaming")
