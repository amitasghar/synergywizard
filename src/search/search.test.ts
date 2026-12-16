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

  it("matches an entry by its player-style questions when they are closer than its own text", () => {
    // Own text points one way for every entry; the third entry's questions point at the query.
    const vectors = new Int8Array([127, 0, 127, 0, 127, 0]);
    const qvectors = new Int8Array([0, 0, 0, 0, 0, 127]);
    const idx = buildIndex(dataset, vectors, qvectors);
    expect(Array.from(idx.hasQ!)).toEqual([0, 0, 1]);
    const hits = search(idx, { query: "zzz", filters: emptyFilters(), queryVector: [0, 1] }).hits;
    expect(hits[0].entity.name).toBe(dataset.entities[2].name);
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

describe("player wording", () => {
  const entities = [
    entity({ name: "Ignite Magnitude", kind: "passive", stats: ["15% increased Magnitude of Ignite you inflict"] }),
    entity({ name: "Elemental Sundering", weapons: ["spear"], tags: ["attack"], text: "Emit a pulse that Consumes Freeze, Shock and Ignite on nearby enemies." }),
    entity({ name: "His Winnowing Flame", tags: ["spell"], text: "Conjure a scythe, dealing Fire damage and Consuming Ignite to create pillars of flame." }),
    entity({ name: "Flame Pillar", kind: "support", text: "Supported Skills Consume Ignite on Hit to create pillars of flame. Does not modify the Skills of Minions." }),
    entity({ name: "Barrage", tags: ["attack"], text: "Consumes your Frenzy Charges on use to add additional repeats." }),
    entity({ name: "Convalescence", kind: "notable", stats: ["30% faster start of Energy Shield Recharge"] }),
    entity({ name: "Shield Wall", text: "Raise a wall of shields that blocks." }),
    entity({ name: "Armour Break", kind: "support", text: "Supported Attacks Break Armour." }),
    entity({ name: "Infernal Cry", tags: ["warcry"], text: "Perform a cry that empowers your next attacks." }),
    entity({ name: "Warcry Speed", kind: "passive", stats: ["16% increased Warcry Speed"] }),
    entity({ name: "Ice Shot", text: "Fire an arrow.", stats: ["Converts 60% of Physical Damage to Cold Damage"] }),
    entity({ name: "Cold Damage", kind: "passive", stats: ["12% increased Cold Damage"] }),
  ];
  const data: Dataset = { ...dataset, entities };
  const idx = buildIndex(data, null);
  const names = (query: string) => search(idx, { query, filters: emptyFilters() }).hits.map((h) => h.entity.name);

  it("reads without / not / no <plural> as exclusions", () => {
    expect(parseQuery("consume ignite without minions")).toEqual({ text: "consume ignite", exclude: ["minion"] });
    expect(parseQuery("curses but not marks")).toEqual({ text: "curses", exclude: ["mark"] });
    expect(parseQuery("consume ignite no attacks")).toEqual({ text: "consume ignite", exclude: ["attack"] });
    expect(parseQuery("skills with no cooldown")).toEqual({ text: "skills with no cooldown", exclude: [] }); // asks for something
    expect(parseQuery("not moving")).toEqual({ text: "not moving", exclude: [] });
    expect(names("consume ignite without minions")).not.toContain("Flame Pillar");
    expect(names("consume ignite without minions").slice(0, 2).sort()).toEqual(["Elemental Sundering", "His Winnowing Flame"]);
  });

  it("knows abbreviations, US spelling and player verbs", () => {
    expect(names("es recharge")[0]).toBe("Convalescence");
    expect(names("armor break")[0]).toBe("Armour Break");
    expect(names("use up frenzy charges")[0]).toBe("Barrage");
    expect(names("spend ignite").slice(0, 3).sort()).toEqual(["Elemental Sundering", "Flame Pillar", "His Winnowing Flame"]);
  });

  it("corrects a typo against the words in the data", () => {
    expect(names("consume iginte").slice(0, 3).sort()).toEqual(["Elemental Sundering", "Flame Pillar", "His Winnowing Flame"]);
    expect(names("cosnume ignite").slice(0, 3).sort()).toEqual(["Elemental Sundering", "Flame Pillar", "His Winnowing Flame"]);
  });

  it("does not need generic words in the sentence", () => {
    for (const q of ["is there anything that consumes ignite on enemies", "more ways to consume ignite", "effects that consume ignite"]) {
      expect(names(q).slice(0, 3).sort(), q).toEqual(["Elemental Sundering", "Flame Pillar", "His Winnowing Flame"]);
    }
    expect(names("curse effect")).toEqual(names("effect curse")); // "effect" is still a word of its own
  });

  it("puts the named kind and gem tag first", () => {
    // Semantic mode, with the passive closer in meaning (0.65) than the skill (0.3), as on the live data.
    const vectors = new Int8Array(entities.flatMap((e) => (e.name === "Warcry Speed" ? [83, 96] : [40, 120])));
    const hits = search(buildIndex(data, vectors), { query: "warcry skills", filters: emptyFilters(), queryVector: [1, 0] }).hits.map((h) => h.entity.name);
    expect(hits[0]).toBe("Infernal Cry");
    expect(names("spear skills")[0]).toBe("Elemental Sundering");
  });

  it("counts four or five words only when they sit side by side", () => {
    expect(names("physical damage converted to cold")[0]).toBe("Ice Shot");
  });

  it("never cuts an entry that holds every word, even behind an exact name match", () => {
    const many = [entity({ name: "Ignite" }), ...Array.from({ length: 30 }, (_, n) => entity({ name: `Burner ${n}`, id: `burner-${n}`, text: "Chance to Ignite enemies." }))];
    const vecs = new Int8Array([127, 0, ...Array.from({ length: 30 }, () => [0, 127]).flat()]);
    const res = search(buildIndex({ ...dataset, entities: many }, vecs), { query: "ignite", filters: emptyFilters(), queryVector: [1, 0] });
    expect(res.hits[0].entity.name).toBe("Ignite");
    expect(res.total).toBe(31);
  });

  it("stems -y like -ies", () => {
    expect([stem("enemy"), stem("enemies"), stem("warcry"), stem("warcries")]).toEqual(["enem", "enem", "warcr", "warcr"]);
  });
});

describe("what an entry does", () => {
  const entities = [
    entity({ name: "Shock Duration", kind: "passive", stats: ["25% increased Shock Duration"] }),
    entity({ name: "Shock Effect", kind: "passive", stats: ["15% increased Shock Effect"] }),
    entity({ name: "Lightning Arrow", text: "Fire an arrow that Shocks enemies." }),
    entity({ name: "Conduction", kind: "support", stats: ["Supported Skills have 30% chance to Shock"] }),
    entity({ name: "Frenzy Charge Duration", kind: "passive", stats: ["20% increased Frenzy Charge Duration"] }),
    entity({ name: "Combat Frenzy", kind: "spirit", text: "While active, grants a Frenzy Charge when you Freeze an enemy." }),
    entity({ name: "Barrage", text: "Consumes your Frenzy Charges on use to add additional repeats." }),
    entity({ name: "Damage", kind: "passive", stats: ["10% increased Damage"] }),
    entity({ name: "Chaos Conduit", kind: "notable", stats: ["Gain 10% of Damage as Extra Chaos Damage"] }),
  ];
  const idx = buildIndex({ ...dataset, entities }, null);
  const names = (query: string) => search(idx, { query, filters: emptyFilters() }).hits.map((h) => h.entity.name);

  it("puts entries that inflict an ailment above entries named after it", () => {
    for (const q of ["inflict shock", "how do i apply shock", "what causes shock"]) {
      expect(names(q).slice(0, 2).sort(), q).toEqual(["Conduction", "Lightning Arrow"]);
    }
  });

  it("tells gaining from consuming and from merely mentioning", () => {
    expect(names("how do i get frenzy charges")[0]).toBe("Combat Frenzy");
    expect(names("what gives me frenzy charges")[0]).toBe("Combat Frenzy");
    expect(names("use up frenzy charges")[0]).toBe("Barrage");
  });

  it("leaves stat questions alone", () => {
    expect(names("get more damage")[0]).toBe("Damage"); // not the entry that "Gains ... Damage as Extra Chaos"
  });
});

describe("what grants a charge, however the player words it", () => {
  const entities = [
    entity({ name: "The Frenzied Bear", kind: "notable", stats: ["25% increased Damage if you've consumed a Frenzy Charge in the past 8 seconds"] }),
    entity({ name: "Frenzy Charge Duration", kind: "passive", stats: ["20% increased Frenzy Charge Duration"] }),
    entity({ name: "Eviscerate", text: "Consumes your Frenzy Charges to teleport to enemies around you and Strike them.", stats: ["Requires 1 Frenzy Charge to use this Skill"] }),
    entity({ name: "Solaris' Wrath", kind: "notable", stats: ["Skills that have consumed a Frenzy Charge Gain 15% of Damage as Extra Fire Damage"] }),
    entity({ name: "Charge Regulation", text: "Consume your Charges to gain a Buff." }),
    entity({ name: "Combat Frenzy", text: "While active, grants you a Frenzy Charge when you Freeze, Electrocute or Pin an enemy." }),
    entity({ name: "Cull The Weak", text: "Each enemy killed by this strike grants a Frenzy Charge.", stats: ["Rare monsters grant 2 Frenzy Charges on kill"] }),
    entity({ name: "Frenzied Slicing", kind: "support", text: "When Supported Skills Dismember a target, you gain a Frenzy Charge." }),
    entity({ name: "Power Siphon", text: "Fire a bolt that grants a Power Charge if it Culls an enemy." }),
    entity({ name: "Charged Staff", text: "Consume all Power Charges to charge your Quarterstaff with electricity." }),
    entity({ name: "Boneshatter", text: "Stunning an enemy with this skill grants an Endurance Charge." }),
    entity({ name: "Perpetual Charge", kind: "support", stats: ["Supported Skills have 35% chance to not consume Endurance Charges"] }),
    entity({ name: "Armour and Evasion", kind: "ascendancy", ascendancy: "Knight", className: "Duelist", stats: ["15% increased Armour and Evasion Rating"] }),
  ];
  // Scored the way the site scores (keyword part capped, as with embeddings), with every similarity at zero.
  const idx = buildIndex({ ...dataset, entities }, new Int8Array(entities.length * dataset.dims));
  const run = (query: string) => search(idx, { query, filters: emptyFilters(), queryVector: [0, 0] });
  const names = (query: string) => run(query).hits.map((h) => h.entity.name);
  const generators = ["Combat Frenzy", "Cull The Weak", "Frenzied Slicing"];

  it("reads \"frenzied charge\" as Frenzy Charge", () => {
    expect(stem("frenzied")).toBe(stem("frenzy"));
    expect(stem("applied")).toBe(stem("apply"));
    for (const q of ["give frenzied charge", "skills that give frenzied charge", "skills that gives frenzied charges", "what generates frenzied charges"]) {
      expect(names(q).slice(0, 3).sort(), q).toEqual(generators);
    }
  });

  it("puts what grants the charge above what spends it", () => {
    for (const q of ["skills that generate frenzy charges", "gain frenzy charges", "frenzy charge generation", "frenzy charge generator", "build up frenzy charges", "what provides frenzy charges"]) {
      expect(names(q).slice(0, 3).sort(), q).toEqual(generators);
    }
    expect(names("skills that generate power charges")[0]).toBe("Power Siphon");
    expect(names("gives endurance charge")[0]).toBe("Boneshatter");
    expect(names("skills that use frenzy charges")[0]).toBe("Eviscerate");
  });

  it("does not call a payoff for spending a charge a way to gain one", () => {
    const top = names("gain frenzy charges");
    expect(top.indexOf("Solaris' Wrath")).toBeGreaterThan(2);
  });

  it("does not need the class a query is asked for", () => {
    for (const q of ["frenzy charge generation duelist", "how to get frenzy charges as a duelist", "skills that give frenzied charge for my duelist"]) {
      expect(names(q).slice(0, 3).sort(), q).toEqual(generators);
    }
    expect(run("frenzy charge generation duelist").literal).toBeGreaterThanOrEqual(3);
  });

  it("puts the entry that meets a condition first, then the others that do it", () => {
    const top = names("gain frenzy charges on kill");
    expect(top[0]).toBe("Cull The Weak");
    expect(top.slice(0, 3).sort()).toEqual(generators);
  });
});

describe("1.0 wording", () => {
  const entities = [
    // "targets" where older text said "enemies"
    entity({ name: "Glacial Lance", text: "Fire a lance of ice. Freezes targets it Hits." }),
    entity({ name: "Cold Comfort", kind: "notable", stats: ["10% increased Freeze Buildup", "Enemies in your Presence have 5% reduced Cold Resistance"] }),
    // bosses are "Unique"
    entity({ name: "Giantslayer", kind: "notable", stats: ["20% increased Damage against Unique Targets"] }),
    entity({ name: "Raw Power", kind: "passive", stats: ["10% increased Damage"] }),
    // Stealth and Shades
    entity({ name: "Shroud", text: "Cloak yourself in shadow, dash in the target direction and enter Stealth, creating a Shade at your previous location." }),
    entity({ name: "Clear Sight", kind: "notable", stats: ["Enemies cannot be invisible to you"] }),
    // irregular forms
    entity({ name: "Tornado Shot", text: "Arrows, thrown Spears and Crossbow bolts fired at the Tornado are sucked into it." }),
    entity({ name: "Spear Mastery", kind: "passive", stats: ["10% increased Damage with Spears", "Throwing range is not affected"] }),
    entity({ name: "Shatter Plate", kind: "notable", stats: ["25% increased Damage against enemies with Fully Broken Armour"] }),
    entity({ name: "Plated", kind: "passive", stats: ["15% increased Armour", "Break free of Pins 10% faster"] }),
    // one word for the player, one for the game
    entity({ name: "Soul Collector", kind: "ascendancy", stats: ["Gain 1 Killstreak per Power of slain enemies"] }),
    entity({ name: "Manifold Master", kind: "ascendancy", stats: ["Gain an additional Weapon Set"] }),
    entity({ name: "Blade of Night", text: "Cleave with your dagger. When Ambushing, dash to your target and Hit all enemies within a wide swathe." }),
  ];
  const idx = buildIndex({ ...dataset, entities }, null);
  const names = (query: string) => search(idx, { query, filters: emptyFilters() }).hits.map((h) => h.entity.name);

  it("reads enemies and targets as the same word", () => {
    expect(names("freeze enemies")[0]).toBe("Glacial Lance");
    expect(names("freeze targets")[0]).toBe("Glacial Lance");
    expect(names("freeze monsters")[0]).toBe("Glacial Lance");
  });

  it("knows bosses are Unique enemies", () => {
    expect(names("damage against bosses")[0]).toBe("Giantslayer");
    expect(names("boss damage")[0]).toBe("Giantslayer");
  });

  it("maps player words onto Stealth, Shades, Ambushing, Weapon Sets and Killstreak", () => {
    expect(names("how do i go invisible")[0]).toBe("Shroud");
    expect(names("leave a clone")[0]).toBe("Shroud");
    expect(names("sneak attack")[0]).toBe("Blade of Night");
    expect(names("weapon swap")[0]).toBe("Manifold Master");
    expect(names("kill streak")[0]).toBe("Soul Collector");
  });

  it("matches throw / thrown and break / broken", () => {
    expect(names("throw spears")[0]).toBe("Tornado Shot");
    expect(names("thrown spears")[0]).toBe("Tornado Shot");
    expect(names("armour break")[0]).toBe("Shatter Plate");
    expect(names("slay enemies")[0]).toBe("Soul Collector");
  });
});

describe("verbs and names, however they are worded", () => {
  const entities = [
    entity({ name: "Combat Frenzy", text: "While active, grants you a Frenzy Charge when you Freeze an enemy." }),
    entity({ name: "Blood Rage", text: "Gain a Frenzy Charge on kill." }),
    entity({ name: "Eviscerate", text: "Consumes your Frenzy Charges on use to add additional repeats." }),
    entity({ name: "Perpetual Motion", kind: "support", text: "Supported Skills have a chance to not consume Frenzy Charges." }),
    entity({ name: "Lingering Fury", kind: "passive", stats: ["20% increased Frenzy Charge Duration"] }),
    entity({ name: "Zealous Inquisition", kind: "ascendancy", ascendancy: "Witchhunter", className: "Mercenary", stats: ["Enemies you kill explode"] }),
    entity({ name: "Sanguimancy", kind: "ascendancy", ascendancy: "Blood Mage", className: "Witch", stats: ["Skills cost Life instead of Mana"] }),
    entity({ name: "Mana Siphon", text: "Recover Mana when you Hit a Cursed enemy." }),
    entity({ name: "Mana Mastery", kind: "passive", stats: ["12% increased maximum Mana"] }),
    entity({ name: "Hexblast", text: "Removes a Curse from the target to deal Chaos damage." }),
    entity({ name: "Curse Effect", kind: "passive", stats: ["10% increased Curse Magnitudes"] }),
    entity({ name: "Arc", text: "An arc of Lightning that Chains. Inflicts Shock on Hit." }),
    entity({ name: "Shock Duration", kind: "passive", stats: ["20% increased Shock Duration"] }),
    entity({ name: "Life Remnants", text: "While active, enemies you kill have a chance to spawn a Life Remnant." }),
    entity({ name: "Remnant Potency", kind: "passive", stats: ["Remnants have 10% increased effect"] }),
    entity({ name: "Shield Charge", text: "Charge at a target, causing Knockback and Stun buildup." }),
    entity({ name: "Stomp", text: "Stuns enemies around you." }),
    entity({ name: "Daze Mastery", kind: "passive", stats: ["Daze enemies on Hit", "8% increased Rage cost efficiency"] }),
    entity({ name: "Bow Shot", text: "Fire an arrow.", weapons: ["bow"], tags: ["attack"] }),
  ];
  const idx = buildIndex({ ...dataset, entities }, null);
  const names = (query: string) => search(idx, { query, filters: emptyFilters() }).hits.map((h) => h.entity.name);
  const givers = (query: string) => names(query).slice(0, 2).sort();

  it("treats an ascendancy name as who is asking, like a class name", () => {
    expect(givers("frenzy charge generation witchhunter")).toEqual(["Blood Rage", "Combat Frenzy"]);
    expect(givers("gain frenzy charges blood mage")).toEqual(["Blood Rage", "Combat Frenzy"]);
    // On its own the name is still a search for that ascendancy.
    expect(names("witchhunter")[0]).toBe("Zealous Inquisition");
  });

  it("reads verbs the game never writes", () => {
    expect(givers("skills giving frenzy charges")).toEqual(["Blood Rage", "Combat Frenzy"]);
    expect(givers("sources of frenzy charges")).toEqual(["Blood Rage", "Combat Frenzy"]);
    expect(givers("how to stack frenzy charges")).toEqual(["Blood Rage", "Combat Frenzy"]);
    expect(givers("farm frenzy charges")).toEqual(["Blood Rage", "Combat Frenzy"]);
    expect(names("what uses frenzy charges")[0]).toBe("Eviscerate");
    expect(names("regain mana")[0]).toBe("Mana Siphon");
    expect(names("get mana back")[0]).toBe("Mana Siphon");
    expect(names("strip curses")[0]).toBe("Hexblast");
    expect(names("clear curses")[0]).toBe("Hexblast");
    expect(names("proc shock")[0]).toBe("Arc");
    expect(names("put shock on enemies")[0]).toBe("Arc");
    expect(names("give enemies shock")[0]).toBe("Arc");
    expect(names("spawn remnants")[0]).toBe("Life Remnants");
  });

  it("keeps a sometimes-verb a plain word when nothing does it", () => {
    // Nothing consumes a bow: "use" is not "consume" here.
    expect(names("what can i use with a bow")[0]).toBe("Bow Shot");
  });

  it("finds the base word from forms the suffix rule cannot cut", () => {
    expect(names("stunning enemies").slice(0, 2).sort()).toEqual(["Shield Charge", "Stomp"]);
    expect(names("dazing enemies")[0]).toBe("Daze Mastery");
    expect(names("raging")).toContain("Daze Mastery");
  });
});

describe("1.0 effects", () => {
  it("calls a named Debuff a debuff, but not debuffs on the player", () => {
    expect(effectsForText("Inflicts the Engulfed in Darkness Debuff")).toContain("debuff");
    expect(effectsForText("Parried Debuff makes targets take more damage")).toContain("debuff");
    expect(effectsForText("20% reduced Potency of Debuffs on you")).not.toContain("debuff");
  });
});
