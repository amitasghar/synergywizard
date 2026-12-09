import { describe, expect, it } from "vitest";
import type { Dataset, Entity } from "../data/types.ts";
import { effectsForQuery, effectsForText } from "../data/effects.ts";
import { buildIndex, emptyFilters, parseQuery, search, stem } from "./search.ts";
import { readUrl, writeUrl } from "./url.ts";

const entity = (over: Partial<Entity>): Entity => ({
  id: over.name ?? "x",
  kind: "skill",
  name: "x",
  text: "",
  stats: [],
  tags: [],
  damage: [],
  weapons: [],
  effects: [],
  ...over,
});

const dataset: Dataset = {
  game: "poe2",
  version: "0.0.0",
  sourceUpdated: "2026-01-01T00:00:00Z",
  builtAt: "2026-01-01T00:00:00Z",
  dims: 2,
  entities: [
    entity({ name: "Fireball", text: "Launch a ball of fire", damage: ["fire"], effects: [] }),
    entity({ name: "Shield Wall", text: "Raise a wall that blocks for 4 seconds", effects: ["defense", "temporary"] }),
    entity({ name: "Iron Skin", kind: "notable", stats: ["20% increased Armour"], effects: ["defense"] }),
  ],
};

describe("effects", () => {
  it("tags descriptions", () => {
    expect(effectsForText("Gain Guard for 4 seconds")).toEqual(expect.arrayContaining(["defense", "temporary"]));
  });
  it("does not call stun threshold crowd control", () => {
    expect(effectsForText("Gain additional Stun Threshold")).not.toContain("control");
    expect(effectsForText("Your hits Stun enemies")).toContain("control");
  });
  it("reads intent from plain-English queries", () => {
    expect(effectsForQuery("protect me for a few seconds")).toEqual(["defense", "temporary"]);
  });
});

describe("search", () => {
  const index = buildIndex(dataset, null);

  it("returns everything in data order with no query", () => {
    expect(search(index, { query: "", filters: emptyFilters() }).hits.map((h) => h.entity.name)).toEqual(["Fireball", "Shield Wall", "Iron Skin"]);
  });

  it("ranks by intent when words do not match names", () => {
    const names = search(index, { query: "a skill that protects me for a few seconds", filters: emptyFilters() }).hits.map((h) => h.entity.name);
    expect(names[0]).toBe("Shield Wall");
    expect(names).not.toContain("Fireball");
  });

  it("ranks exact name matches first", () => {
    expect(search(index, { query: "fireball", filters: emptyFilters() }).hits[0].entity.name).toBe("Fireball");
  });

  it("filters OR within a group and AND across groups", () => {
    const f = { ...emptyFilters(), kinds: ["skill" as const], effects: ["defense"] };
    expect(search(index, { query: "", filters: f }).hits.map((h) => h.entity.name)).toEqual(["Shield Wall"]);
  });

  it("hides entries that mention a hidden word or phrase", () => {
    const withEs = { ...dataset, entities: [...dataset.entities, entity({ name: "Convalescence", text: "Begin Recharging Energy Shield", effects: ["defense"] })] };
    const idx = buildIndex(withEs, null);
    const names = (filters: ReturnType<typeof emptyFilters>, query = "") => search(idx, { query, filters }).hits.map((h) => h.entity.name);
    const defensive = { ...emptyFilters(), effects: ["defense"] };
    expect(names({ ...defensive, hide: [" Energy Shield", ""] })).toEqual(["Shield Wall", "Iron Skin"]);
    expect(names({ ...defensive, hide: ["armo"] })).toEqual(["Shield Wall", "Convalescence"]); // word starts: "armo" hides Armour
    expect(names({ ...defensive, hide: ["hield"] })).toHaveLength(3); // but not mid-word
    expect(names(defensive, 'wall -"energy shield"')).toEqual(["Shield Wall"]);
  });

  it("splits -word and -\"phrase\" exclusions out of the search box", () => {
    expect(parseQuery('protect me -"energy shield" -minion')).toEqual({ text: "protect me", exclude: ["energy shield", "minion"] });
    expect(parseQuery("one-shot protection")).toEqual({ text: "one-shot protection", exclude: [] });
  });

  it("keeps other matches when one entry's name matches the query exactly", () => {
    const vectors = new Int8Array([127, 0, 0, 127, 0, 127]);
    const idx = buildIndex(dataset, vectors);
    const names = search(idx, { query: "fireball", filters: emptyFilters(), queryVector: [0, 1] }).hits.map((h) => h.entity.name);
    expect(names[0]).toBe("Fireball");
    expect(names).toContain("Shield Wall");
  });

  it("blends in embedding similarity when a query vector is given", () => {
    const vectors = new Int8Array([127, 0, 0, 127, 0, 127]);
    const idx = buildIndex(dataset, vectors);
    const hits = search(idx, { query: "zzz", filters: emptyFilters(), queryVector: [1, 0] }).hits;
    expect(hits[0].entity.name).toBe("Fireball");
  });
});

describe("url state", () => {
  it("round-trips query and filters", () => {
    const f = { ...emptyFilters(), effects: ["defense", "temporary"], damage: ["cold"], hide: ["energy shield", "minion"] };
    const qs = writeUrl("protect me", f);
    expect(readUrl(qs)).toEqual({ query: "protect me", filters: f });
  });
});

describe("words that belong together", () => {
  // Shaped like the live data: entries named after one query word sit close to the query in meaning,
  // while the entries that actually do the thing only say so in their description.
  const entities = [
    entity({ name: "Ignite Magnitude", kind: "passive", stats: ["15% increased Magnitude of Ignite you inflict"] }),
    entity({ name: "Cast on Ignite", kind: "spirit", text: "While active, gains Energy when you Ignite enemies and triggers socketed spells." }),
    entity({ name: "Elemental Sundering", text: "Emit a pulse that Consumes Freeze, Shock and Ignite on nearby enemies. Each Ailment Consumed causes an explosion." }),
    entity({ name: "His Winnowing Flame", text: "Conjure a scythe, dealing Fire damage to enemies and Consuming Ignite to create pillars of flame." }),
    entity({ name: "Snap", text: "Consume the elemental energy from a Frozen, Shocked or Ignited enemy, creating an elemental blast." }),
    entity({ name: "Barrage", text: "Consumes your Frenzy Charges on use to add additional repeats.", stats: ["25% chance to Ignite"] }),
    entity({ name: "Detonate Dead", text: "Cause a Corpse to violently explode, damaging surrounding enemies." }),
    entity({ name: "Essence Drain", text: "Fire a Projectile that applies a powerful Chaos damage over time debuff to enemies it hits." }),
    entity({ name: "Fire Damage", kind: "passive", stats: ["10% increased Fire Damage"] }),
  ];
  const consumers = ["Elemental Sundering", "His Winnowing Flame", "Snap"];
  const data: Dataset = { ...dataset, entities };
  // As on the live data: the two "Ignite ..." names are about 0.65 similar to the query, the rest 0.2.
  const vectors = new Int8Array(entities.flatMap((e) => (/^(Ignite|Cast on)/.test(e.name) ? [83, 96] : [25, 124])));
  const names = (query: string, semantic = true) =>
    search(buildIndex(data, semantic ? vectors : null), { query, filters: emptyFilters(), queryVector: semantic ? [1, 0] : null }).hits.map((h) => h.entity.name);

  it("stems word endings", () => {
    expect(["consume", "consumes", "consumed", "consuming"].map(stem)).toEqual(["consum", "consum", "consum", "consum"]);
    expect(["ignites", "charges", "corpses", "enemies"].map(stem)).toEqual(["ignit", "charg", "corps", "enem"]);
    expect(["fire", "bleed", "less", "shock"].map(stem)).toEqual(["fire", "bleed", "less", "shock"]); // never below 4 letters
  });

  it("puts entries that consume ignite above entries merely named after ignite", () => {
    for (const q of ["consume ignite", "consumes ignites", "consuming ignite", "effects that consume ignite", "anything that consumes ignite"]) {
      expect(names(q).slice(0, 3).sort(), q).toEqual(consumers);
      expect(names(q, false).slice(0, 3).sort(), `${q} (keywords only)`).toEqual(consumers);
    }
  });

  it("needs the words in one sentence, not scattered over the entry", () => {
    const got = names("consume ignite", false);
    expect(got.indexOf("Barrage")).toBeGreaterThan(got.indexOf("Snap"));
    expect(names("consume frenzy charges", false)[0]).toBe("Barrage");
  });

  it("matches irregular word forms", () => {
    expect(names("consume freeze").slice(0, 2).sort()).toEqual(["Elemental Sundering", "Snap"]); // "Frozen"
    expect(names("explode corpses")[0]).toBe("Detonate Dead");
    expect(names("corpse explosion")[0]).toBe("Detonate Dead");
  });

  it("leaves long plain-English queries to meaning", () => {
    // "Fire a Projectile ... damage over time" holds all four words, but is not fire damage over time.
    expect(names("fire damage over time", false)[0]).toBe("Fire Damage");
  });

  it("does not let boosted entries cut the rest of the list short", () => {
    const filler = Array.from({ length: 30 }, (_, n) => entity({ name: `Filler ${n}`, id: `filler-${n}` }));
    const all = [entity({ name: "Pyre", text: "Consumes Ignite on Hit" }), ...filler];
    const vecs = new Int8Array([127, 0, ...filler.flatMap(() => [114, 55])]);
    const res = search(buildIndex({ ...dataset, entities: all }, vecs), { query: "consume ignite", filters: emptyFilters(), queryVector: [1, 0] });
    expect(res.hits[0].entity.name).toBe("Pyre");
    expect(res.total).toBe(31);
  });
});
