// Direction probes: does the search answer "what gives X" with what gives X, however it is worded?
//
//   node scripts/search-probe.ts                 check against scripts/search-probe.baseline.json (exit 1 on a regression)
//   node scripts/search-probe.ts --update        write the baseline from this run (after a fix, or a reviewed data change)
//   node scripts/search-probe.ts --slack 0.05    allow that share of a template's probes to newly fail (the data cron)
//   node scripts/search-probe.ts --show gain/stack   list the failing probes of the templates whose name holds the text
//
// Nothing here lists game terms. The mechanics come from the index's own "verb:object" tags (src/search/mechanics.ts),
// so a mechanic a patch adds is probed the day its data lands. Each mechanic is asked for in every wording below, with
// a class or ascendancy name tacked on, and limited to one kind; the top 10 must be entries tagged as doing it.
// The tags are the gold, so a wrong tag is invisible here: mechanics.test.ts and the audit set cover the tagger.
//
// The same goes for the slots a query is read into (src/search/intent.ts): every skill gem in the data is asked for its
// supports, every class and ascendancy is named next to a goal, every kind word is asked for, and the three are combined
// the way players combine them ("support gems to give more damage for duelist charged slash"). Whatever a slot rules
// out must not be in the results at all. See SLOT PROBES below.
//
// To add a wording: add a template without `must`. It starts as known-failing in the baseline and may only improve.
// Once it passes, mark it `must` and it may never fail more than MUST_PASS of its probes again.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { pipeline } from "@xenova/transformers";
import type { Dataset, Entity, EntityKind } from "../src/data/types.ts";
import { buildIndex, emptyFilters, rankText, search, type SearchResult } from "../src/search/search.ts";
import { canSupport } from "../src/search/intent.ts";
import type { Verb } from "../src/search/mechanics.ts";
import { MODEL } from "../datagen/embed.ts";

const BASELINE = "scripts/search-probe.baseline.json";
const TOP = 10;
/** An object is probed when at least two verbs act on it this many times each: there a direction can go wrong. */
const MIN_ENTRIES = 3;
const MUST_PASS = 0.1;
/** The run fails if this share of the baseline's mechanics is gone: a patch reworded the text and the tagger lost it. */
const MIN_MECHANICS = 0.8;

interface Template {
  name: string;
  /** {o} the object, {os} its plural where the game uses one. */
  q: string;
  must?: boolean;
}

const WORDINGS: Record<Verb, Template[]> = {
  gain: [
    { name: "canon", q: "gain {o}", must: true },
    { name: "generate", q: "generate {os}", must: true },
    { name: "noun", q: "{o} generation", must: true },
    { name: "agent", q: "{o} generator", must: true },
    { name: "that-give", q: "skills that give {os}", must: true },
    { name: "what-gives", q: "what gives {os}", must: true },
    { name: "how-get", q: "how do i get {os}", must: true },
    { name: "grants", q: "what grants {os}", must: true },
    { name: "build-up", q: "ways to build up {os}", must: true },
    { name: "getting", q: "getting {os}", must: true },
    { name: "giving", q: "skills giving {os}", must: true },
    { name: "sources", q: "sources of {os}", must: true },
    { name: "provide", q: "what provides {os}", must: true },
    { name: "stack", q: "how to stack {os}", must: true },
    { name: "farm", q: "farm {os}", must: true },
  ],
  consume: [
    { name: "canon", q: "consume {o}", must: true },
    { name: "spend", q: "spend {os}", must: true },
    { name: "use-up", q: "use up {os}", must: true },
    { name: "that", q: "skills that consume {os}", must: true },
    { name: "agent", q: "{o} spender", must: true },
    { name: "agent2", q: "{o} consumer", must: true },
    { name: "eat", q: "eats {os}", must: true },
    { name: "spend-on", q: "what to spend {os} on", must: true },
    { name: "uses", q: "what uses {os}", must: true },
  ],
  inflict: [
    { name: "canon", q: "inflict {o}", must: true },
    { name: "apply", q: "apply {o}", must: true },
    { name: "causes", q: "what causes {o}", must: true },
    { name: "that", q: "skills that inflict {o}", must: true },
    { name: "how", q: "how to apply {o}", must: true },
    { name: "put", q: "put {o} on enemies", must: true },
    { name: "give", q: "give enemies {o}", must: true },
    { name: "proc", q: "proc {o}", must: true },
  ],
  recover: [
    { name: "canon", q: "recover {o}", must: true },
    { name: "restore", q: "restore {o}", must: true },
    { name: "that", q: "skills that recover {o}", must: true },
    { name: "refill", q: "refill {o}", must: true },
    { name: "regain", q: "regain {o}", must: true },
    { name: "get-back", q: "get {o} back", must: true },
  ],
  create: [
    { name: "canon", q: "create {o}", must: true },
    { name: "that", q: "skills that create {os}", must: true },
    { name: "make", q: "make {os}", must: true },
    { name: "spawn", q: "spawn {os}", must: true },
    { name: "what-makes", q: "what makes {os}", must: true },
    { name: "produce", q: "produce {os}", must: true },
  ],
  remove: [
    { name: "canon", q: "remove {o}", must: true },
    { name: "rid", q: "get rid of {o}", must: true },
    { name: "cleanse", q: "cleanse {o}", must: true },
    { name: "that", q: "skills that remove {o}" },
    { name: "strip", q: "strip {o}", must: true },
    { name: "clear", q: "clear {os}", must: true },
  ],
};
/** Who is asking, added to the canonical wording. The top 10 must still be entries that do it. */
const CONTEXTS: Template[] = [
  { name: "class", q: "{q} duelist", must: true },
  { name: "class-for", q: "{q} for my monk", must: true },
  { name: "class-first", q: "sorceress {q}", must: true },
  { name: "ascendancy", q: "{q} witchhunter build", must: true },
  { name: "ascendancy-two-words", q: "{q} blood mage", must: true },
];
const KINDS: (Template & { kinds: EntityKind[] })[] = [
  // Naming a kind filters: nothing of another kind may be listed.
  { name: "support", q: "supports that {v} {o}", kinds: ["support"], must: true },
  { name: "passive", q: "passives that {v} {o}", kinds: ["notable", "keystone", "passive"], must: true },
  { name: "unique", q: "uniques that {v} {o}", kinds: ["unique"], must: true },
];
/** Tag objects that are not one mechanic with a direction: the tagger reads any capitalised word after a verb, a defence
 *  is a stat ("what gives energy shield" is rightly answered by "+Energy Shield" passives), and a bare "charge" is five things. */
const NOT_A_MECHANIC = /^(?:skills?|supported skills?|damage|attacks?|spells?|hits?|buffs?|debuffs?|enem(?:y|ies)|minions?|allies|you|additional|maximum|more|less|physical|chaos|fire|cold|lightning|elemental|energy|cooldown|energy shield|armour|evasion(?: rating)?|accuracy|charges?|charms?|projectiles?)$/;
/** Verbs players do not tell apart, so one in place of the other is no wrong direction. */
const ALIKE: Verb[][] = [["gain", "recover"], ["consume", "remove"]];

interface Probe {
  template: string;
  verb: Verb;
  object: string;
  query: string;
  group: "wording" | "context" | "kind";
  kinds?: EntityKind[];
}
interface Outcome extends Probe {
  failed: boolean;
  why: string;
  top: string[];
}
interface Baseline {
  dataVersion: string;
  mechanics: number;
  probes: number;
  templates: Record<string, { n: number; fail: number }>;
}

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const dataset = JSON.parse(readFileSync("public/data/poe2.json", "utf8")) as Dataset;
const bytes = (path: string) => {
  const buf = readFileSync(path);
  return new Int8Array(buf.buffer, buf.byteOffset, buf.byteLength);
};
const index = buildIndex(dataset, bytes("public/data/poe2.vec"), existsSync("public/data/poe2.q.vec") ? bytes("public/data/poe2.q.vec") : null);
const entities = dataset.entities;

// --- The mechanics to probe: verb → object → entries, with "frenzy charges" folded into "frenzy charge".
const rawObjects = new Set(index.mechanics.flat().map((t) => t.slice(t.indexOf(":") + 1)));
const singular = (object: string) => (/[^s]s$/.test(object) && rawObjects.has(object.slice(0, -1)) ? object.slice(0, -1) : object);
const tagged = entities.map((_, i) => index.mechanics[i].map((t) => [t.slice(0, t.indexOf(":")) as Verb, singular(t.slice(t.indexOf(":") + 1))] as const));
const byObject = new Map<string, Map<Verb, Set<number>>>();
tagged.forEach((tags, i) => {
  for (const [verb, object] of tags) {
    if (NOT_A_MECHANIC.test(object) || object.split(" ").length > 3) continue;
    const verbs = byObject.get(object) ?? byObject.set(object, new Map()).get(object)!;
    (verbs.get(verb) ?? verbs.set(verb, new Set()).get(verb)!).add(i);
  }
});
const mechanics: { verb: Verb; object: string }[] = [];
for (const [object, verbs] of byObject) {
  const real = [...verbs].filter(([, ids]) => ids.size >= MIN_ENTRIES).map(([v]) => v);
  // Two verbs players do tell apart: "gain life" next to "recover life" is one direction, not two.
  if (!real.some((a) => real.some((b) => a !== b && !ALIKE.some((pair) => pair.includes(a) && pair.includes(b))))) continue;
  for (const verb of real) mechanics.push({ verb, object });
}
const hasWord = (text: string, object: string) => new RegExp(`(?:^| )${object}(?:$| )`).test(text);
const does = (i: number, verb: Verb, object: string) => tagged[i].some(([v, o]) => v === verb && hasWord(o, object));
const doesOther = (i: number, verb: Verb, object: string) =>
  tagged[i].some(([v, o]) => v !== verb && !ALIKE.some((pair) => pair.includes(v) && pair.includes(verb)) && hasWord(o, object));

// --- The probes.
const probes: Probe[] = [];
for (const { verb, object } of mechanics) {
  const plural = rawObjects.has(object + "s") ? object + "s" : object;
  const fill = (q: string) => q.replace("{os}", plural).replace("{o}", object).replace("{v}", verb);
  for (const t of WORDINGS[verb]) probes.push({ template: `${verb}/${t.name}`, verb, object, query: fill(t.q), group: "wording" });
  const canon = fill(WORDINGS[verb][0].q);
  for (const t of CONTEXTS) probes.push({ template: `context/${t.name}`, verb, object, query: t.q.replace("{q}", canon), group: "context" });
  for (const t of KINDS) {
    const pool = entities.filter((e, i) => t.kinds.includes(e.kind) && does(i, verb, object)).length;
    if (pool >= MIN_ENTRIES) probes.push({ template: `kind/${t.name}`, verb, object, query: fill(t.q), group: "kind", kinds: t.kinds });
  }
}
const mustPass = new Set<string>([
  ...Object.entries(WORDINGS).flatMap(([verb, list]) => list.filter((t) => t.must).map((t) => `${verb}/${t.name}`)),
  ...CONTEXTS.filter((t) => t.must).map((t) => `context/${t.name}`),
  ...KINDS.filter((t) => t.must).map((t) => `kind/${t.name}`),
]);

// --- SLOT PROBES: each one is a query and a test every listed entry has to pass.
interface SlotProbe {
  template: string;
  query: string;
  /** Why the result is wrong, or "" when it is right. */
  check: (r: SearchResult) => string;
}
const SLOT_TOP = 30;
const slotProbes: SlotProbe[] = [];
const slotMust = new Set<string>();
const slot = (template: string, must: boolean, query: string, check: SlotProbe["check"]) => {
  slotProbes.push({ template, query, check });
  if (must) slotMust.add(template);
};
const firstBad = (r: SearchResult, ok: (e: Entity) => boolean, what: string) => {
  if (!r.hits.length) return "nothing listed";
  const bad = r.hits.find((h) => !ok(h.entity));
  return bad ? `${bad.entity.name} (${bad.entity.kind}) ${what}` : "";
};

// Scope: supports for a skill. Every skill gem the game gives a support rule for, in the ways players ask.
const gems = entities.filter((e) => (e.kind === "skill" || e.kind === "spirit") && e.skillTypes?.length && e.supports?.length);
const SUPPORTS_FOR: Template[] = [
  { name: "for", q: "supports for {n}", must: true },
  { name: "best-gems-for", q: "best support gems for {n}", must: true },
  { name: "go-with", q: "what supports go with {n}", must: true },
  { name: "name-first", q: "{n} supports", must: true },
  { name: "for-my", q: "good supports for my {n}", must: true },
  { name: "goal", q: "supports to give more damage for {n}", must: true },
  { name: "goal-first", q: "more damage support gems for {n}", must: true },
  // The player's own wording, class and all.
  { name: "goal-class", q: "support gems to give more single target damage for {c} {n}", must: true },
];
const classNames = [...new Set(entities.flatMap((e) => (e.className ? [e.className] : [])))].sort();
const ascendancies = [...new Map(entities.flatMap((e) => (e.className && e.ascendancy ? [[e.ascendancy, e.className] as const] : []))).entries()].sort();
gems.forEach((gem, k) => {
  const name = gem.name.toLowerCase();
  const supportsIt = (r: SearchResult) =>
    r.scope?.type !== "supports" || r.scope.name !== gem.name ? `not read as supports for ${gem.name}` : firstBad(r, (e) => e.kind === "support" && canSupport(e, gem) === true, `cannot support ${gem.name}`);
  for (const t of SUPPORTS_FOR)
    slot(`scope/supports-${t.name}`, !!t.must, t.q.replace("{n}", name).replace("{c}", classNames[k % classNames.length].toLowerCase()), supportsIt);
  // No kind named: the skill is what the results are for. Supports that can't go with it and other classes' nodes are out.
  const cls = classNames[k % classNames.length];
  slot("scope/target-class", false, `more damage for ${cls.toLowerCase()} ${name}`, (r) =>
    r.scope?.type !== "target" || r.scope.name !== gem.name
      ? `not read as results for ${gem.name}`
      : firstBad(r, (e) => (e.kind !== "support" || canSupport(e, gem) !== false) && (e.kind !== "ascendancy" || e.className === cls), `is not for a ${cls}'s ${gem.name}`));
});

// Class: with a class or ascendancy named, no other class's ascendancy nodes.
const GOALS = ["more damage", "attack speed", "life", "movement speed", "critical hits", "fire damage", "minions"];
const WHO: Template[] = [
  { name: "after", q: "{g} {c}", must: true },
  { name: "for-my", q: "{g} for my {c}", must: true },
  { name: "first", q: "{c} {g}", must: true },
  { name: "ascendancy-nodes", q: "{c} ascendancy nodes for {g}", must: true },
];
for (const g of GOALS) {
  for (const c of classNames)
    for (const t of WHO)
      slot(`class/${t.name}`, !!t.must, t.q.replace("{g}", g).replace("{c}", c.toLowerCase()), (r) => firstBad(r, (e) => e.kind !== "ascendancy" || e.className === c, `is not a ${c} node`));
  for (const [a, c] of ascendancies)
    for (const t of WHO)
      slot(`class/ascendancy-${t.name}`, !!t.must, t.q.replace("{g}", g).replace("{c}", a.toLowerCase()), (r) => firstBad(r, (e) => e.kind !== "ascendancy" || (e.ascendancy === a && e.className === c), `is not a ${a} node`));
}

// Kind: every word for a kind, around a goal. Only that kind is listed.
const KIND_WORDS: [string, EntityKind[]][] = [
  ["supports", ["support"]], ["support gems", ["support"]], ["skill gems", ["skill", "spirit"]], ["gems", ["skill", "spirit", "support"]],
  ["passives", ["notable", "keystone", "passive"]], ["passive nodes", ["notable", "keystone", "passive"]], ["notables", ["notable"]],
  ["keystones", ["keystone"]], ["uniques", ["unique"]], ["unique items", ["unique"]], ["ascendancy nodes", ["ascendancy"]],
];
const KIND_ASKS: Template[] = [
  { name: "that", q: "{k} that give {g}", must: true },
  { name: "for", q: "best {k} for {g}", must: true },
  { name: "last", q: "{g} {k}", must: true },
  { name: "with", q: "{k} with {g}", must: true },
  // With a class as well: both slots have to hold.
  { name: "class", q: "{k} for {g} {c}", must: true },
];
GOALS.forEach((g, gi) =>
  KIND_WORDS.forEach(([word, kinds], ki) => {
    const c = classNames[(gi + ki) % classNames.length];
    for (const t of KIND_ASKS)
      slot(`kind/only-${t.name}`, !!t.must, t.q.replace("{k}", word).replace("{g}", g).replace("{c}", c.toLowerCase()), (r) =>
        firstBad(r, (e) => kinds.includes(e.kind) && (e.kind !== "ascendancy" || t.name !== "class" || e.className === c), `is not one of ${kinds.join("/")}`));
  }),
);
// A kind word that is half of a game term asks for no kind.
for (const q of ["skills that give frenzy charges", "fire skills", "skill speed", "increased skill effect duration", "item rarity", "passive skill points", "damage against uniques", "level of all skills", "socketed gems"])
  slot("kind/not-a-kind", true, q, (r) => (r.kinds ? `read as asking for ${r.kinds.join("/")}` : ""));

// --- Query vectors, as the site makes them.
const started = Date.now();
const texts = [...new Set([...probes, ...slotProbes].map((p) => rankText(index, p.query)).filter(Boolean))];
type Extractor = (texts: string[], opts: { pooling: "mean"; normalize: boolean }) => Promise<{ data: Float32Array }>;
const extract = (await pipeline("feature-extraction", MODEL)) as unknown as Extractor;
const vectors = new Map<string, Float32Array>();
for (let i = 0; i < texts.length; i += 64) {
  const batch = texts.slice(i, i + 64);
  const { data } = await extract(batch, { pooling: "mean", normalize: true });
  batch.forEach((t, k) => vectors.set(t, data.slice(k * dataset.dims, (k + 1) * dataset.dims)));
}

// --- Run.
const idIndex = new Map(entities.map((e, i) => [e.id, i]));
const outcomes: Outcome[] = probes.map((p) => {
  const result = search(index, { query: p.query, filters: emptyFilters(), queryVector: vectors.get(rankText(index, p.query)), limit: TOP });
  const top = result.hits.map((h) => idIndex.get(h.entity.id)!);
  // "skills that give rage" names a kind too: only skills are listed, so only skills that do it can be found.
  const kinds = p.kinds ?? result.kinds;
  const inKind = (e: Entity) => !kinds || kinds.includes(e.kind);
  const pool = entities.filter((e, i) => inKind(e) && does(i, p.verb, p.object)).length;
  const good = top.filter((i) => inKind(entities[i]) && does(i, p.verb, p.object)).length;
  const precision = good / Math.min(TOP, pool);
  // Where fewer than five entries of the kind do it, what follows them is filler, not a wrong answer.
  const wrongWay = top.slice(0, Math.min(5, pool)).filter((i) => !does(i, p.verb, p.object) && doesOther(i, p.verb, p.object)).length;
  const wrongKind = p.kinds ? top.slice(0, 5).filter((i) => !inKind(entities[i])).length : 0;
  const why =
    precision < 0.6 ? `only ${good} of the top ${TOP} do it` :
    wrongWay >= 2 ? `${wrongWay} of the top 5 do the opposite` :
    wrongKind >= 1 ? `${wrongKind} of the top 5 are another kind` : "";
  return { ...p, failed: !!why, why, top: top.slice(0, 5).map((i) => entities[i].name) };
});

const slotOutcomes = slotProbes.map((p) => {
  const why = p.check(search(index, { query: p.query, filters: emptyFilters(), queryVector: vectors.get(rankText(index, p.query)), limit: SLOT_TOP }));
  return { template: p.template, query: p.query, failed: !!why, why, top: [] as string[] };
});
for (const name of slotMust) mustPass.add(name);

// --- Report and ratchet.
const now: Baseline = { dataVersion: dataset.version, mechanics: mechanics.length, probes: outcomes.length + slotOutcomes.length, templates: {} };
for (const o of slotOutcomes) {
  const t = (now.templates[o.template] ??= { n: 0, fail: 0 });
  t.n++;
  if (o.failed) t.fail++;
}
for (const o of outcomes) {
  const t = (now.templates[o.template] ??= { n: 0, fail: 0 });
  t.n++;
  if (o.failed) t.fail++;
}
const base: Baseline | null = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline) : null;
const slack = Number(option("--slack") ?? 0);
const problems: string[] = [];
const pct = (t: { n: number; fail: number }) => `${String(t.fail).padStart(3)}/${String(t.n).padEnd(3)} ${String(Math.round((100 * t.fail) / Math.max(1, t.n))).padStart(3)}%`;
console.log(`${mechanics.length} mechanics, ${gems.length} skill gems, ${outcomes.length + slotOutcomes.length} probes, ${[...outcomes, ...slotOutcomes].filter((o) => o.failed).length} failing (${((Date.now() - started) / 1000).toFixed(0)} s)\n`);
console.log(`${"template".padEnd(30)} ${"now".padEnd(12)} ${"baseline".padEnd(12)}`);
for (const [name, t] of Object.entries(now.templates)) {
  const was = base?.templates[name];
  const must = mustPass.has(name);
  let note = must ? "" : "known failing";
  if (!was && base) note = "new: run --update to record it";
  // A share of a handful is a coin toss: one failure is always allowed.
  if (must && t.fail > Math.max(1, Math.floor(MUST_PASS * t.n))) {
    note = `MUST PASS: over ${MUST_PASS * 100}%`;
    problems.push(`${name}: ${t.fail} of ${t.n} fail; a must-pass wording may fail ${MUST_PASS * 100}% at most`);
  } else if (was && t.fail / t.n > was.fail / was.n && t.fail > was.fail + Math.ceil(slack * t.n)) {
    note = "WORSE";
    problems.push(`${name}: ${t.fail} of ${t.n} fail, the baseline has ${was.fail} of ${was.n}`);
  }
  console.log(`${name.padEnd(30)} ${pct(t).padEnd(12)} ${(was ? pct(was) : "-").padEnd(12)} ${note}`);
}
if (base && mechanics.length < base.mechanics * MIN_MECHANICS)
  problems.push(`only ${mechanics.length} mechanics could be read from the data, the baseline has ${base.mechanics}: the game text changed and mechanics.ts no longer reads it`);

const examples = (match: (name: string) => boolean, limit: number) => {
  for (const name of Object.keys(now.templates).filter(match)) {
    const failing = [...outcomes, ...slotOutcomes].filter((o) => o.template === name && o.failed);
    if (!failing.length) continue;
    console.log(`\n${name}`);
    for (const o of failing.slice(0, limit)) console.log(`  "${o.query}": ${o.why}\n      ${o.top.join(", ")}`.trimEnd());
  }
};
const show = option("--show");
if (show) examples((name) => name.includes(show), 40);

if (flag("--update")) {
  writeFileSync(BASELINE, JSON.stringify(now, null, 2) + "\n");
  console.log(`\nBaseline written to ${BASELINE}.`);
} else if (!base) {
  console.log(`\nNo baseline yet: run with --update to write ${BASELINE}.`);
  process.exitCode = 1;
} else if (problems.length) {
  examples((name) => problems.some((p) => p.startsWith(name + ":")), 6);
  console.error(`\nSearch probe FAILED:\n${problems.map((p) => "  - " + p).join("\n")}`);
  console.error(`\nSee what fails with --show <template>. If the new numbers are right (a data change you have looked at), run --update.`);
  process.exitCode = 1;
} else {
  const better = Object.entries(now.templates).filter(([name, t]) => base.templates[name] && t.fail < base.templates[name].fail).length;
  console.log(`\nSearch probe passed.${better ? ` ${better} template(s) improved: run --update to ratchet the baseline down.` : ""}`);
}
