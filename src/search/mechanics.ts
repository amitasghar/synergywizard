// What an entry *does*, read from its own text: "consume:ignite", "inflict:shock", "gain:frenzy charge".
// Players ask "what inflicts shock" or "how do I get frenzy charges", but the game writes "Shocks enemies" and
// "grants a Frenzy Charge": the verb the player uses is often not in the text, so plain word matching can't tell
// an entry that applies Shock from one that only names it ("Shock Duration").
//
// Nothing here lists game terms. Objects are whatever the game capitalises after the verb, so a mechanic added in
// a later patch is picked up from its text with no change to this file.

export type Verb = "consume" | "gain" | "inflict" | "recover" | "create" | "remove";

/** Verb forms as the game writes them. A form ending in "ed" may also follow its object ("Freeze is Consumed"). */
const TEXT_VERBS: [Verb, RegExp][] = [
  ["consume", /^(?:consum(?:e|es|ed|ing)|expend(?:s|ed|ing)?|spend(?:s|ing)?|spent)$/i],
  ["gain", /^(?:gain(?:s|ed|ing)?|generat(?:e|es|ed|ing)|grant(?:s|ed|ing)?)$/i],
  ["inflict", /^(?:inflict(?:s|ed|ing)?|appl(?:y|ies|ied|ying))$/i],
  ["recover", /^(?:recover(?:s|ed|ing)?|regenerat(?:e|es|ed|ing)|leech(?:es|ed|ing)?|restor(?:e|es|ed|ing)|recoup(?:s|ed|ing)?)$/i],
  ["create", /^(?:creat(?:e|es|ed|ing)|summon(?:s|ed|ing)?|rais(?:e|es|ed|ing)|plac(?:e|es|ed|ing)|conjur(?:e|es|ed|ing))$/i],
  ["remove", /^(?:remov(?:e|es|ed|ing)|los(?:e|es|ing)|lost|dispel(?:s|led|ling)?)$/i],
];

/** Noun forms that follow their object: "Life Leech", "Glory Generation". Not "Recovery" / "Recharge" / "Regeneration":
 *  those are mostly stat passives ("Energy Shield Recharge Rate") and would bury the entries that actually recover something. */
const TEXT_NOUNS: [Verb, RegExp][] = [
  ["recover", /^Leech$/],
  ["gain", /^(?:Generation|Gain)$/],
];

/** Cheap first test: only words that can start one of the patterns below are looked at closely. */
const TRIGGER_WORD = /^(?:consum|expend|spen[dt]|gain|generat|grant|inflict|appl|recover|regenerat|leech|restor|recoup|creat|summon|rais|plac|conjur|remov|los[et]|dispel|chance$|caus|enem|targets$|Generation$|Gain$)/i;

/** Where the object of a verb ends. */
const BOUNDARY = /^(?:on|to|from|if|for|when|while|per|with|but|then|instead|which|that|as|at|by|in|into|during|until|after|before|equal)$/;
/** Capitalised words that are not a mechanic when they stand in front of "enemies". */
const NOT_AN_AILMENT = /^(?:Hits?|Kills?|Damages?|Unique|Rare|Magic|Normal|Nearby|All|Supported|Skills?|Attacks?|Strikes?|Other|Those|These|Enemy|Enemies|Targets?|Minions?|Allies|Non-\w+|\w+(?:ed|ing|en))$/;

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
    if ((/^chance$/i.test(w) && /^to$/i.test(words[k + 1] ?? "")) || /^caus(?:e|es|ing)$/i.test(w)) {
      const from = /^chance$/i.test(w) ? k + 2 : k + 1;
      const first = objectsAfter(words, from)[0];
      if (first && isName(bare(words[from] ?? ""))) tags.push(`inflict:${first}`);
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

/** The verb a player's query asks about, if any. Tested against the lower-cased query. */
const QUERY_VERBS: [Verb, RegExp][] = [
  ["remove", /\b(?:remov\w*|get(?:s|ting)? rid of|cleans\w*|los(?:e|es|ing)|dispel\w*|purg\w*)\b/],
  // Not "recovery" / "regeneration" / "regen": "mana regeneration" names a stat.
  ["recover", /\b(?:recover(?:s|ed|ing)?|regenerat(?:e|es|ed|ing)|restor(?:e|es|ed|ing)|leech(?:es|ed|ing)?|heal(?:s|ed|ing)?|refill\w*|get(?:s|ting)? back|recoup(?:s|ed|ing)?|life ?steal)\b/],
  ["consume", /\b(?:consum\w*|us(?:e|es|ed|ing) up|spend\w*|spent|expend\w*|eat(?:s|ing)?)\b/],
  ["inflict", /\b(?:inflict\w*|appl(?:y|ies|ied|ying)|caus(?:e|es|ed|ing))\b/],
  ["create", /\b(?:creat\w*|mak(?:e|es|ing)|spawn\w*|summon\w*|rais(?:e|es|ed|ing)|conjur\w*)\b/],
  ["gain", /\b(?:gain(?:s|ed|ing)?|generat(?:e|es|ed|ing|ion|ors?)|grant(?:s|ed|ing)?|get(?:s|ting)?|gives?|giving|gave|provid(?:e|es|ed|ing)|earn\w*|build(?:s|ing)? up)\b/],
];

export function queryVerb(phrase: string): Verb | null {
  return QUERY_VERBS.find(([, re]) => re.test(phrase))?.[0] ?? null;
}

/** Words that start a condition in a query: "gain frenzy charges | on kill", "inflict shock | with a bow". */
const QUERY_BOUNDARY = /\b(?:on|when|whenever|while|if|per|with|during|after|before|against|as|for|from|by|at|in|to)\b/;

/** The part of the query the verb sits in, cut at the condition words around it. */
export function verbClause(phrase: string, verb: Verb): string {
  const re = QUERY_VERBS.find(([v]) => v === verb)![1];
  return phrase.split(QUERY_BOUNDARY).find((part) => re.test(part)) ?? phrase;
}

/** Query words that are the verb itself, not what it acts on (tested against stems). */
export const VERB_STEM = /^(?:consum|spend|spent|expend|gain|generat|grant|inflict|appl|caus|recover|regen|restor|leech|heal|refill|recoup|creat|make|making|spawn|summon|rais|conjur|remov|cleans|lose|losing|dispel|purg|earn|eat|provid|up$)/;
