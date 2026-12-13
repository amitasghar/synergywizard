// Tops up datagen/enrich.json, the player-style questions behind public/data/poe2.q.vec. See enrich.ts.
// Usage:
//   node datagen/enrich-cli.ts todo <dir>             write <dir>/in-N.json batches (150 entries) of entries needing questions
//   node datagen/enrich-cli.ts merge <files...>       add LLM output files ({ id: [5 questions] }) to enrich.json
//   node datagen/enrich-cli.ts embed                  rebuild public/data/poe2.q.vec from enrich.json and poe2.json
// The prompt for writing questions is in datagen/enrich-prompt.md.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Dataset } from "../src/data/types.ts";
import { embedQuestions, loadEnrichment, needsEnrichment, saveEnrichment, textHash } from "./enrich.ts";

const DATA = join(import.meta.dirname, "..", "public", "data");
const dataset = JSON.parse(readFileSync(join(DATA, "poe2.json"), "utf8")) as Dataset;
const byId = new Map(dataset.entities.map((e) => [e.id, e]));
const [cmd, ...args] = process.argv.slice(2);
const cache = loadEnrichment();

if (cmd === "todo") {
  const dir = args[0] ?? "enrich-todo";
  mkdirSync(dir, { recursive: true });
  const todo = needsEnrichment(dataset.entities, cache).map((e) => {
    const { id, kind, name, text, stats, tags, weapons, itemClass, ascendancy, className } = e;
    return { id, kind, name, text, stats, tags, weapons, itemClass, ascendancy, className };
  });
  for (let i = 0, n = 0; i < todo.length; i += 150, n++) writeFileSync(join(dir, `in-${n}.json`), JSON.stringify(todo.slice(i, i + 150), null, 1));
  console.log(`${todo.length} entries need questions, in ${Math.ceil(todo.length / 150)} batches under ${dir}`);
} else if (cmd === "merge") {
  let added = 0;
  for (const file of args) {
    const out = JSON.parse(readFileSync(file, "utf8")) as Record<string, string[] | { q: string[] }>;
    for (const [id, v] of Object.entries(out)) {
      const e = byId.get(id);
      const q = (Array.isArray(v) ? v : v.q).map((s) => String(s).trim()).filter(Boolean);
      if (!e || q.length < 3) continue;
      cache[id] = { h: textHash(e), q };
      added++;
    }
  }
  saveEnrichment(cache);
  console.log(`merged ${added}; enrich.json now has ${Object.keys(cache).length}; ${needsEnrichment(dataset.entities, cache).length} still need questions`);
} else if (cmd === "embed") {
  writeFileSync(join(DATA, "poe2.q.vec"), await embedQuestions(dataset.entities, cache));
  console.log(`wrote poe2.q.vec for ${dataset.entities.filter((e) => cache[e.id]).length} of ${dataset.entities.length} entries`);
} else {
  console.log("usage: node datagen/enrich-cli.ts todo <dir> | merge <files...> | embed");
  process.exit(1);
}
