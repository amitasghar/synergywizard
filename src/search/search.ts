// Hybrid search over the static dataset, all in the browser:
//   keyword hits + plain-English intent ("protect" → Defensive) + embedding similarity.
import type { Dataset, Entity, EntityKind } from "../data/types.ts";
import { effectsForQuery } from "../data/effects.ts";

export interface Filters {
  kinds: EntityKind[];
  effects: string[];
  damage: string[];
  weapons: string[];
  /** "new" / "changed" since the dataset's baseline patch. */
  changes: string[];
  /** Words or phrases; entries that mention any of them are hidden. Raw input, may hold blanks. */
  hide: string[];
}

export const emptyFilters = (): Filters => ({ kinds: [], effects: [], damage: [], weapons: [], changes: [], hide: [] });

/** Splits `-word` and `-"a phrase"` out of the search box, like a web search. */
export function parseQuery(query: string): { text: string; exclude: string[] } {
  const exclude: string[] = [];
  const text = query
    .replace(/(^|\s)-(?:"([^"]*)"?|(\S+))/g, (_, lead: string, phrase?: string, word?: string) => {
      exclude.push(phrase ?? word ?? "");
      return lead;
    })
    .replace(/\s+/g, " ")
    .trim();
  return { text, exclude };
}

const hideCache = new Map<string, RegExp>();

/** Matches at word starts, so "minion" also hides "minions". */
function hideRegex(terms: string[]): RegExp | null {
  const clean = terms.map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!clean.length) return null;
  const key = clean.join("\n");
  let re = hideCache.get(key);
  if (!re) {
    re = new RegExp(`\\b(?:${clean.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "i");
    hideCache.set(key, re);
  }
  return re;
}

export interface SearchIndex {
  dataset: Dataset;
  vectors: Int8Array | null;
  haystacks: string[];
  names: string[];
  /** Per entity: the name, each sentence of the description and each stat line, lower-cased. */
  segments: string[][];
}

export interface Hit {
  entity: Entity;
  score: number;
}

const STOPWORDS = new Set(
  "a an and any are as at be by can for from give gives how i if in is it me my of on or so that the there this to what when which will with you your get have has do does few some lot lots skill skills gem gems support supports passive passives node nodes effect effects thing things anything something".split(
    " ",
  ),
);

const KIND_WORDS: [RegExp, EntityKind[]][] = [
  [/\b(skills?|gems?|spells?|attacks?)\b/, ["skill", "spirit"]],
  [/\bsupports?\b/, ["support"]],
  [/\b(passives?|nodes?|notables?|tree)\b/, ["notable", "keystone", "passive"]],
  [/\bkeystones?\b/, ["keystone"]],
  [/\bascendanc\w*\b/, ["ascendancy"]],
  [/\b(uniques?|items?|gear|equipment)\b/, ["unique"]],
];

// Item slots a player might name → unique item classes (stored lower-cased in tags).
const CLASS_WORDS: [RegExp, string[]][] = [
  [/\b(boots?|shoes)\b/, ["boots"]],
  [/\b(gloves?|gauntlets?)\b/, ["gloves"]],
  [/\b(helmets?|helms?|hats?)\b/, ["helmet"]],
  [/\b(body armou?rs?|chests?|chest pieces?)\b/, ["body armour"]],
  [/\brings?\b/, ["ring"]],
  [/\b(amulets?|necklaces?)\b/, ["amulet"]],
  [/\bbelts?\b/, ["belt"]],
  [/\bquivers?\b/, ["quiver"]],
  [/\bjewels?\b/, ["jewel"]],
  [/\bfoc(us|i)\b/, ["focus"]],
  [/\bcharms?\b/, ["charm"]],
  [/\bflasks?\b/, ["life flask", "mana flask"]],
  [/(?<!energy )\b(shields?|bucklers?)\b/, ["shield", "buckler"]],
];

// Player slang → GGG gem tags.
const TAG_WORDS: [RegExp, string[]][] = [
  [/\b(clear\w*|packs?|mapping|aoe|area|screen)\b/, ["aoe", "nova", "chaining"]],
  [/\b(minion army|army|summon\w*)\b/, ["minion"]],
];

const MIN_RESULTS = 25;
const CUTOFF = 0.3;
// Added when one sentence holds every word of a short query. It has to beat a name that matches one word
// and sits close in meaning ("Ignite Magnitude" for "consume ignite" is about 0.5 ahead on similarity alone).
const TOGETHER = 0.7;
const TOGETHER_MAX_WORDS = 3;

export function buildIndex(dataset: Dataset, vectors: Int8Array | null): SearchIndex {
  const haystacks = dataset.entities.map((e) =>
    [e.name, e.text, ...e.stats, ...e.tags, ...e.weapons, e.ascendancy ?? ""].join(" \n ").toLowerCase(),
  );
  const segments = dataset.entities.map((e) =>
    [e.name, ...e.text.split(/(?<=[.!?])\s+|\n/), ...e.stats].map((s) => s.toLowerCase()).filter(Boolean),
  );
  return { dataset, vectors, haystacks, names: dataset.entities.map((e) => e.name.toLowerCase()), segments };
}

export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9%+']+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

// Word forms the suffix rule can't reach.
const WORD_FORMS: Record<string, string> = { freeze: "fr(?:eez|oze)", frozen: "fr(?:eez|oze)", explode: "explo[ds]", explosion: "explo[ds]" };

/** "consumes" / "consuming" / "consumed" → "consum", so any form of a word finds the others. Never shorter than 4 letters. */
export function stem(token: string): string {
  for (const suffix of ["ing", "ies", "es", "ed", "s", "e"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) return token.slice(0, -suffix.length);
  }
  return token;
}

interface Term {
  stem: string;
  /** Matches at a word start anywhere in a text. */
  re: RegExp;
  /** Matches one whole word from its start. */
  start: RegExp;
}

function buildTerms(tokens: string[]): Term[] {
  const terms = new Map<string, Term>();
  for (const token of tokens) {
    const clean = token.replace(/[^a-z0-9]/g, "");
    const s = stem(clean);
    if (!s || terms.has(s)) continue;
    const src = WORD_FORMS[clean] ?? WORD_FORMS[clean.replace(/s$/, "")] ?? s;
    terms.set(s, { stem: s, re: new RegExp(`\\b${src}`), start: new RegExp(`^${src}`) });
  }
  return [...terms.values()];
}

/** 1 when the query's words sit next to each other in `seg`, falling to 0.7 as other words come between them. */
function tightness(seg: string, terms: Term[]): number {
  const last = terms.map(() => -1);
  let gap = Infinity;
  seg.split(/[^a-z0-9%+']+/).forEach((word, pos) => {
    terms.forEach((t, k) => {
      if (t.start.test(word)) last[k] = pos;
    });
    if (last.every((p) => p >= 0)) gap = Math.min(gap, pos - Math.min(...last) + 1 - terms.length);
  });
  return gap <= 4 ? 1 : Math.max(0.7, 1 - (gap - 4) * 0.05);
}

/**
 * 0..1: does one sentence or stat line hold every word of a short query? "consume ignite" wants
 * "Consumes Freeze, Shock and Ignite", not an entry that says "consume" in one place and "ignite" in
 * another, and not one that merely has "Ignite" in its name.
 */
function togetherScore(index: SearchIndex, i: number, terms: Term[]): number {
  if (terms.length < 2 || terms.length > TOGETHER_MAX_WORDS) return 0;
  const hay = index.haystacks[i];
  if (!terms.every((t) => t.re.test(hay))) return 0;
  let best = 0;
  for (const seg of index.segments[i]) {
    if (terms.every((t) => t.re.test(seg))) best = Math.max(best, tightness(seg, terms));
  }
  return best;
}

/** OR within a group, AND across groups; `hide` removes matches. */
export function matchesFilters(e: Entity, f: Filters): boolean {
  if (f.kinds.length && !f.kinds.includes(e.kind)) return false;
  if (f.effects.length && !f.effects.some((x) => e.effects.includes(x))) return false;
  if (f.damage.length && !f.damage.some((x) => e.damage.includes(x))) return false;
  if (f.weapons.length && !f.weapons.some((x) => e.weapons.includes(x))) return false;
  if (f.changes.length && !(e.change && f.changes.includes(e.change))) return false;
  const hide = hideRegex(f.hide);
  if (hide?.test([e.name, e.text, ...e.stats, ...e.tags, ...e.weapons].join("\n"))) return false;
  return true;
}

function keywordScore(index: SearchIndex, i: number, terms: Term[], phrase: string): number {
  if (!terms.length) return 0;
  const name = index.names[i];
  const hay = index.haystacks[i];
  let s = 0;
  for (const t of terms) {
    if (name.includes(t.stem)) s += 3;
    else if (t.re.test(hay)) s += 1;
  }
  if (phrase.length > 2 && name.includes(phrase)) s += 6;
  if (name === phrase) s += 10;
  return s / (terms.length * 3);
}

export function cosine(vectors: Int8Array, i: number, dims: number, q: ArrayLike<number>): number {
  let dot = 0;
  const off = i * dims;
  for (let d = 0; d < dims; d++) dot += vectors[off + d] * q[d];
  return dot / 127;
}

export interface SearchOptions {
  query: string;
  filters: Filters;
  /** Normalised embedding of `parseQuery(query).text`; omit for keyword-only search. */
  queryVector?: ArrayLike<number> | null;
  limit?: number;
}

export function search(index: SearchIndex, { query: raw, filters: f, queryVector, limit = 60 }: SearchOptions): { hits: Hit[]; total: number } {
  const { entities, dims } = index.dataset;
  const { text: query, exclude } = parseQuery(raw);
  const filters = exclude.length ? { ...f, hide: [...f.hide, ...exclude] } : f;
  const phrase = query.trim().toLowerCase();
  const terms = buildTerms(tokenize(query));
  const wantEffects = effectsForQuery(query);
  const wantKinds = KIND_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, k]) => k);
  const wantTags = TAG_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, t]) => t);
  const wantClasses = CLASS_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, c]) => c);
  const semantic = !!(queryVector && index.vectors && phrase);

  const hits: Hit[] = [];
  // Best score before the together boost: the cutoff hangs off this, so a couple of boosted entries can't cut the list short.
  let bestPlain = -Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!matchesFilters(e, filters)) continue;
    if (!phrase) {
      hits.push({ entity: e, score: 0 });
      continue;
    }
    const kw = keywordScore(index, i, terms, phrase);
    const matched = wantEffects.filter((x) => e.effects.includes(x)).length;
    const effectBoost = matched * 0.12 + (wantEffects.length > 1 && matched === wantEffects.length ? 0.1 : 0);
    const kindBoost = wantKinds.length && wantKinds.includes(e.kind) ? 0.08 : 0;
    const tagBoost = wantTags.some((t) => e.tags.includes(t)) ? 0.06 : 0;
    // Naming a slot ("boots") means items, and the right slot leads.
    const classBoost = e.kind === "unique" && wantClasses.length ? (wantClasses.some((c) => e.tags.includes(c)) ? 0.2 : 0.05) : 0;
    // Small passives repeat the same stat many times; let gems and notables lead.
    const kindPenalty = e.kind === "passive" ? 0.04 : 0;
    const togetherBoost = TOGETHER * togetherScore(index, i, terms);
    let score: number;
    if (semantic) {
      // Keyword hits are capped so one exact name match can't push every meaning-match below the cutoff;
      // an exact name still wins outright.
      const kwPart = 0.3 * Math.min(kw, 1) + (index.names[i] === phrase ? 1 : 0);
      score = cosine(index.vectors!, i, dims, queryVector!) + kwPart + effectBoost + kindBoost + tagBoost + classBoost + togetherBoost - kindPenalty;
    } else {
      if (kw === 0 && matched === 0) continue;
      score = kw + effectBoost + kindBoost + tagBoost + classBoost + togetherBoost - kindPenalty;
    }
    hits.push({ entity: e, score });
    bestPlain = Math.max(bestPlain, score - togetherBoost);
  }
  if (!phrase) return { hits: hits.slice(0, limit), total: hits.length };
  hits.sort((a, b) => b.score - a.score);
  // Similarity is never zero, so without a cutoff every entity would "match". Keep anything close to
  // the best score, and always offer a reasonable list.
  const relevant = semantic && hits.length ? hits.filter((h, n) => n < MIN_RESULTS || h.score >= bestPlain - CUTOFF) : hits;
  return { hits: relevant.slice(0, limit), total: relevant.length };
}
