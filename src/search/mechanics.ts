// What an entry *does*, read from its own text: "consume:ignite", "inflict:shock", "gain:frenzy charge".
// Players ask "what inflicts shock" or "how do I get frenzy charges", but the game writes "Shocks enemies" and
// "grants a Frenzy Charge": the verb the player uses is often not in the text, so plain word matching can't tell
// an entry that applies Shock from one that only names it ("Shock Duration").
//
// Nothing here lists game terms. Objects are whatever the game capitalises after the verb, so a mechanic added in
// a later patch is picked up from its text with no change to this file.

export type Verb = "consume" | "gain" | "inflict" | "recover" | "create" | "remove";

/**
 * The one table of verbs. Every other verb list in the search is built from it, so a word added here is known on both
 * sides at once: the game-text side that tags entries, and the query side that reads what the player asked.
 * Each item is the regex source of one whole word (or, in `query`, of a phrase).
 */
interface VerbDef {
  /** Forms the game writes in front of (or, for "-ed" forms, behind) the thing acted on. */
  text: string[];
  /** Noun forms that follow their object: "Life Leech", "Glory Generation". */
  nouns?: string[];
  /** What players type. Phrases may hold spaces. */
  query: string[];
  /** Player words that only sometimes mean this verb ("what uses power charges", "how to stack rage", "clear curses").
   *  They are tried after every sure verb, and never have to appear in an entry. */
  weak?: string[];
  /** Small words of the phrases above ("build up", "get mana back", "put shock on"): part of the verb, not what it acts on. */
  particles?: string[];
}

// Query order matters: the first verb whose wording is found wins ("get rid of" before "get", "get mana back" before "get").
export const VERBS: Record<Verb, VerbDef> = {
  remove: {
    text: ["remov(?:e|es|ed|ing)", "los(?:e|es|ing)", "lost", "dispel(?:s|led|ling)?"],
    query: ["remov\\w*", "get(?:s|ting)? rid of", "cleans\\w*", "los(?:e|es|ing)", "lost", "dispel\\w*", "purg\\w*", "strip(?:s|ped|ping)?"],
    weak: ["clear(?:s|ed|ing)?"],
  },
  recover: {
    text: ["recover(?:s|ed|ing)?", "regenerat(?:e|es|ed|ing)", "leech(?:es|ed|ing)?", "restor(?:e|es|ed|ing)", "recoup(?:s|ed|ing)?"],
    // Not "Recovery" / "Recharge" / "Regeneration": those are mostly stat passives ("Energy Shield Recharge Rate") and would
    // bury the entries that actually recover something.
    nouns: ["Leech"],
    // Not "recovery" / "regeneration" / "regen": "mana regeneration" names a stat.
    query: ["recover(?:s|ed|ing)?", "regenerat(?:e|es|ed|ing)", "restor(?:e|es|ed|ing)", "leech(?:es|ed|ing)?", "heal(?:s|ed|ing)?", "refill\\w*", "regain(?:s|ed|ing)?", "get(?:s|ting)? (?:[a-z']+ ){0,3}back", "recoup(?:s|ed|ing)?", "life ?steal"],
    particles: ["back"],
  },
  consume: {
    text: ["consum(?:e|es|ed|ing)", "expend(?:s|ed|ing)?", "spend(?:s|ing)?", "spent"],
    query: ["consum\\w*", "us(?:e|es|ed|ing) up", "spend\\w*", "spent", "expend\\w*", "eat(?:s|ing)?"],
    weak: ["us(?:e|es|ing)"],
    particles: ["up"],
  },
  inflict: {
    text: ["inflict(?:s|ed|ing)?", "appl(?:y|ies|ied|ying)"],
    query: ["inflict\\w*", "appl(?:y|ies|ied|ying)", "caus(?:e|es|ed|ing)", "put(?:s|ting)? (?:[a-z']+ ){1,3}on", "gives? (?:the |my |all )?(?:enem(?:y|ies)|targets?|monsters?|mobs?|foes?|boss(?:es)?)"],
    weak: ["procs?", "proccing"],
    particles: ["put", "puts", "putting"],
  },
  create: {
    text: ["creat(?:e|es|ed|ing)", "summon(?:s|ed|ing)?", "rais(?:e|es|ed|ing)", "plac(?:e|es|ed|ing)", "conjur(?:e|es|ed|ing)", "spawn(?:s|ed|ing)?"],
    query: ["creat\\w*", "mak(?:e|es|ing)", "spawn\\w*", "summon\\w*", "rais(?:e|es|ed|ing)", "plac(?:e|es|ed|ing)", "conjur\\w*", "produc(?:e|es|ed|ing)"],
  },
  gain: {
    text: ["gain(?:s|ed|ing)?", "generat(?:e|es|ed|ing)", "grant(?:s|ed|ing)?", "builds", "accumulat(?:e|es|ed|ing)"],
    nouns: ["Generation", "Gain"],
    query: ["gain(?:s|ed|ing)?", "generat(?:e|es|ed|ing|ion|ors?)", "grant(?:s|ed|ing)?", "get(?:s|ting)?", "gives?", "giving", "gave", "provid(?:e|es|ed|ing)", "earn\\w*", "build(?:s|ing)? up", "accumulat\\w*", "sources? of"],
    weak: ["stack(?:ing)?", "farm(?:s|ing)?"],
    particles: ["up", "building"],
  },
};
const VERB_LIST = Object.keys(VERBS) as Verb[];
const whole = (sources: string[], flags = "") => new RegExp(`^(?:${sources.join("|")})$`, flags);

/** Verb forms as the game writes them. A form ending in "ed" may also follow its object ("Freeze is Consumed"). */
const TEXT_VERBS: [Verb, RegExp][] = VERB_LIST.map((v) => [v, whole(VERBS[v].text, "i")]);
const TEXT_NOUNS: [Verb, RegExp][] = VERB_LIST.filter((v) => VERBS[v].nouns).map((v) => [v, whole(VERBS[v].nouns!)]);

/** Cheap first test: only words that can start one of the patterns below are looked at closely. */
const TRIGGER_WORD = new RegExp(`^(?:${VERB_LIST.flatMap((v) => [...VERBS[v].text, ...(VERBS[v].nouns ?? [])]).join("|")}|chance|caus(?:e|es|ing)|enem(?:y|ies)|targets)$`, "i");

/** Where the object of a verb ends. */
const BOUNDARY = /^(?:on|to|from|if|for|when|while|per|with|but|then|instead|which|that|as|at|by|in|into|during|until|after|before|equal)$/;
/** Capitalised words that are not a mechanic when they stand in front of "enemies". */
const NOT_AN_AILMENT = /^(?:Hits?|Kills?|Damages?|Unique|Rare|Magic|Normal|Nearby|All|Supported|Skills?|Attacks?|Strikes?|Other|Those|These|Enemy|Enemies|Targets?|Minions?|Allies|Non-\w+|\w+(?:ed|ing|en))$/;

/** Between "causes" and what it causes: "a", "significant", "500% more". */
const CAUSE_FILLER = /^(?:an?|the|significant|massive|heavy|more|additional|extra|\d[\d.]*%?)$/;

const bare = (w: string) => w.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "");
const isName = (w: string) => /^[A-Z][a-z']/.test(w);
const isVerb = (w: string) => TEXT_VERBS.some(([, re]) => re.test(w));

/** Runs of capitalised words after position `start`, up to the end of the clause. */
function objectsAfter(words: string[], start: number): string[] {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) out.push(run.join(" ").toLowerCase());
    run = [];
  };
  for (let k = start; k < words.length && k < start + 10; k++) {
    const w = bare(words[k]);
    // The next verb starts its own clause: "consumed a Frenzy Charge Gain 15% of Damage" consumes the charge, not a "Charge Gain".
    if (BOUNDARY.test(w) || isVerb(w)) break;
    if (isName(w)) run.push(w);
    else flush();
    if (/[,;:]$/.test(words[k])) flush();
    if (/[.;:]$/.test(words[k])) break;
  }
  flush();
  return out;
}

/** The run of capitalised words that ends just before position `end` ("Frenzy Charge" in "a Frenzy Charge consumed"). */
function objectBefore(words: string[], end: number): string | null {
  let k = end - 1;
  if (k >= 0 && /^(?:is|are|was|were|been|be)$/.test(words[k])) k--;
  const run: string[] = [];
  for (; k >= 0 && run.length < 3; k--) {
    if (/[,.;:]$/.test(words[k]) || !isName(bare(words[k]))) break;
    run.unshift(bare(words[k]));
  }
  return run.length ? run.join(" ").toLowerCase() : null;
}

/** Mechanic tags ("verb:object") for one sentence or stat line, original capitalisation. */
export function mechanicsOfLine(line: string): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  const tags: string[] = [];
  let negated = false;
  for (let k = 0; k < words.length; k++) {
    const w = bare(words[k]);
    // "Cannot inflict Freeze, Shock or Ignite" does none of them. A comma or "but" ends the denial.
    if (/^(?:cannot|can't|not|never|no|don't|doesn't|won't|without)$/i.test(w)) negated = true;
    else if (/^(?:but|and|however)$/i.test(w) || /[.;:]$/.test(words[k - 1] ?? "")) negated = false;
    if (negated) continue;
    if (!TRIGGER_WORD.test(w)) continue;
    for (const [verb, re] of TEXT_VERBS) {
      if (!re.test(w)) continue;
      for (const obj of objectsAfter(words, k + 1)) tags.push(`${verb}:${obj}`);
      if (/(?:ed|spent|lost)$/i.test(w)) {
        const before = objectBefore(words, k);
        if (before) tags.push(`${verb}:${before}`);
      }
    }
    for (const [verb, re] of TEXT_NOUNS) {
      if (!re.test(w)) continue;
      // "Combo Gain", "Glory Generation and Attack Damage" name the gaining. "have consumed a Frenzy Charge Gain 15% of Damage"
      // and "Supported Skills Gain 20% of Damage" use the verb: an amount or an article follows.
      if (/^(?:[(+\d]|an?$|the$|up$)/i.test(words[k + 1] ?? "")) continue;
      const before = objectBefore(words, k);
      if (before) tags.push(`${verb}:${before}`);
    }
    // "chance to Poison", "causes Bleeding"
    if (/^chance$/i.test(w) && /^to$/i.test(words[k + 1] ?? "")) {
      const first = objectsAfter(words, k + 2)[0];
      if (first && isName(bare(words[k + 2] ?? ""))) tags.push(`inflict:${first}`);
    }
    // "causing Knockback and Stun buildup", "cause a Heavy Stun on enemies", "to cause 500% more Stun buildup":
    // everything named straight after the verb, past an article or an amount.
    if (/^caus(?:e|es|ing)$/i.test(w)) {
      let from = k + 1;
      while (from < k + 4 && CAUSE_FILLER.test(words[from] ?? "")) from++;
      if (isName(bare(words[from] ?? ""))) for (const obj of objectsAfter(words, from)) tags.push(`inflict:${obj}`);
    }
    // The ailment as the verb: "Shocks enemies", "Blinds nearby enemies", "Knocks Back enemies"
    if (/^(?:enemies|enemy|targets)$/i.test(w)) {
      let end = k;
      if (end > 0 && /^(?:nearby|all|other|surrounding)$/i.test(bare(words[end - 1]))) end--;
      const before = objectBefore(words, end);
      if (before && !before.split(" ").some((part) => NOT_AN_AILMENT.test(part[0].toUpperCase() + part.slice(1)))) tags.push(`inflict:${before}`);
    }
  }
  return tags;
}

/** All mechanic tags of an entry, deduplicated. */
export function mechanicsOf(text: string, stats: string[]): string[] {
  const lines = [...text.split(/(?<=[.!?])\s+|\n/), ...stats];
  return [...new Set(lines.flatMap(mechanicsOfLine))];
}

const phraseRe = (sources: string[]) => new RegExp(`\\b(?:${sources.join("|")})\\b`);
const QUERY_SURE: [Verb, RegExp][] = VERB_LIST.map((v) => [v, phraseRe(VERBS[v].query)]);
const QUERY_WEAK: [Verb, RegExp][] = VERB_LIST.filter((v) => VERBS[v].weak).map((v) => [v, phraseRe(VERBS[v].weak!)]);
const QUERY_ANY = Object.fromEntries(VERB_LIST.map((v) => [v, phraseRe([...VERBS[v].query, ...(VERBS[v].weak ?? [])])])) as Record<Verb, RegExp>;

/** The verb a player's query asks about, if any, and whether only a "weak" word says so. Tested against the lower-cased query. */
export function queryVerbOf(phrase: string): { verb: Verb; weak: boolean } | null {
  const sure = QUERY_SURE.find(([, re]) => re.test(phrase));
  if (sure) return { verb: sure[0], weak: false };
  const weak = QUERY_WEAK.find(([, re]) => re.test(phrase));
  return weak ? { verb: weak[0], weak: true } : null;
}

export const queryVerb = (phrase: string): Verb | null => queryVerbOf(phrase)?.verb ?? null;

/** Words that start a condition in a query: "gain frenzy charges | on kill", "inflict shock | with a bow". */
const QUERY_BOUNDARY = /\b(?:on|when|whenever|while|if|per|with|during|after|before|against|as|for|from|by|at|in|to)\b/;

/** The part of the query the verb sits in, cut at the condition words around it. */
export function verbClause(phrase: string, verb: Verb): string {
  const re = QUERY_ANY[verb];
  return phrase.split(QUERY_BOUNDARY).find((part) => re.test(part)) ?? phrase;
}

const oneWord = (sources: string[]) => sources.filter((s) => !/ /.test(s.replace(/\(\?:[^)]*\)/g, "")));
const SURE_WORD = whole(VERB_LIST.flatMap((v) => [...oneWord(VERBS[v].query), ...VERBS[v].text]));
const WEAK_WORD = whole(VERB_LIST.flatMap((v) => VERBS[v].weak ?? []));
const TEXT_WORD = whole(VERB_LIST.flatMap((v) => VERBS[v].text));

/**
 * What a query word is to the verbs: "sure" names a verb ("generates", "regain"), "weak" may ("uses", "stack"),
 * and `inText` says whether the game itself writes that form, so an entry can be expected to hold it.
 */
export function verbWord(word: string): { kind: "sure" | "weak"; inText: boolean } | null {
  if (SURE_WORD.test(word)) return { kind: "sure", inText: TEXT_WORD.test(word) };
  if (WEAK_WORD.test(word)) return { kind: "weak", inText: false };
  return null;
}

/** Is this word, as the game writes it, one of the verbs the tagger reads? */
export const isTextVerb = (word: string) => TEXT_WORD.test(word.toLowerCase());

/** "up" in "build up rage", "back" in "get mana back": belongs to the verb's phrase, not to what it acts on. */
export function isParticle(verb: Verb, word: string): boolean {
  return VERBS[verb].particles?.includes(word) ?? false;
}
