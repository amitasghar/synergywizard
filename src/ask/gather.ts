import type { Entity } from "../data/types.ts";
import { canSupport, parseIntent } from "../search/intent.ts";
import { nameList, namedIn, type Names } from "./names.ts";
import { parseQuery, rankText, search, type Filters, type SearchIndex } from "../search/search.ts";

const PER_QUESTION = 30;
const PER_SEARCH = 14;
const MOST = 105;

const namesOf = new WeakMap<SearchIndex, Names>();

/** Runs the question and the AI's planned searches through our own search: the entries the AI may answer from. */
export async function gather(index: SearchIndex, question: string, searches: string[], filters: Filters, embed: (text: string) => Promise<ArrayLike<number>>): Promise<string[]> {
  const run = async (query: string, limit: number): Promise<Entity[]> => {
    const text = rankText(index, query);
    // Without the meaning model the word search still finds plenty.
    const queryVector = text ? await embed(text).catch(() => null) : null;
    return search(index, { query, filters, queryVector, limit }).hits.map((h) => h.entity);
  };
  const intent = parseIntent(index.intent, parseQuery(question).text.toLowerCase());
  const skill = intent.scope && intent.scope.type !== "skills" ? intent.scope.source : null;
  const found = new Map<string, Entity>();
  // "Skills for my squire": Summon Squire itself says what a Squire can use.
  if (intent.scope) found.set(intent.scope.source.id, intent.scope.source);
  // Whatever the player names is always there to read, even when the search has no reason to list it.
  const names = namesOf.get(index) ?? nameList(index.dataset.entities);
  namesOf.set(index, names);
  const named = new Set(namedIn(question, names));
  if (named.size) for (const e of index.dataset.entities) if (named.has(e.id)) found.set(e.id, e);
  for (const e of await run(question, PER_QUESTION)) found.set(e.id, e);
  for (const s of searches) for (const e of await run(s, PER_SEARCH)) found.set(e.id, e);
  // The game's own rule, not the AI's guess, decides which supports fit the skill the player named.
  return [...found.values()].filter((e) => !(skill && e.kind === "support" && canSupport(e, skill) === false)).slice(0, MOST).map((e) => e.id);
}
