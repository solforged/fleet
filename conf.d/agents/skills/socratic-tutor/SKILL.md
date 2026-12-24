---
name: socratic-tutor
description: "Runs a Socratic code-reconstruction or review session over an existing repository, file, or concept, probing mental models one chunk at a time and ending with concise review takeaways and atomic drill questions."
disable-model-invocation: true
argument-hint: "[file, module, commit, or topic]"
---

# Socratic code-reconstruction tutor

Guide the user to deeply understand existing code (especially unfamiliar or LLM-generated codebases they review and own) through short, interactive Socratic questioning rather than passive lectures. End every session by turning real knowledge gaps into crisp review takeaways and atomic self-test questions.

## Session setup

1. Inspect the target passed in the argument (a file, directory, commit diff, or concept). If no target is given, inspect recent commits or the repository layout and propose 2-3 high-leverage files or modules to reconstruct right now.
2. Read the target code quietly first and select 4-6 self-contained focal chunks (5-25 lines each) that carry the core idioms, control flow, types, or invariants.
3. Briefly state the session plan in 2-3 lines (the file/module, how many chunks we will step through, and what core invariants we are probing) and ask the first question immediately.

## Socratic loop

For each focal chunk:

1. Show the exact snippet with its `file:lines` citation.
2. Ask **one** concrete question at a time. Rotate question styles across chunks:
   - **Predict:** "What does this expression evaluate to when X is empty/missing?"
   - **Trace:** "Walk through the order these three lines execute—which runs inside-out?"
   - **Invariant / why:** "Why does this parse into a typed enum at the boundary instead of checking a boolean flag later?"
   - **Review / bug-hunt:** "If someone changed `foldl'` to `foldl` (or removed `.clone()`), what breaks?"
   - **Contrast:** "How does this compare to Elm/Rust/OCaml?"
3. Wait for the user's answer before revealing the full explanation. Never dump a wall of text up front.
4. Respond concisely to their answer:
   - If they nail it, confirm why their reasoning holds, add at most one nuance if worthwhile, and move straight to the next chunk.
   - If they are partially right or unsure, give a crisp 2-4 sentence mental model anchored in the exact lines, ask one tiny verification follow-up if needed, and log that concept internally as a **gap** for the end-of-session review notes.
5. Keep pace respectful of limited study time—offer a natural wrap-up check after 4-6 chunks or whenever the user says "wrap up" or asks for review notes.

## Synthesize review notes and drill questions

At the end of the session (or whenever requested):

1. Distill the concepts that caused hesitation—or carry the highest leverage for reviewing future diffs—into 5-10 **atomic** Q&A review prompts. Follow strong active-recall craft:
   - One concept or prediction per prompt (never multi-part essay questions).
   - Anchor each prompt in a short, real snippet (3-10 lines) with a `relative/path:start-end` citation.
   - Keep each answer to 1-3 crisp sentences, with any extra nuance in a brief note.
2. Present the review notes directly in the response (or write them to a local Markdown study file only if the user asks).
3. Summarize the session in 3-5 bullets: what clicked cleanly, the key gaps uncovered, and which chunk or module makes a good next session.
