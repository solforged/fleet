-- Personal window appearance, layout, and window-rule overrides on Omarchy 4.6+.
-- Leaves Omarchy theme colors and Quickshell layer rules intact so `omarchy theme set`
-- continues to style borders, bar, menus, and lock screen cleanly.
hl.config({
  general = {
    gaps_in = 5,
    gaps_out = 10,
    border_size = 2,
    resize_on_border = true,
    extend_border_grab_area = 8,
    hover_icon_on_border = true,
    allow_tearing = false,
    layout = "dwindle",
  },
  decoration = {
    rounding = 0,
    shadow = { enabled = false },
    blur = { enabled = false },
  },
  layout = {
    single_window_aspect_ratio = { 16, 10 },
    single_window_aspect_ratio_tolerance = 0,
  },
  dwindle = {
    preserve_split = true,
    force_split = 2,
  },
  scrolling = {
    column_width = 0.49,
    fullscreen_on_one_column = false,
  },
  misc = {
    disable_scale_notification = true,
    focus_on_activate = true,
    on_focus_under_fullscreen = 1,
    key_press_enables_dpms = true,
    mouse_move_enables_dpms = true,
    allow_session_lock_restore = true,
  },
  cursor = {
    hide_on_key_press = true,
    warp_on_change_workspace = 1,
  },
  ecosystem = {
    no_update_news = true,
    no_donation_nag = true,
  },
})

-- Tag Tern alongside standard Linux terminals so universal Super+C/V clipboard
-- routing recognizes it as a terminal.
hl.window_rule({
  name = "fleet-tag-terminals",
  match = {
    class = "^(so\\.stencil\\.tern|com\\.mitchellh\\.ghostty|ghostty|Alacritty|kitty|foot|org\\.codeberg\\.dnkl\\.foot|wezterm)$",
  },
  tag = "+terminal",
})

hl.window_rule({
  name = "fleet-onepassword-dialog",
  match = { class = "^(com\\.onepassword\\.OnePassword|1[pP]assword)$" },
  float = true,
  center = true,
  size = "875 600",
  no_screen_share = true,
})

hl.window_rule({
  name = "fleet-mpv-idle-inhibit",
  match = { class = "^mpv$" },
  idle_inhibit = "fullscreen",
})

hl.window_rule({
  name = "fleet-pop-rounding",
  match = { tag = "pop" },
  rounding = 8,
})

-- Gaming workspace, Proton float, and controller cursor-hide rules for amarna.
require("hypr.gaming")
