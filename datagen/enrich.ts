// Player-style questions for each entry ("doc2query"), written once by an LLM in a Claude Code session and kept in
// datagen/enrich.json. They are embedded into public/data/poe2.q.vec: one vector per entry, all zeros when an entry
// has no questions yet. Search scores an entry by whichever of its two vectors matches the query better.
// The cron never needs an LLM: new or changed entries search on their own text until the next top-up.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Entity } from "../src/data/types.ts";
import { DIMS, embedAll } from "./embed.ts";
import { searchText } from "./build.ts";

export const ENRICH_PATH = join(import.meta.dirname, "enrich.json");

export interface Enrichment {
  /** Hash of the entry's search text when the questions were written: a different hash means "top this up". */
  h: string;
  /** What a player would type to find this entry. */
  q: string[];
}

export type EnrichCache = Record<string, Enrichment>;

export function textHash(e: Entity): string {
  return createHash("sha1").update(searchText(e)).digest("hex").slice(0, 12);
}

export function loadEnrichment(path = ENRICH_PATH): EnrichCache {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as EnrichCache) : {};
}

/** The text embedded for an entry's questions. */
export function questionText(q: string[]): string {
  return q.join(". ");
}

/** Entries with no questions, or whose text has changed since (questions written for an older version). */
export function needsEnrichment(entities: Entity[], cache: EnrichCache): Entity[] {
  return entities.filter((e) => e.kind !== "passive" && cache[e.id]?.h !== textHash(e));
}

/** One int8 vector per entity, zeros where there are no questions. Questions written for older text still count. */
export async function embedQuestions(entities: Entity[], cache: EnrichCache): Promise<Int8Array> {
  const out = new Int8Array(entities.length * DIMS);
  const rows = entities.map((e, i) => ({ i, q: cache[e.id]?.q })).filter((r): r is { i: number; q: string[] } => !!r.q?.length);
  const vecs = await embedAll(rows.map((r) => questionText(r.q)));
  rows.forEach((r, n) => out.set(vecs.subarray(n * DIMS, (n + 1) * DIMS), r.i * DIMS));
  return out;
}

export function saveEnrichment(cache: EnrichCache, path = ENRICH_PATH): void {
  const sorted = Object.fromEntries(Object.entries(cache).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(path, JSON.stringify(sorted, null, 0).replace(/\},"/g, '},\n"') + "\n");
}
