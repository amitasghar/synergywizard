// Word-form and vocabulary checks over the live data: the kind of gap that used to surface as a player's failed search
// ("frenzied" not finding Frenzy, "generation" not read as a verb). They run on every `npm test` and before a deploy.
// The data cron leaves this file out, so a patch with a new odd word never holds the data back; the next code change
// meets the failure instead, with the word named.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Dataset } from "../data/types.ts";
import { isParticle, isTextVerb, queryVerb, verbWord, VERBS, type Verb } from "./mechanics.ts";
import { buildIndex, termSource, tokenize } from "./search.ts";

const dataset = JSON.parse(readFileSync("public/data/poe2.json", "utf8")) as Dataset;
const index = buildIndex(dataset, null);

/** The regular forms a player may type of a game word. */
function inflections(w: string): string[] {
  const out = new Set([w + "s", w + "ed", w + "ing"]);
  if (/[^aeiou]y$/.test(w)) for (const end of ["ied", "ies"]) out.add(w.slice(0, -1) + end);
  if (w.endsWith("e")) for (const form of [w + "d", w.slice(0, -1) + "ing"]) out.add(form);
  // One short syllable ending consonant-vowel-consonant doubles: stun → stunned, pin → pinning.
  if (/^[^aeiou]*[aeiou][b-df-hj-np-tv-z]$/.test(w)) for (const end of ["ed", "ing"]) out.add(w + w.at(-1) + end);
  if (/(?:s|x|ch|sh)$/.test(w)) out.add(w + "es");
  return [...out];
}

describe("word forms", () => {
  it("every regular form of a common game word finds that word", () => {
    const missed: string[] = [];
    for (const [word, count] of index.vocab) {
      if (count < 8 || /(?:s|ed|ing)$/.test(word)) continue;
      for (const form of inflections(word)) {
        // A form the game itself uses a lot is its own word ("Stunned" is a state); a form the query side rewrites is not searched as typed.
        if ((index.vocab.get(form) ?? 0) >= 5) continue;
        const tokens = tokenize(form);
        if (tokens.length !== 1 || tokens[0] !== form) continue;
        if (!new RegExp(`\\b(?:${termSource(index, form)})`).test(word)) missed.push(`${form} → ${termSource(index, form)} misses "${word}"`);
      }
    }
    // Fix in stem() / vocabForm() / WORD_FORMS in search.ts, not here.
    expect(missed).toEqual([]);
  });
});

// What players type for each verb. Every one must be read as that verb, and leave no word behind that the search would
// take for the thing acted on (the "skills giving frenzy charges" bug: "giving" was searched for as if it were a mechanic).
const PLAYER_VERBS: Record<Verb, string[]> = {
  gain: ["gain", "gains", "gaining", "generate", "generates", "generating", "generation", "generator", "grant", "grants", "get", "gets", "getting", "give", "gives", "giving", "gave", "provide", "provides", "earn", "earns", "build up", "builds up", "building up", "accumulate", "sources of", "source of", "stack", "stacking", "farm", "farming"],
  consume: ["consume", "consumes", "consuming", "consumer", "use up", "uses up", "using up", "spend", "spends", "spending", "spender", "spent", "expend", "eat", "eats", "uses", "using"],
  inflict: ["inflict", "inflicts", "inflicting", "apply", "applies", "applying", "cause", "causes", "causing", "proc", "procs"],
  recover: ["recover", "recovers", "recovering", "regenerate", "restore", "restores", "leech", "leeches", "heal", "heals", "healing", "refill", "regain", "regains", "recoup", "lifesteal", "life steal"],
  create: ["create", "creates", "creating", "make", "makes", "making", "spawn", "spawns", "summon", "raise", "raises", "place", "places", "conjure", "produce", "produces"],
  remove: ["remove", "removes", "removing", "get rid of", "cleanse", "cleanses", "lose", "loses", "losing", "lost", "dispel", "purge", "strip", "strips", "clear", "clears"],
};

describe("verb vocabulary", () => {
  it("reads every player wording as its verb, and as nothing else", () => {
    const wrong: string[] = [];
    for (const [verb, wordings] of Object.entries(PLAYER_VERBS) as [Verb, string[]][])
      for (const wording of wordings) {
        if (queryVerb(`${wording} zzz`) !== verb) wrong.push(`"${wording}" is read as ${queryVerb(`${wording} zzz`)}, not ${verb}`);
        for (const token of tokenize(wording))
          if (!token.split("|").some((w) => verbWord(w)) && !isParticle(verb, token)) wrong.push(`"${token}" of "${wording}" would be searched for as a mechanic`);
      }
    // Fix in the VERBS table in mechanics.ts (query / weak / particles), or in PLAYER_WORDS / STOPWORDS in search.ts.
    expect(wrong).toEqual([]);
  });

  it("knows on the query side every verb the tagger reads in the game text", () => {
    // "builds" is what players call their characters ("monk builds"), so it stays a verb only as "build up".
    const TEXT_ONLY = new Set(["builds"]);
    const unread: string[] = [];
    for (const [verb, def] of Object.entries(VERBS) as [Verb, (typeof VERBS)[Verb]][])
      for (const word of index.words) {
        if (TEXT_ONLY.has(word) || !new RegExp(`^(?:${def.text.join("|")})$`).test(word)) continue;
        if (queryVerb(`${word} zzz`) !== verb) unread.push(`${verb}: the game writes "${word}", a query with it is read as ${queryVerb(`${word} zzz`)}`);
      }
    expect(unread).toEqual([]);
  });
});

// Words the game puts where a verb goes, right in front of something the tagger already knows as a mechanic
// ("chance to spawn a Life Remnant", "builds Glory"), and that the tagger does not read. Each was looked at once:
// a real verb goes into VERBS in mechanics.ts, anything else is listed here with the reason.
const REVIEWED = new Set([
  // Not verbs: adjectives, nouns, pronouns, conditions.
  ..."extra they active enough full different next powerful damageable current though total behind random allied unscalable always youve enemy enemys target targets weapons socketed supported added bouncing damaging".split(" "),
  // Verbs, but the capitalised word after them is not what they act on, or is no mechanic a player asks to "do":
  // "enter Stealth", "using Glory gained by", "on reaching maximum Valour", "fire up to 20 Projectiles", "skills you've used Recently",
  // "dealt a Critical Hit", "take Physical damage", "lowering their Lightning Resistance", "increases your Block Chance".
  ..."enter using reaching fire fires used dealt take takes taking lowering increases making require requires affect affects".split(" "),
  // Their own search words, found as typed: "trigger Volcanic Steps" names a skill, "Hits destroy Ice Crystals" and
  // "build Glory by" (the imperative: how a skill's own resource fills) are not one of the six verbs.
  ..."trigger triggers triggering destroy destroys build ignore ignores".split(" "),
]);

describe("game text verbs", () => {
  it("has no unreviewed word in verb position before a known mechanic", () => {
    const objects = new Set(index.mechanics.flat().map((t) => t.slice(t.indexOf(":") + 1)));
    const SKIP = /^(?:an?|the|your|their|its|all|up|to|one|two|additional|maximum|\(?\d[\d.%()–-]*)$/i;
    // Function words can never be the verb.
    const NOT_A_VERB = /^(?:with|from|while|when|have|your|that|against|more|increased|reduced|less|their|this|during|also|only|each|every|enemies|chance|than|other|both|after|before|which|deal|deals|dealing|nearby|there|into|additional|damage|maximum|equal|based|recently|until|instead|those|these|cannot|hits|skills|base|same|another|least|most|allies|been|were|being|will|around|must|over|does|them|some|many|higher|lower|cause|causes|causing|within|would|what|where|whose|them|then|like|such|both|each|even|ever|just|upon|onto|between|through)$/;
    const seen = new Map<string, { n: number; example: string }>();
    for (const e of dataset.entities)
      for (const line of [...e.text.split(/(?<=[.!?])\s+|\n/), ...e.stats]) {
        const words = line.split(/\s+/);
        for (let k = 0; k < words.length - 1; k++) {
          const w = words[k].replace(/[^A-Za-z]/g, "");
          if (w.length < 4 || !/^[a-z]+$/.test(w) || NOT_A_VERB.test(w) || isTextVerb(w) || REVIEWED.has(w)) continue;
          let j = k + 1;
          while (j < words.length && j < k + 4 && SKIP.test(words[j])) j++;
          if (!/^[A-Z]/.test(words[j] ?? "")) continue;
          const two = words.slice(j, j + 2).map((x) => x.replace(/[^A-Za-z]/g, "")).join(" ").toLowerCase();
          if (!objects.has(two) && !objects.has(two.split(" ")[0])) continue;
          const entry = seen.get(w) ?? seen.set(w, { n: 0, example: line.slice(0, 100) }).get(w)!;
          entry.n++;
        }
      }
    const unreviewed = [...seen].filter(([, s]) => s.n >= 8).map(([w, s]) => `${w} (${s.n}×): ${s.example}`);
    // A real verb ("spawn", "accumulate") goes into VERBS in mechanics.ts; anything else into REVIEWED above.
    expect(unreviewed).toEqual([]);
  });
});
