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
// To add a wording: add a template without `must`. It starts as known-failing in the baseline and may only improve.
// Once it passes, mark it `must` and it may never fail more than MUST_PASS of its probes again.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { pipeline } from "@xenova/transformers";
import type { Dataset, Entity, EntityKind } from "../src/data/types.ts";
import { buildIndex, emptyFilters, parseQuery, search } from "../src/search/search.ts";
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
  // Naming a kind lifts that kind, it does not filter: a passive that does it can still sit in the top 5.
  { name: "support", q: "supports that {v} {o}", kinds: ["support"] },
  { name: "passive", q: "passives that {v} {o}", kinds: ["notable", "keystone", "passive"], must: true },
  { name: "unique", q: "uniques that {v} {o}", kinds: ["unique"] },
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

// --- Query vectors, as the site makes them.
const started = Date.now();
const texts = [...new Set(probes.map((p) => parseQuery(p.query).text))];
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
const topOf = (query: string) =>
  search(index, { query, filters: emptyFilters(), queryVector: vectors.get(parseQuery(query).text), limit: TOP }).hits.map((h) => idIndex.get(h.entity.id)!);
const outcomes: Outcome[] = probes.map((p) => {
  const top = topOf(p.query);
  const inKind = (e: Entity) => !p.kinds || p.kinds.includes(e.kind);
  const pool = entities.filter((e, i) => inKind(e) && does(i, p.verb, p.object)).length;
  const good = top.filter((i) => inKind(entities[i]) && does(i, p.verb, p.object)).length;
  const precision = good / Math.min(TOP, pool);
  const wrongWay = top.slice(0, 5).filter((i) => !does(i, p.verb, p.object) && doesOther(i, p.verb, p.object)).length;
  const wrongKind = p.kinds ? top.slice(0, 5).filter((i) => !inKind(entities[i])).length : 0;
  const why =
    precision < 0.6 ? `only ${good} of the top ${TOP} do it` :
    wrongWay >= 2 ? `${wrongWay} of the top 5 do the opposite` :
    wrongKind >= 2 ? `${wrongKind} of the top 5 are another kind` : "";
  return { ...p, failed: !!why, why, top: top.slice(0, 5).map((i) => entities[i].name) };
});

// --- Report and ratchet.
const now: Baseline = { dataVersion: dataset.version, mechanics: mechanics.length, probes: outcomes.length, templates: {} };
for (const o of outcomes) {
  const t = (now.templates[o.template] ??= { n: 0, fail: 0 });
  t.n++;
  if (o.failed) t.fail++;
}
const base: Baseline | null = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, "utf8")) as Baseline) : null;
const slack = Number(option("--slack") ?? 0);
const problems: string[] = [];
const pct = (t: { n: number; fail: number }) => `${String(t.fail).padStart(3)}/${String(t.n).padEnd(3)} ${String(Math.round((100 * t.fail) / Math.max(1, t.n))).padStart(3)}%`;
console.log(`${mechanics.length} mechanics, ${outcomes.length} probes, ${outcomes.filter((o) => o.failed).length} failing (${((Date.now() - started) / 1000).toFixed(0)} s)\n`);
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
    const failing = outcomes.filter((o) => o.template === name && o.failed);
    if (!failing.length) continue;
    console.log(`\n${name}`);
    for (const o of failing.slice(0, limit)) console.log(`  "${o.query}": ${o.why}\n      ${o.top.join(", ")}`);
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
