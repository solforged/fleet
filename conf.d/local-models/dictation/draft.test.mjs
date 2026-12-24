import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { dictationActions } from "../extensions/dictation.ts";
import { cleanDraft } from "./draft.mjs";

test("cleans a dictated prompt without changing the meaning of turn", () => {
  assert.equal(
    cleanDraft("Um, let's try Tern with oh em pee in turn. I'm not sure it'll work. New paragraph. Can we undo it?"),
    "let's try Tern with omp in Tern. I'm not sure it'll work\n\ncan we undo it?",
  );
  assert.equal(cleanDraft("Turn the mic on in turn. Can we turn it off?"), "turn the mic on in Tern. can we turn it off?");
});

test("drops only standalone hesitations, not hedges, repetition, corrections or compounds", () => {
  assert.equal(
    cleanDraft("Umm... Uh, I, uh, I don't, I don't know. Actually, I mean maybe. Wait, uhhh, no. Can we, um?"),
    "I I don't, I don't know. actually, I mean maybe. wait no. can we?",
  );
  assert.equal(cleanDraft("Hmm, like, uh-oh, uh-huh, um_like, umber, drum, uh’s."),
    "hmm, like, uh-oh, uh-huh, um_like, umber, drum, uh’s");
});

test("sentence casing preserves I, identifiers, acronyms and taught names", () => {
  const local = new Map([["at lass", "Atlas"]]);
  assert.equal(
    cleanDraft("It works. Can we ship? I’d like to. I'll try. HTTP works! U.S. servers? OpenAI too. Atlas knows. At lass agrees.", local),
    "it works. can we ship? I’d like to. I'll try. HTTP works! U.S. servers? OpenAI too. Atlas knows. Atlas agrees",
  );
  assert.equal(cleanDraft("Atlas works.\n\nNext...\n\nAre we done?"), "atlas works\n\nnext...\n\nare we done?");
});

test("only deliberate punctuation cues override recognition punctuation", () => {
  assert.equal(
    cleanDraft("Here insert colon one insert comma, two, insert semicolon three insert period. Why insert question mark."),
    "here: one, two; three. why?",
  );
  assert.equal(cleanDraft("Can we remove the semicolon? New line. Keep this insert period."),
    "can we remove the semicolon?\nkeep this.");
});

test("never restyles code or URLs, even when they contain cues, backticks, and vocabulary", () => {
  const inline = "``Um, `tern` and oh em pee.``";
  const url = "https://EXAMPLE.org/um/tern?q=omp";
  const block = "```ts\nconst x = '```';\nUm, new line. Start code.\n```";
  assert.equal(cleanDraft(`Try ${inline} Next to ${url}. Can we?\n${block}\nThen check www.example.org/um.`),
    `try ${inline} Next to ${url}. can we?\n${block}\nthen check www.example.org/um`);
  assert.equal(cleanDraft("Look. `Unclosed Um, tern."), "look. `Unclosed Um, tern.");
  assert.equal(cleanDraft("Try\n```js\nUm, oh em pee."), "try\n```js\nUm, oh em pee.");
});

test("pairs Markdown cues, treats code as literal, and leaves unpaired cues alone", () => {
  assert.equal(
    cleanDraft("Start emphasis Try oh em pee end emphasis. Use start code Um, tern new line end code."),
    "*try omp*. use `Um, tern new line`",
  );
  assert.equal(cleanDraft("Run start code curl https://example.org/um end code. Try start emphasis later."),
    "run `curl https://example.org/um`. try start emphasis later");
  assert.equal(cleanDraft("Use `start code x` then end code, or start code `x` end code."),
    "use `start code x` then end code, or `` `x` ``");
});

test("vocabulary uses longest literal phrases, one pass, and Unicode word boundaries", () => {
  const local = new Map([
    ["oh", "wow"], ["oh em pee extension", "Atlas"], ["atlas", "insert period"],
    ["c++", "$&"], ["foo.bar", "Thing"], ["tern", "Local"],
  ]);
  assert.equal(cleanDraft("Oh EM  pee Extension, OH EM PEE, Atlas, C++, FOO.BAR, fooxbar, Tern, stern, éTern.", local),
    "Atlas, omp, insert period, $&, Thing, fooxbar, Local, stern, éTern");
});

function session(t, text) {
  const dir = mkdtempSync(join(tmpdir(), "dictation-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "dictation.json");
  const ui = {
    text,
    answers: [],
    errors: [],
    getEditorText() { return this.text; },
    setEditorText(value) { this.text = value; },
    input() { return this.answers.shift(); },
    notify(message, type) { if (type === "error") this.errors.push(message); },
  };
  return { file, ui, ...dictationActions(file) };
}

function recording(t, prefix, suffix = "") {
  const actions = session(t, prefix + suffix);
  const { ui } = actions;
  let cursor = prefix.length;
  const editor = {
    text: () => ui.text,
    cursor: () => cursor,
    replaceRange(from, to, value) {
      ui.text = ui.text.slice(0, from) + value + ui.text.slice(to);
      cursor = from + value.length;
    },
    commitVolatileText(value) { this.replaceRange(cursor, cursor, value); },
  };
  const controller = {
    start(target, callbacks) {
      return { segment: text => target.commitVolatileText(text), finish: callbacks.clearStatus };
    },
  };
  const detach = actions.attach(controller, ui);
  const capture = controller.start(editor, {
    clearStatus() { ui.finished = true; },
    showWarning(message) { ui.errors.push(message); },
  });
  return { ...actions, ...capture, editor, detach };
}

test("automatic cleanup spans pauses, preserves both sides of the cursor and undoes only speech", t => {
  const s = recording(t, "Typed OMP: ", " (Keep THIS.)");
  s.segment("Um, Try oh");
  s.segment(" em pee. Can we ship?");
  assert.equal(s.ui.text, "Typed OMP: Um, Try oh em pee. Can we ship? (Keep THIS.)");
  s.finish();
  assert.equal(s.ui.text, "Typed OMP: try omp. can we ship? (Keep THIS.)");
  assert.equal(s.editor.cursor(), s.ui.text.indexOf(" (Keep"));
  assert.ok(s.ui.finished);
  s.restore(s);
  assert.equal(s.ui.text, "Typed OMP: Um, Try oh em pee. Can we ship? (Keep THIS.)");
});

test("canceled, superseded or edited captures leave raw speech intact", t => {
  for (const interrupt of ["cancel", "edit", "switch", "unload"]) {
    const s = recording(t, "");
    s.segment("Um, Try this.");
    if (interrupt === "edit") s.editor.commitVolatileText(" More.");
    if (interrupt === "switch") s.reset();
    if (interrupt === "unload") s.detach();
    if (interrupt !== "cancel") s.finish();
    assert.equal(s.ui.text, interrupt === "edit" ? "Um, Try this. More." : "Um, Try this.");
  }
});

test("automatic cleanup leaves typed commands, code and URLs alone", t => {
  for (const [prefix, suffix] of [["!echo ", ""], ["/note ", ""], ["try `", "`"], ["https://host/", ""]]) {
    const s = recording(t, prefix, suffix);
    s.segment("Hello.");
    s.finish();
    assert.equal(s.ui.text, prefix + "Hello." + suffix);
  }
});

test("an invalid dictionary does not interrupt the end of recording", t => {
  const s = recording(t, "");
  writeFileSync(s.file, "{");
  s.segment("Try this.");
  s.finish();
  assert.ok(s.ui.finished);
  assert.equal(s.ui.text, "Try this.");
  assert.match(s.ui.errors[0], /cleanup failed/);
});

test("teaching fixes just the new phrase; undo restores prose, not the shared dictionary", async t => {
  const original = "Um, WAY LAND, way land, oh em pee, `way land`, https://way.land.";
  const s = session(t, original);
  const other = dictationActions(s.file);
  s.ui.answers = ["Way Land", "Wayland"];
  await s.teach(s);
  assert.equal(s.ui.text, "Um, Wayland, Wayland, oh em pee, `way land`, https://way.land.");
  s.restore(s);
  assert.equal(s.ui.text, original);
  await other.clean(s);
  assert.equal(s.ui.text, "Wayland, Wayland, omp, `way land`, https://way.land");
  writeFileSync(s.file, JSON.stringify({ "way land": "Different" }));
  s.ui.text = "Way land.";
  await other.clean(s);
  assert.equal(s.ui.text, "Different");
});

test("first teaching creates the parent folder and saves only personal pairs", async t => {
  const s = session(t, "Try way land.");
  const file = join(dirname(s.file), "profile", "dictation.json");
  s.ui.answers = ["way land", "Wayland"];
  await dictationActions(file).teach(s);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { "way land": "Wayland" });
});

test("a recording picks up vocabulary updated before cleanup without restarting", t => {
  const s = recording(t, "");
  s.segment("Try high per land with oh em pee.");
  writeFileSync(s.file, JSON.stringify({ "high per land": "Hyprland" }));
  s.finish();
  assert.equal(s.ui.text, "try Hyprland with omp");
});

test("canceled and blank input or a declined default override leave no file or draft edit", async t => {
  const s = session(t, "Try tern.");
  for (const answers of [[], ["tern"], ["  "], ["tern", "  "]]) {
    s.ui.answers = answers;
    await s.teach(s);
  }
  s.ui.confirm = () => false;
  s.ui.answers = ["TERN", "TERN"];
  await s.teach(s);
  assert.equal(existsSync(s.file), false);
  assert.equal(s.ui.text, "Try tern.");
  assert.deepEqual(s.ui.errors, []);
});

test("a confirmed edit preserves other sessions' changes and never overwrites new typing", async t => {
  const s = session(t, "Try Ada.");
  writeFileSync(s.file, JSON.stringify({ Ada: "Aida" }));
  s.ui.answers = ["ADA", "ADa"];
  s.ui.confirm = () => {
    s.ui.text = "Different Ada.";
    writeFileSync(s.file, JSON.stringify({ Ada: "Aida", beta: "Beta" }));
    return true;
  };
  await s.teach(s);
  assert.equal(s.ui.text, "Different Ada.");
  assert.deepEqual(JSON.parse(readFileSync(s.file, "utf8")), { ada: "ADa", beta: "Beta" });
});

test("a conflicting write during confirmation is not silently authorized", async t => {
  const s = session(t, "Try tern.");
  s.ui.answers = ["tern", "TERN"];
  s.ui.confirm = () => {
    writeFileSync(s.file, JSON.stringify({ tern: "TernApp" }));
    return true;
  };
  await s.teach(s);
  assert.deepEqual(JSON.parse(readFileSync(s.file, "utf8")), { tern: "TernApp" });
  assert.equal(s.ui.text, "Try tern.");
  assert.match(s.ui.errors[0], /changed/);
});

test("broken dictionaries and failed writes leave the draft and original file alone", async t => {
  const s = session(t, "Um, try foo.");
  for (const bad of ["{", "[]", '{"foo":42}', '{"foo":"X","FOO":"Y"}']) {
    writeFileSync(s.file, bad);
    await s.clean(s);
    s.ui.answers = ["foo", "Bar"];
    await s.teach(s);
    assert.equal(readFileSync(s.file, "utf8"), bad);
  }
  writeFileSync(s.file, "{}");
  const lock = join(dirname(s.file), ".dictation.json.tmp");
  writeFileSync(lock, "other writer");
  s.ui.answers = ["foo", "Bar"];
  await s.teach(s);
  assert.equal(readFileSync(s.file, "utf8"), "{}");
  assert.equal(readFileSync(lock, "utf8"), "other writer");
  assert.equal(s.ui.text, "Um, try foo.");
  assert.equal(s.ui.errors.length, 9);
});

test("only the most recent unchanged draft can be restored, once", async t => {
  const s = session(t, "Um, Try foo.");
  await s.clean(s);
  s.ui.answers = ["foo", "Bar"];
  await s.teach(s);
  s.restore(s);
  s.restore(s);
  assert.equal(s.ui.text, "try foo");
  await s.clean(s);
  s.ui.text += "!";
  s.restore(s);
  assert.equal(s.ui.text, "try Bar!");
});

test("commands, command-producing substitutions, and rich paste labels are not replaced", async t => {
  const s = session(t, "");
  for (const draft of [" !echo um", "!!tern", "/help Tern", "$ print('um')", "$$ tern"]) {
    s.ui.text = draft;
    s.ui.answers = ["tern", "foo"];
    await s.clean(s);
    await s.teach(s);
    assert.equal(s.ui.text, draft);
  }
  assert.equal(existsSync(s.file), false);
  s.ui.text = "Um, !echo tern";
  await s.clean(s);
  assert.equal(s.ui.text, "Um, !echo tern");
  s.ui.theme = { symbols: { symbol: () => "paste" } };
  s.ui.text = "Check paste #1.";
  await s.clean(s);
  assert.equal(s.ui.text, "Check paste #1.");
});
