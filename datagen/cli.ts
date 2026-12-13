// Rebuilds public/data/poe2.json + poe2.vec from the RePoE PoE2 export, plus unique items from Path of Building's data (also via RePoE).
// Usage: node datagen/cli.ts [--force]
//        node datagen/cli.ts --set-baseline   (mark today's data as the "before" for New/Changed badges)
// Exits 0 without writing anything when neither source has changed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Dataset, Entity } from "../src/data/types.ts";
import { buildEntities, searchText, type RawData } from "./build.ts";
import { DIMS, embedAll } from "./embed.ts";
import { buildTranslationIndex, type Translation } from "./text.ts";
import { checkSanity } from "./sanity.ts";
import { fetchPobUniques, onlyPoe2, pobUniqueEntities } from "./pob.ts";
import { fetchPobTree, pobPassiveEntities } from "./pobtree.ts";
import { makeBaseline, markChanges, type Baseline } from "./changes.ts";
import { embedQuestions, loadEnrichment, needsEnrichment } from "./enrich.ts";

const BASE = "https://repoe-fork.github.io/poe2";
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "data");
const JSON_PATH = join(OUT_DIR, "poe2.json");
const VEC_PATH = join(OUT_DIR, "poe2.vec");
const QVEC_PATH = join(OUT_DIR, "poe2.q.vec");
const BASELINE_PATH = join(dirname(fileURLToPath(import.meta.url)), "baseline.json");

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}/${path}`);
  if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
  return (await res.json()) as T;
}

async function sourceVersion(): Promise<{ version: string; updated: string }> {
  const index = await fetch(`${BASE}/`);
  const html = await index.text();
  const version = html.match(/version\s+([\d.]+)/i)?.[1];
  if (!version) throw new Error("Could not read the PoE2 version from the RePoE index page");
  const head = await fetch(`${BASE}/skill_gems.min.json`, { method: "HEAD" });
  const updated = new Date(head.headers.get("last-modified") ?? Date.now()).toISOString();
  return { version, updated };
}

async function main(): Promise<void> {
  const force = process.argv.includes("--force");
  const current = existsSync(JSON_PATH) ? (JSON.parse(readFileSync(JSON_PATH, "utf8")) as Dataset) : null;
  if (process.argv.includes("--set-baseline")) {
    if (!current) throw new Error("No dataset to take a baseline from; run a build first");
    writeFileSync(BASELINE_PATH, JSON.stringify(makeBaseline(current.version, current.entities)));
    console.log(`Baseline set to PoE2 ${current.version} (${current.entities.length} entries)`);
    return;
  }
  const baseline = existsSync(BASELINE_PATH) ? (JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline) : null;
  const { version, updated } = await sourceVersion();
  console.log(`Checking PoE2 ${version} (RePoE updated ${updated})`);

  const [gems, skills, tree, ascendancies, passiveTr, generalTr] = await Promise.all([
    getJson<RawData["gems"]>("skill_gems.min.json"),
    getJson<RawData["skills"]>("skills.min.json"),
    getJson<RawData["tree"]>("passive_skill_trees/Default.min.json"),
    getJson<RawData["ascendancies"]>("ascendancies.min.json"),
    getJson<Translation[]>("stat_translations/passive_skill_stat_descriptions.min.json"),
    getJson<Translation[]>("stat_translations/stat_descriptions.min.json"),
  ]);
  // A failed uniques download shouldn't block game-data updates: keep the uniques we already have.
  let uniques: Entity[];
  try {
    const [rows, gameUniques] = await Promise.all([
      fetchPobUniques(),
      getJson<Record<string, { name: string }> | { name: string }[]>("uniques.min.json"),
    ]);
    const { kept, dropped } = onlyPoe2(pobUniqueEntities(rows), Object.values(gameUniques).map((u) => u.name));
    if (dropped.length) console.warn(`Dropped ${dropped.length} uniques the PoE2 game files don't list: ${dropped.slice(0, 10).join(", ")}`);
    uniques = kept;
  } catch (err) {
    uniques = current?.entities.filter((e) => e.kind === "unique") ?? [];
    console.warn(`PoB uniques unavailable (${(err as Error).message}); keeping ${uniques.length} from the last build`);
  }
  // RePoE 1.0.0.2.4 shipped every stat translation empty (repoe-fork/repoe-fork#83), which leaves passives blank.
  // While that lasts, take the passive tree from Path of Building; a fixed RePoE export switches back by itself.
  let passives: Entity[] | undefined;
  const allTr = [...passiveTr, ...generalTr];
  if (allTr.filter((t) => t.English?.length).length < allTr.length / 2) {
    passives = pobPassiveEntities(await fetchPobTree());
    console.warn(`RePoE stat translations are empty; took ${passives.length} passives from Path of Building's tree instead`);
  }
  const built = buildEntities(
    { gems, skills, tree, ascendancies, translations: buildTranslationIndex(passiveTr, generalTr) },
    uniques,
    passives,
  );
  const entities = baseline ? markChanges(built, baseline) : built;
  // RePoE's mirrors disagree on Last-Modified, so compare the content itself.
  if (!force && current && current.version === version && JSON.stringify(current.entities) === JSON.stringify(entities)) {
    console.log(`Up to date: PoE2 ${version}, no content changes`);
    return;
  }
  const problems = checkSanity(current?.entities ?? null, entities);
  if (problems.length && !process.argv.includes("--allow-shrink")) {
    throw new Error(`Refusing to publish suspicious data for PoE2 ${version}:\n- ${problems.join("\n- ")}\nRe-run with --allow-shrink if this is expected.`);
  }
  const counts: Record<string, number> = {};
  for (const e of entities) counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  console.log(`${entities.length} entities`, counts);

  const vectors = await embedAll(entities.map(searchText), (n) => {
    if (n % 640 === 0 || n === entities.length) console.log(`embedded ${n}/${entities.length}`);
  });

  const dataset: Dataset = { game: "poe2", version, baseline: baseline?.version, sourceUpdated: updated, builtAt: new Date().toISOString(), dims: DIMS, entities };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(JSON_PATH, JSON.stringify(dataset));
  writeFileSync(VEC_PATH, vectors);
  // Player-style questions (datagen/enrich.json): entries without any search on their own text alone.
  const enrich = loadEnrichment();
  writeFileSync(QVEC_PATH, await embedQuestions(entities, enrich));
  console.log(`Wrote ${JSON_PATH}, ${VEC_PATH} and ${QVEC_PATH}; ${needsEnrichment(entities, enrich).length} entries could use new questions (node datagen/enrich-cli.ts todo)`);

  const out = process.env.GITHUB_OUTPUT;
  if (out) writeFileSync(out, `changed=true\nversion=${version}\n`, { flag: "a" });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
