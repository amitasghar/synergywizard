// Writes server/lines.gen.json: the text of each entry as the AI reads it. Run before every build that includes the AI.
import { readFileSync, writeFileSync } from "node:fs";
import { nameList } from "../src/ask/names.ts";
import type { Dataset, Entity } from "../src/data/types.ts";

const LONGEST = 900;
export function line(e: Entity): string {
  const what = [e.kind === "passive" ? "small passive" : e.kind, e.ascendancy && `${e.className} ${e.ascendancy}`, e.itemClass, e.weapons.length && `needs ${e.weapons.join("/")}`].filter(Boolean).join(", ");
  const text = [`${e.name} (${what})`, e.kind === "unique" ? "" : e.tags.join(","), e.text, e.stats.join("; ")].filter(Boolean).join(" | ").replace(/\s+/g, " ");
  return text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text;
}

export function askData(ds: Dataset) {
  const by = new Map<string, Set<string>>();
  for (const e of ds.entities) if (e.className && e.ascendancy) by.set(e.className, (by.get(e.className) ?? new Set()).add(e.ascendancy));
  const classes = [...by].sort().map(([c, a]) => `${c} (${[...a].sort().join(", ")})`).join("; ");
  return { version: ds.version, classes, names: nameList(ds.entities), lines: Object.fromEntries(ds.entities.map((e) => [e.id, line(e)])) };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/ask-lines.ts")) {
  const out = askData(JSON.parse(readFileSync("public/data/poe2.json", "utf8")));
  writeFileSync("server/lines.gen.json", JSON.stringify(out));
  console.log(`server/lines.gen.json: ${Object.keys(out.lines).length} entries, patch ${out.version}`);
}
