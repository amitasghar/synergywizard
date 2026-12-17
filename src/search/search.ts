// Search over the static dataset, all in the browser, in two steps:
//   1. intent.ts reads the query into slots (the kind asked for, the skill the results are for, the class) and each
//      slot is a filter: what it rules out is not listed.
//   2. what is left is ranked here by the rest of the query: keyword hits + what the entry does ("gain:frenzy charge",
//      mechanics.ts) + plain-English intent ("protect" → Defensive) + embedding similarity.
import type { Dataset, Entity, EntityKind } from "../data/types.ts";
import { effectsForQuery } from "../data/effects.ts";
import { isParticle, mechanicsOf, queryVerbOf, verbClause, verbWord, type Verb } from "./mechanics.ts";
import { skillUsers } from "./users.ts";
import { buildIntentIndex, parseIntent, withKinds, type Intent, type IntentIndex } from "./intent.ts";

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
    .replace(NEGATION, (_, lead: string, word?: string, plural?: string) => {
      exclude.push(stem((word ?? plural ?? "").toLowerCase()));
      return lead;
    })
    .replace(/(^|\s)-(?:"([^"]*)"?|(\S+))/g, (_, lead: string, phrase?: string, word?: string) => {
      exclude.push(phrase ?? word ?? "");
      return lead;
    })
    .replace(/\s+/g, " ")
    .trim();
  return { text, exclude };
}

// "consume ignite without minions", "curses but not marks". "no" is left alone: "no cooldown" asks for something.
const NEGATION = /(\S\s+)(?:(?:without|except|excluding|but not|not)\s+(?:any\s+|the\s+)?([a-z][a-z']+)|no\s+([a-z]+[^s\W]s))(?=\s|$)/gi;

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
  /** One vector per entry for its player-style questions (poe2.q.vec), all zeros where it has none. */
  qvectors: Int8Array | null;
  /** Per entry: whether its question vector is real. */
  hasQ: Uint8Array | null;
  haystacks: string[];
  names: string[];
  /** Per entity: the name, each sentence of the description and each stat line, lower-cased. */
  segments: string[][];
  /** Every word of 4+ letters in the data, with how many entries use it: the dictionary typos are corrected against. */
  vocab: Map<string, number>;
  /** Per entity: what it does, as "verb:object" ("consume:ignite"), read from its text. See mechanics.ts. */
  mechanics: string[][];
  /** What reading a query into slots needs: skill gem names, class names, skill users. See intent.ts. */
  intent: IntentIndex;
  /** Every word of 3+ letters in the data: tells "stunning" is "stun" and "dazing" is "daze". */
  words: Set<string>;
  /** Class and ascendancy names in the data ("duelist", "witchhunter", "blood mage"), lower-cased. In a query they say who
   *  is asking: "frenzy charge generation witchhunter" is not a search for entries that hold the word. */
  classes: Set<string>;
}

export interface Hit {
  entity: Entity;
  score: number;
}

const STOPWORDS = new Set(
  "a an and any are as at be by can for from give gives how i if in is it me my of on or so that the there this to what when which will with you your get have has do does few some lot lots skill skills gem gems support supports passive passives node nodes thing things anything something stuff what whats which who where why there here their them they these those its also just really very most much many am im into than then would should could need want like best good way ways work works working build builds did was were been being about".split(
    " ",
  ),
);

const KIND_WORDS: [RegExp, EntityKind[]][] = [
  [/\b(skills?|(?<!support )gems?|spells?|attacks?)\b/, ["skill", "spirit"]],
  [/\bsupports?\b/, ["support"]],
  [/\b(passives?|nodes?|notables?|tree)\b/, ["notable", "keystone", "passive"]],
  [/\bkeystones?\b/, ["keystone"]],
  [/\bascendanc\w*\b/, ["ascendancy"]],
  [/\b(uniques?|items?|gear|equipment)\b/, ["unique"]],
];

// "attack speed" and "spell damage" trip KIND_WORDS without asking for a kind; these words do ask.
const NAMES_KIND = /\b(skills?|gems?|supports?|passives?|nodes?|notables?|keystones?|uniques?|items?|ascendanc\w*)\b/;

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
// Four or five words still count, but only side by side.
const TOGETHER_MAX_WORDS_TIGHT = 5;
// The player typed "skills": skill gems lead, and so do entries carrying the named gem tag or weapon. ("supports",
// "passives", "uniques" and the other sure kind words are filters, see intent.ts; "skills" is used too loosely for that.)
// The entry does what the query's verb asks ("inflict shock" → "Shocks enemies"): worth as much as TOGETHER, plus a
// step so it leads entries that only mention the same words ("Shock Duration", "Frenzy Charge Duration").
const MECHANIC = 0.7;
const MECHANIC_OVER_MENTION = 0.3;
// The entry does it, but the query also named a condition ("gain frenzy charges on kill") this entry does not mention.
const MECHANIC_ANYHOW = 0.35;
const KIND_NAMED_BOOST = 0.35;
// "more" is the game's word for a multiplier ("deal 25% more Attack Damage"): a line that says "more" of what was asked
// leads lines that say "increased".
const MORE_LINE = 0.2;
const FIELD_BOOST = 0.3;

export function buildIndex(dataset: Dataset, vectors: Int8Array | null, qvectors: Int8Array | null = null): SearchIndex {
  const { dims } = dataset;
  const hasQ = qvectors ? new Uint8Array(dataset.entities.length) : null;
  if (qvectors && hasQ)
    for (let i = 0; i < hasQ.length; i++)
      for (let d = i * dims, end = d + dims; d < end; d++)
        if (qvectors[d] !== 0) {
          hasQ[i] = 1;
          break;
        }
  const haystacks = dataset.entities.map((e) =>
    [e.name, e.text, ...e.stats, ...e.tags, ...e.weapons, e.ascendancy ?? ""].join(" \n ").toLowerCase(),
  );
  const segments = dataset.entities.map((e) =>
    [e.name, ...e.text.split(/(?<=[.!?])\s+|\n/), ...e.stats].map((s) => s.toLowerCase()).filter(Boolean),
  );
  const vocab = new Map<string, number>();
  for (const hay of haystacks) for (const w of new Set(hay.split(/[^a-z]+/))) if (w.length >= 4) vocab.set(w, (vocab.get(w) ?? 0) + 1);
  const words = new Set<string>();
  for (const hay of haystacks) for (const w of hay.split(/[^a-z]+/)) if (w.length >= 3) words.add(w);
  const mechanics = dataset.entities.map((e) => mechanicsOf(e.text, e.stats));
  const classes = new Set(dataset.entities.flatMap((e) => [e.className, e.ascendancy].flatMap((n) => (n ? [n.toLowerCase()] : []))));
  return { dataset, vectors, qvectors, hasQ, haystacks, names: dataset.entities.map((e) => e.name.toLowerCase()), segments, vocab, words, mechanics, intent: buildIntentIndex(dataset.entities, haystacks, skillUsers(dataset.entities)), classes };
}

// "effects that consume ignite": the noun in front of "that" names nothing. "curse effect" keeps its word.
const FILLER_NOUN = /\b(?:effects?|ways?|sources?|options?)\s+(?=(?:that|which|to|of|for)\b)/g;

export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .replace(FILLER_NOUN, "")
    .replace(PLAYER_RE, (w) => PLAYER_WORDS[w])
    .split(/[^a-z0-9%+'|]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

// Word forms the suffix rule can't reach.
const WORD_FORMS: Record<string, string> = {
  freeze: "fr(?:eez|oze)", frozen: "fr(?:eez|oze)", explode: "explo[ds]", explosion: "explo[ds]",
  // The game writes both forms: "Throw a Trap" / "thrown Spears", "Break Armour" / "Fully Broken Armour", "Strike" / "struck".
  thrown: "throw", broken: "br(?:eak|oke)", break: "br(?:eak|oke)", struck: "str(?:ik|uck)", strike: "str(?:ik|uck)", slain: "sla(?:y|in)", slay: "sla(?:y|in)",
};

/** "consumes" / "consuming" / "consumed" → "consum", so any form of a word finds the others. Never shorter than 4 letters. */
export function stem(token: string): string {
  for (const suffix of ["ing", "ied", "ies", "es", "ed", "s", "e", "y"]) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 4) return token.slice(0, -suffix.length);
  }
  return token;
}

// What players type → the game's wording. A value with spaces becomes several words; "a|b" is one word with alternatives.
// Applied to the query before it is split into words; two-word keys are tried first.
export const PLAYER_WORDS: Record<string, string> = {
  // abbreviations
  es: "energy shield", hp: "life", health: "life", mp: "mana", ms: "movement speed", "move speed": "movement speed", "movespeed": "movement speed",
  cdr: "cooldown recovery", cd: "cooldown", dot: "damage over time", dots: "damage over time", aoe: "area", res: "resistance", resist: "resistance", resists: "resistance",
  pen: "penetrate", crit: "critical", crits: "critical", proj: "projectile", projs: "projectile", phys: "physical", regen: "regeneration", mf: "rarity", "magic find": "rarity",
  atk: "attack", aps: "attack speed", acc: "accuracy", eva: "evasion", str: "strength", dex: "dexterity", int: "intelligence", ele: "elemental", cc: "stun|freeze|slow|immobilis|pin|daze",
  ci: "chaos inoculation", mom: "mind over matter", eb: "eldritch battery", ww: "whirlwind", nades: "grenade", nade: "grenade", multi: "damage bonus",
  // spelling
  armor: "armour", channeling: "channelling", channeled: "channelled", immobilize: "immobilise", immobilized: "immobilised", scepter: "sceptre", "war cry": "warcry", defense: "defence", defenses: "defences",
  // player verbs
  "use up": "consume", "uses up": "consume", "using up": "consume", spend: "spend|consume|expend", spends: "spend|consume|expend", spending: "spend|consume|expend", eat: "consume", eats: "consume", pop: "consume|explode|detonate",
  "blow up": "explode|detonate", "blows up": "explode|detonate", detonate: "detonate|explode|consume", detonates: "detonate|explode|consume",
  generate: "generate|gain|grant", generates: "generate|gain|grant", "gives me": "gain|grant|generate", "give me": "gain|grant|generate",
  apply: "apply|inflict", applies: "apply|inflict", inflict: "inflict|apply", inflicts: "inflict|apply", proc: "trigger|proc", procs: "trigger|proc",
  spawn: "create|summon|raise", spawns: "create|summon|raise", summon: "summon|raise|create", summons: "minion", pets: "minion|companion", pet: "companion|minion",
  immune: "immune|cannot|unaffected", immunity: "immune|cannot|unaffected", "can't": "cannot", cant: "cannot", avoid: "avoid|cannot|immune|unaffected",
  "scales with": "per", "scaling with": "per", "for each": "per", "get rid of": "remove|lose", gain: "gain|grant|generate|recover", gains: "gain|grant|generate|recover", gaining: "gain|grant|generate|recover", vs: "against", versus: "against", conversion: "convert", "turn into": "convert", cleanse: "remove",
  // player nouns
  hex: "curse", hexes: "curse", burn: "ignite|burn", burning: "ignite|burn", shout: "warcry", shouts: "warcry", "dead body": "corpse", "dead bodies": "corpse", bodies: "corpse",
  "standing still": "stationary", "life steal": "leech", lifesteal: "leech", heal: "heal|recover|regenerate|leech", heals: "heal|recover|regenerate|leech", healing: "heal|recover|regenerate|leech",
  longer: "longer|duration", stronger: "stronger|magnitude|effect", trap: "trap|hazard", traps: "trap|hazard", transform: "shapeshift",
  // The game says "enemies" in some entries and "targets" in others (1.0 moved many skill texts to "targets"), and calls bosses "Unique".
  enemy: "enemy|target", enemies: "enemy|target", target: "target|enemy", targets: "target|enemy", monster: "monster|enemy|target", monsters: "monster|enemy|target",
  mob: "monster|enemy|target", mobs: "monster|enemy|target", foe: "enemy|target", foes: "enemy|target", boss: "boss|unique", bosses: "boss|unique",
  // 1.0 wording: Stealth, Ambushing, Shades, Weapon Sets, Killstreak, Sand Disks
  invisible: "stealth|invisible", invisibility: "stealth|invisibility", "sneak attack": "ambush", backstab: "ambush|backstab", backstabs: "ambush|backstab",
  // Says what the damage is for, not a word an entry has to hold; the meaning model still reads it.
  "single target": "",
  clone: "shade|clone", clones: "shade|clone", "weapon swap": "weapon set", "kill streak": "killstreak", disc: "disk", discs: "disk",
};
const PLAYER_KEYS = Object.keys(PLAYER_WORDS).sort((a, b) => b.length - a.length);
const PLAYER_RE = new RegExp(`\\b(?:${PLAYER_KEYS.join("|")})\\b`, "g");

/** Words that ask for "more of it" without naming a mechanic; a sentence need not contain them to count as a match. */
const OPTIONAL = new Set("more increased increase increases additional bonus better higher bigger".split(" "));

/** Kind words that are not stop words ("inflict shock uniques"): they pick a kind, the verb does not act on them. */
const KIND_STEM = /^(?:uniqu|item|gear|equipment|keyston|notabl|ascendanc)/;
const GENERIC_OBJECT = /^(?:enem|target|monster)$/;

interface Term {
  stem: string;
  /** Matches at a word start anywhere in a text. */
  re: RegExp;
  /** Matches one whole word from its start. */
  start: RegExp;
  optional: boolean;
  /** One of the "more of it" words: the query asks for a stat, not for something that does what its verb says. */
  amount: boolean;
  /** The word as typed (after player wording is mapped to the game's). */
  word: string;
  /** The word is a verb ("generates", "uses"), not something a verb acts on. */
  verb: boolean;
  /** A verb the game does not write ("giving", "regain", "stack"): no entry has to contain it. */
  verbOnly: boolean;
}

const COMMON_FORM = 5;

/**
 * Forms the suffix rule gets wrong, settled by the game's own words: "stunning" / "pinned" double a letter the game's
 * "Stun" / "Pin" lacks, and "dazing" / "raged" drop or keep an "e" that leaves too short a stem to cut.
 */
function vocabForm(index: SearchIndex, word: string): string | null {
  // A form the game itself uses a lot is its own word: "Stunned" and "while moving" are states, not "Stun" or "move".
  // "Stunning enemies" is the verb again, so a doubled "-ing" always goes back to its base.
  const common = (index.vocab.get(word) ?? 0) >= COMMON_FORM;
  const m = /^([a-z]{3,}?)(?:ing|ed|ers?)$/.exec(word);
  if (m) {
    const base = m[1];
    const single = base.slice(0, -1);
    if (/([b-df-hj-np-tv-z])\1$/.test(base) && index.words.has(single) && !single.startsWith(stem(word)) && (!common || word.endsWith("ing"))) return single;
    if (!common && index.words.has(base + "e") && !(base + "e").startsWith(stem(word))) return `${base}(?:e|ing)`;
  }
  // "furies" / "copied": too short for the suffix rule to take "ies" off.
  const y = /^([a-z]{3,})ie[sd]$/.exec(word);
  if (y && !common && index.words.has(y[1] + "y") && !(y[1] + "y").startsWith(stem(word))) return `${y[1]}(?:y|ie)`;
  // The other way round: "daze" has to find "Dazing", "rage" has to find "Raging".
  if (!common && /^[a-z]{3,4}e$/.test(word) && stem(word) === word && index.words.has(word.slice(0, -1) + "ing")) return `${word.slice(0, -1)}(?:e|ing)`;
  return null;
}

/** The regex source that finds every form of a query word in the data. */
export const termSource = (index: SearchIndex, word: string) => WORD_FORMS[word] ?? WORD_FORMS[word.replace(/s$/, "")] ?? vocabForm(index, word) ?? stem(word);

/** Words of a class or ascendancy name the query holds: "duelist", "witchhunter", and both words of "blood mage". */
function contextWords(index: SearchIndex, phrase: string): Set<string> {
  const out = new Set<string>();
  for (const name of index.classes) if (new RegExp(`\\b${name}s?\\b`).test(phrase)) for (const w of name.split(" ")) out.add(w);
  return out;
}

/** A word no entry contains is probably a typo: take the most used data word one slip away from it. */
function correct(index: SearchIndex, word: string): string {
  if (word.length < 4 || /\d/.test(word)) return word;
  let best = word;
  let bestCount = 0;
  for (const [cand, count] of index.vocab) {
    if (count <= bestCount || cand[0] !== word[0] || Math.abs(cand.length - word.length) > 1) continue;
    if (oneSlipApart(word, cand)) {
      best = cand;
      bestCount = count;
    }
  }
  return best;
}

/** One letter added, dropped, changed, or two neighbours swapped. */
function oneSlipApart(a: string, b: string): boolean {
  if (a.length > b.length) [a, b] = [b, a];
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.slice(i) === b.slice(i + 1);
}

function buildTerms(index: SearchIndex, tokens: string[], who: Set<string>): Term[] {
  const sourceOf = (word: string) => termSource(index, word);
  const terms = new Map<string, Term>();
  const context: Term[] = [];
  for (const token of tokens) {
    let alts = token.split("|").map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean);
    if (!alts.length) continue;
    // Read before typo correction: "farm" is a verb players use, not a slip for "form".
    const asVerb = alts.map(verbWord).find(Boolean);
    let src = alts.map(sourceOf).join("|");
    if (alts.length === 1 && !asVerb && !index.haystacks.some((h) => new RegExp(`\\b${src}`).test(h))) {
      alts = [correct(index, alts[0])];
      src = sourceOf(alts[0]);
    }
    const s = stem(alts[0]);
    if (terms.has(s)) continue;
    const group = alts.length > 1 ? `(?:${src})` : src;
    const amount = alts.some((w) => OPTIONAL.has(w));
    const term: Term = { stem: s, re: new RegExp(`\\b${group}`), start: new RegExp(`^${group}`), optional: amount, amount, word: alts[0], verb: !!asVerb, verbOnly: alts.length === 1 && !!asVerb && !asVerb.inText };
    // "frenzy charge generation duelist", "for my witchhunter build": a class or ascendancy name, or a word no entry contains
    // even after typo correction, says who is asking. Requiring it would leave nothing (or only that ascendancy's own nodes)
    // matching the rest. The name still counts as a matched word, so that ascendancy's entries get a small edge; a real
    // preference would be a boost on e.ascendancy / e.className here in the scoring loop.
    if (alts.length === 1 && (who.has(alts[0]) || who.has(alts[0].replace(/s$/, "")) || !index.haystacks.some((h) => term.re.test(h)))) context.push(term);
    terms.set(s, term);
  }
  const list = [...terms.values()];
  if (list.some((t) => !t.optional && !context.includes(t))) for (const t of context) t.optional = true;
  // "consumes ignite on enemies": with two words that name the mechanic, the enemies need no mention. "slow enemies" keeps both.
  const generic = list.filter((t) => GENERIC_OBJECT.test(t.stem));
  if (list.filter((t) => !t.optional).length - generic.length >= 2) for (const t of generic) t.optional = true;
  return list;
}

/** What a query's verb acts on, and which of its words need not be in an entry. */
function verbPlan(index: SearchIndex, terms: Term[], phrase: string, verb: Verb, who: Set<string>) {
  const softAll = terms.filter((t) => t.verbOnly || isParticle(verb, t.word));
  const soft = terms.some((t) => !t.optional && !softAll.includes(t)) ? softAll : [];
  const need = terms.filter((t) => !t.optional && !soft.includes(t));
  const acted = need.filter((t) => !t.verb && !isParticle(verb, t.word) && !KIND_STEM.test(t.stem));
  // "give enemies shock", "put poison on targets": the enemies are who it lands on, not what is inflicted.
  const named = acted.some((t) => !GENERIC_OBJECT.test(t.stem)) ? acted.filter((t) => !GENERIC_OBJECT.test(t.stem)) : acted;
  // "gain frenzy charges on kill", "inflict shock with a bow": the verb acts on the words of its own clause, the rest is
  // a condition. An entry that gains Frenzy Charges some other way still does what was asked, just not as exactly.
  const inClause = new Set(buildTerms(index, tokenize(verbClause(phrase, verb)), who).map((t) => t.stem));
  const direct = named.filter((t) => inClause.has(t.stem));
  const objects = direct.length ? direct : named;
  const want = objects.length >= 1 && objects.length <= 3;
  const prefix = `${verb}:`;
  const does = (tags: string[]) => tags.some((m) => m.startsWith(prefix) && objects.every((t) => t.re.test(m.slice(prefix.length))));
  return { soft, named, objects, want, does, direct: direct.length > 0 };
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
function togetherScore(index: SearchIndex, i: number, all: Term[]): number {
  const terms = all.filter((t) => !t.optional);
  if (terms.length < 2 || terms.length > TOGETHER_MAX_WORDS_TIGHT) return 0;
  const hay = index.haystacks[i];
  if (!terms.every((t) => t.re.test(hay))) return 0;
  let best = 0;
  for (const seg of index.segments[i]) {
    if (!terms.every((t) => t.re.test(seg))) continue;
    const tight = tightness(seg, terms);
    // Four or five words only count when they sit side by side: "Fire a Projectile ... damage over time" is not fire damage over time.
    if (terms.length > TOGETHER_MAX_WORDS && tight < 1) continue;
    best = Math.max(best, tight);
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
    if (name.includes(t.stem) || t.re.test(name)) s += 3;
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
  /** Normalised embedding of `rankText(index, query)`; omit for keyword-only search. */
  queryVector?: ArrayLike<number> | null;
  limit?: number;
  /** List every kind even when the query names one ("skills that …"): the player asked to see the rest. */
  anyKind?: boolean;
}

/** What the search understood the query to ask for, beyond its words. Shown above the results. */
export interface Understood {
  /** "supports": supports that go with the skill named. "skills": skills the thing named can use. "target": results for the skill named. */
  type: "supports" | "skills" | "target";
  /** The entry named: Charged Slash, Summon Squire. */
  name: string;
  /** The game's wording of the rule, when its text gives one. */
  rule: string;
}

export interface SearchResult {
  hits: Hit[];
  total: number;
  /** How many entries contain every word of the query (or do what its verb asks). 0 with a low `top` = a likely miss. */
  literal?: number;
  /** The best score, for analytics: how confident the top result is. */
  top?: number;
  /** The query named something the results are for ("supports for charged slash", "skills for my squire"). */
  scope?: Understood;
  /** Kinds the query asked for by name ("supports that …"): nothing else is listed, unless `anyKind` was set or that
   *  kind had no match at all. */
  kinds?: EntityKind[];
}

/** The words of a query the results are ranked by: the query without the part that only says what they are for
 *  ("more damage" of "supports to give more damage for charged slash"). This is the text to embed. */
export function rankText(index: SearchIndex, query: string): string {
  const { text } = parseQuery(query);
  const intent = parseIntent(index.intent, text.toLowerCase());
  return intent.scope ? intent.rest : text;
}

export function search(index: SearchIndex, options: SearchOptions): SearchResult {
  const { text, exclude } = parseQuery(options.query);
  const read = parseIntent(index.intent, text.toLowerCase());
  const intent = options.anyKind && read.kinds ? withKinds(read, null) : read;
  const filters = exclude.length ? { ...options.filters, hide: [...options.filters.hide, ...exclude] } : options.filters;
  const scope: Understood | undefined = intent.scope ? { type: intent.scope.type, name: intent.scope.source.name, rule: intent.scope.rule } : undefined;
  const extra = { ...(scope ? { scope } : {}), ...(read.kinds ? { kinds: read.kinds } : {}) };
  const limit = options.limit ?? 60;
  if (intent.scope && !intent.rest) {
    // "supports for charged slash" and nothing more: all of them, the game's own suggestions first.
    const order = [...(intent.scope.suggested ?? [])];
    const place = (e: Entity) => (order.indexOf(e.name) + 1 || order.length + 1);
    const all = index.dataset.entities.filter((e) => intent.allows(e) && matchesFilters(e, filters)).sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
    return { hits: all.slice(0, limit).map((entity) => ({ entity, score: 0 })), total: all.length, literal: all.length, ...extra };
  }
  const query = intent.scope ? intent.rest : text;
  const ranked = rank(index, query, filters, options.queryVector, limit, intent);
  // A kind nothing matches in ("keystones that …" without the meaning model): better the other kinds than an empty page.
  if (!ranked.hits.length && intent.kinds) return rank(index, query, filters, options.queryVector, limit, withKinds(intent, null));
  return { ...ranked, ...extra };
}

// The game's own suggested supports for the skill named lead entries that match the rest of the query equally well.
const SUGGESTED = 0.12;

function rank(index: SearchIndex, query: string, filters: Filters, queryVector: ArrayLike<number> | null | undefined, limit: number, intent: Intent): SearchResult {
  const { entities, dims } = index.dataset;
  const only = intent.allows;
  const suggested = intent.scope?.suggested;

  const phrase = query.trim().toLowerCase();
  const who = contextWords(index, phrase);
  const terms = buildTerms(index, tokenize(query), who);
  // "what gives me frenzy charges": a verb, and the words it acts on.
  // Not with "more" / "increased": "get more damage" asks for a stat, not for something that grants damage.
  const verbAsked = terms.some((t) => t.amount) ? null : queryVerbOf(phrase);
  let plan = verbAsked ? verbPlan(index, terms, phrase, verbAsked.verb, who) : null;
  // "what uses power charges" means consume because entries do consume them. "what can i use with a bow" finds nothing
  // that consumes a bow, and "proc on freeze" names a moment, not something to inflict: there the word is just a word.
  if (plan && verbAsked!.weak && !(plan.want && plan.direct && index.mechanics.some((tags) => plan!.does(tags)))) plan = null;
  const verb: Verb | null = plan ? verbAsked!.verb : null;
  // "skills giving frenzy charges", "regain mana", "how to stack rage", "get mana back": the game writes "grants", "recover",
  // "gain". The player's verb says what to look for; an entry does not have to contain it.
  if (plan) for (const t of plan.soft) t.optional = true;
  const need = terms.filter((t) => !t.optional);
  // Gem tags and weapon types are fields, not prose: "warcry skills", "crossbow attacks".
  const namesKind = NAMES_KIND.test(phrase);
  const fieldTerms = namesKind ? need : [];
  const wantEffects = effectsForQuery(query);
  const wantKinds = KIND_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, k]) => k);
  const wantTags = TAG_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, t]) => t);
  const wantClasses = CLASS_WORDS.filter(([re]) => re.test(phrase)).flatMap(([, c]) => c);
  const semantic = !!(queryVector && index.vectors && phrase);
  const named = plan?.named ?? [];
  const objects = plan?.objects ?? [];
  const wantMechanic = plan?.want ? `${verb}:` : null;
  const conditional = objects.length < named.length;
  const wantsMore = /\bmore\b/.test(phrase) && need.length > 0 && need.length <= TOGETHER_MAX_WORDS;

  const hits: Hit[] = [];
  // Best score before the together boost: the cutoff hangs off this, so a couple of boosted entries can't cut the list short.
  let bestPlain = -Infinity;
  const literal = new Set<Entity>();
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!matchesFilters(e, filters) || !only(e)) continue;
    if (!phrase) {
      hits.push({ entity: e, score: 0 });
      continue;
    }
    const kw = keywordScore(index, i, terms, phrase);
    const matched = wantEffects.filter((x) => e.effects.includes(x)).length;
    const effectBoost = matched * 0.12 + (wantEffects.length > 1 && matched === wantEffects.length ? 0.1 : 0);
    const kindBoost = wantKinds.length && wantKinds.includes(e.kind) ? (namesKind ? KIND_NAMED_BOOST : 0.08) : 0;
    const fieldBoost = fieldTerms.length && e.kind !== "unique" && fieldTerms.some((t) => e.tags.some((tag) => t.start.test(tag)) || e.weapons.some((w) => t.start.test(w))) ? FIELD_BOOST : 0;
    const tagBoost = wantTags.some((t) => e.tags.includes(t)) ? 0.06 : 0;
    // Naming a slot ("boots") means items, and the right slot leads.
    const classBoost = e.kind === "unique" && wantClasses.length ? (wantClasses.some((c) => e.tags.includes(c)) ? 0.2 : 0.05) : 0;
    // Small passives repeat the same stat many times; let gems and notables lead.
    const kindPenalty = e.kind === "passive" ? 0.04 : 0;
    const moreBoost = wantsMore && index.segments[i].some((seg) => /\bmore\b/.test(seg) && need.every((t) => t.re.test(seg))) ? MORE_LINE : 0;
    const slotBoost = (suggested?.has(e.name) ? SUGGESTED : 0) + moreBoost;
    const does = wantMechanic !== null && index.mechanics[i].some((m) => m.startsWith(wantMechanic) && objects.every((t) => t.re.test(m.slice(wantMechanic.length))));
    const together = togetherScore(index, i, terms);
    // With a condition in the query ("... on kill"), a sentence that holds the condition too still leads.
    const togetherBoost = conditional ? Math.max(TOGETHER * together, does ? MECHANIC_ANYHOW : 0) : Math.max(TOGETHER * together, does ? MECHANIC : 0) + (does ? MECHANIC_OVER_MENTION : 0);
    let score: number;
    if (semantic) {
      // Keyword hits are capped so one exact name match can't push every meaning-match below the cutoff;
      // an exact name still wins outright.
      const kwPart = 0.3 * Math.min(kw, 1) + (index.names[i] === phrase ? 1 : 0);
      // An entry matches by its own text or by the questions a player would ask to find it, whichever is closer.
      const own = cosine(index.vectors!, i, dims, queryVector!);
      const asked = index.hasQ?.[i] ? cosine(index.qvectors!, i, dims, queryVector!) : -Infinity;
      score = Math.max(own, asked) + kwPart + effectBoost + kindBoost + fieldBoost + tagBoost + classBoost + togetherBoost + slotBoost - kindPenalty;
    } else {
      if (kw === 0 && matched === 0) continue;
      score = kw + effectBoost + kindBoost + fieldBoost + tagBoost + classBoost + togetherBoost + slotBoost - kindPenalty;
    }
    // Literal matches are never cut: every word of the query that names something is in the entry.
    if (does || (need.length && need.every((t) => t.re.test(index.haystacks[i])))) literal.add(e);
    hits.push({ entity: e, score });
    // The exact-name bonus is left out as well, or one exact hit would cut everything else down to MIN_RESULTS.
    bestPlain = Math.max(bestPlain, score - togetherBoost - (semantic && index.names[i] === phrase ? 1 : 0));
  }
  if (!phrase) return { hits: hits.slice(0, limit), total: hits.length };
  hits.sort((a, b) => b.score - a.score);
  // Similarity is never zero, so without a cutoff every entity would "match". Keep anything close to
  // the best score, and always offer a reasonable list.
  const relevant = semantic && hits.length ? hits.filter((h, n) => n < MIN_RESULTS || h.score >= bestPlain - CUTOFF || literal.has(h.entity)) : hits;
  return { hits: relevant.slice(0, limit), total: relevant.length, literal: literal.size, top: hits[0]?.score };
}
