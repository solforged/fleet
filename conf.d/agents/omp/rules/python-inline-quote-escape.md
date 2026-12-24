---
description: Avoid backslash-escaped quotes inside single-quoted python3 -c f-strings
condition:
  - "python3\\s+-c\\s+'[^']*f\"[^\"\\n]*\\\\\""
  - "python3\\s+-c\\s+\"[^\"]*f'[^'\\n]*\\\\'\""
scope:
  - tool:bash
interruptMode: never
repeatMode: always
---

# Avoid escaped quotes in inline Python f-strings

Do not write backslash-escaped quotes inside `python3 -c` f-string expressions
(for example `python3 -c '... f"{d[\"k\"]}" ...'`), because Python rejects
escaped string delimiters inside `{...}` with a syntax error.

Prefer `eval(language="py")` or a quoted heredoc (`python3 - <<'PY'`), or use
alternate quotes (`f"{d['k']}"`) inside the f-string expression.
