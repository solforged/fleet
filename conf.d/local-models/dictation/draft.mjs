import { closeSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const shared = new Map([
  ["omp", "omp"],
  ["o m p", "omp"],
  ["oh em pee", "omp"],
  ["tern", "Tern"],
  ["in turn", "in Tern"],
]);

function key(heard) {
  return heard.trim().toLowerCase().replace(/[ \t]+/g, " ");
}

export function readDictionary(file) {
  let json;
  try {
    json = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
  const data = JSON.parse(json);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Expected a JSON object of heard phrases and intended text");
  }
  const pairs = new Map();
  for (const [heard, intended] of Object.entries(data)) {
    const phrase = key(heard);
    if (!phrase || typeof intended !== "string" || !intended.trim() || pairs.has(phrase)) {
      throw new Error(`Invalid or duplicate dictionary entry: ${JSON.stringify(heard)}`);
    }
    pairs.set(phrase, intended);
  }
  return pairs;
}

export async function remember(file, heard, intended, confirm) {
  const phrase = key(heard);
  const previous = readDictionary(file).get(phrase) ?? shared.get(phrase);
  if (previous === intended) return true;
  if (previous && !(await confirm(previous))) return false;

  // Keep the atomic writer lock private and never hold it across a prompt.
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.${basename(file)}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    const pairs = readDictionary(file);
    const current = pairs.get(phrase) ?? shared.get(phrase);
    if (current !== previous && current !== intended) {
      throw new Error("This phrase changed in another session. Teach it again to confirm the new spelling.");
    }
    pairs.set(phrase, intended);
    writeFileSync(fd, `${JSON.stringify(Object.fromEntries(pairs), null, 2)}\n`);
    renameSync(temp, file);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  } finally {
    closeSync(fd);
  }
  return true;
}

export function isCommand(text) {
  return /^\s*(?:[!/]|\${1,2}\s)/u.test(text);
}

// Open code spans protect the rest of an unfinished draft. With multiline anchors,
// (?![\s\S]) means end of draft, not just end of line.
const literal = new RegExp([
  /^[ \t]*(?<fence>`{3,})[^`\n]*\n[\s\S]*?(?:^[ \t]*\k<fence>`*[ \t]*\r?$|(?![\s\S]))/.source,
  /(?<ticks>`+)(?!`)[\s\S]*?(?:(?<!`)\k<ticks>(?!`)|(?![\s\S]))/.source,
  /\b(?:[a-z][a-z\d+.-]*:\/\/|www\.)[^\s<>`"]+(?<![.,;:!?])/.source,
].join("|"), "gimu");

// A recording may start inside a URL or code span whose opener was typed.
export function insideLiteral(text, offset) {
  for (const match of text.matchAll(literal)) {
    if (match.index >= offset) break;
    if (match.index + match[0].length > offset) return true;
  }
  return false;
}

function prose(text, edit) {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(literal)) {
    if (match.index > from) out += edit(text.slice(from, match.index), from === 0, false);
    out += match[0];
    from = match.index + match[0].length;
  }
  return out + edit(text.slice(from), from === 0, true);
}

function inlineCode(body) {
  let ticks = "`";
  for (const run of body.matchAll(/`+/g)) {
    if (run[0].length >= ticks.length) ticks = `${run[0]}\``;
  }
  return body.startsWith("`") || body.endsWith("`") ? `${ticks} ${body} ${ticks}` : `${ticks}${body}${ticks}`;
}

function paired(text, kind, wrap) {
  const cues = new RegExp(`${literal.source}|\\b(?<side>start|end)[ \\t]+${kind}\\b`, literal.flags);
  let open;
  let from = 0;
  let out = "";
  for (const match of text.matchAll(cues)) {
    if (!match.groups.side) continue;
    if (match.groups.side.toLowerCase() === "start") {
      open = match;
    } else if (open) {
      const body = text.slice(open.index + open[0].length, match.index).trim().replace(/^[,.:]\s+|,$/g, "");
      if (body) {
        out += text.slice(from, open.index) + wrap(body);
        from = match.index + match[0].length;
      }
      open = undefined;
    }
  }
  return out + text.slice(from);
}

function replacer(pairs) {
  const phrases = [...pairs.keys()]
    .sort((a, b) => b.length - a.length)
    .map(phrase => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" ", "[ \\t]+"));
  const word = "[\\p{L}\\p{M}\\p{N}_]";
  const pattern = new RegExp(`(?<!${word})(?:${phrases.join("|")})(?!${word})`, "giu");
  // A single replace pass keeps every intended string literal, including other heard phrases and '$&'.
  return text => text.replace(pattern, heard => pairs.get(key(heard)) ?? heard);
}

export function correctPhrase(text, heard, intended) {
  return prose(text, replacer(new Map([[key(heard), intended]])));
}

const punctuation = { semicolon: ";", colon: ":", comma: ",", "question mark": "?", period: "." };
const filler = /(?:,|(?<![ \t]))[ \t]*(?:(?<![\p{L}\p{M}\p{N}_'’-])u+(?:m+|h+m*)(?![\p{L}\p{M}\p{N}_'’-])[,.;:!?…]*[ \t]*)+/giu;
const sentence = /(^|\n|[.?!]["'’”)]*[ \t]+)([ \t>*_"'“‘(]*)(\p{Lu}(?:\.\p{Lu})*[\p{L}\p{M}\p{N}_]*)/gu;

function style(text, first, last, names) {
  text = text.replace(filler, (match, at) => {
    const end = at + match.length;
    if ((first && !at) || text[at - 1] === "\n") return "";
    const tail = (last && end === text.length) || /[\r\n]/.test(text[end]);
    const question = /\?\s*$/.test(match) ? "?" : "";
    return tail ? question : `${question} `;
  });
  text = text.replace(/,?[ \t]*\bnew[ \t]+(line|paragraph)\b[.,:;!?]?[ \t]*/gi,
    (_, kind) => kind.toLowerCase() === "line" ? "\n" : "\n\n");
  text = text.replace(/(?<!\.)\.(?=[ \t]*\r?\n[ \t]*\r?\n)/g, "");
  if (last) text = text.replace(/(?<!\.)\.(?=\s*$)/, "");
  // Explicit punctuation wins over transcript punctuation, even at paragraph end.
  text = text.replace(/[.,:;!?]?[ \t]*\binsert[ \t]+(semicolon|colon|comma|question[ \t]+mark|period)\b[.,:;!?]?/gi,
    (_, word) => punctuation[key(word)]);
  return text.replace(sentence, (match, boundary, prefix, word) => {
    if ((!first && !boundary) || word === "I" || names.has(word) || /[\p{Lu}\p{N}_]/u.test(word.slice(1))) return match;
    return boundary + prefix + word.toLowerCase();
  });
}

export function cleanDraft(text, local = new Map()) {
  if (isCommand(text)) return text;
  if (/\bstart[ \t]+(?:code|emphasis)\b/i.test(text)) {
    text = paired(text, "code", inlineCode);
    text = paired(text, "emphasis", body => `*${body}*`);
  }
  const pairs = new Map([...shared, ...local]);
  const names = new Set();
  for (const intended of pairs.values()) {
    const name = /^\p{Lu}[\p{L}\p{M}]*/u.exec(intended);
    if (name) names.add(name[0]);
  }
  const replace = replacer(pairs);
  return prose(text, (chunk, first, last) => replace(style(chunk, first, last, names)));
}
