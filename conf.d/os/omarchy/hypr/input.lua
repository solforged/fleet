-- Keyboard and pointer settings layered over Omarchy defaults.
-- Matches macOS key repeat timing (InitialKeyRepeat = 10, KeyRepeat = 1),
-- reserves CapsLock as a non-locking summon leader (both Shifts toggle CapsLock),
-- and leaves Right Alt (Alt_R) unbound for Omarchy's push-to-talk dictation.
hl.config({
  input = {
    kb_layout = "us",
    kb_options = "caps:none,shift:both_capslock_cancel",
    sensitivity = 0,
    follow_mouse = 1,
    numlock_by_default = true,
    repeat_delay = 150,
    repeat_rate = 67,
  },
})
