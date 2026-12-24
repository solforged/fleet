-- Keyboard and pointer settings layered over Omarchy defaults.
-- Matches macOS key repeat timing (InitialKeyRepeat = 10, KeyRepeat = 1) and
-- reserves CapsLock as a non-locking summon leader (both Shifts toggle CapsLock).
hl.config({
  input = {
    kb_layout = "us",
    kb_options = "caps:none,compose:ralt,shift:both_capslock_cancel",
    sensitivity = 0,
    follow_mouse = 1,
    numlock_by_default = true,
    repeat_delay = 150,
    repeat_rate = 67,
  },
})
