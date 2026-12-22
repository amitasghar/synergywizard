import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Dataset, Entity } from "../data/types.ts";
import { buildIndex, emptyFilters, rankText, search } from "./search.ts";
import { askedKinds, canSupport, parseIntent, supportWeapons } from "./intent.ts";

const dataset = JSON.parse(readFileSync("public/data/poe2.json", "utf8")) as Dataset;
const index = buildIndex(dataset, null);
const run = (q: string, extra = {}) => search(index, { query: q, filters: emptyFilters(), limit: 999, ...extra });
const byName = (name: string, kind?: string) => dataset.entities.find((e) => e.name === name && (!kind || e.kind === kind))!;
const read = (q: string) => parseIntent(index.intent, q.toLowerCase());
const kindsOf = (q: string) => askedKinds(index.intent, q.toLowerCase())?.kinds ?? null;
const hasRules = dataset.entities.some((e) => e.supportRule) && dataset.entities.some((e) => e.skillTypes);
const slash = byName("Charged Slash", "skill");

describe.skipIf(!hasRules)("which supports go with a skill: the game's own rule", () => {
  it("reads the game's postfix type rule", () => {
    const skill = (types: string[]): Entity => ({ ...slash, supports: [], skillTypes: [types] });
    const support = (allow: string[], exclude?: string[], text = "Supports Skills."): Entity => ({ ...byName("Charged Shots I"), text, supportRule: { allow, exclude } });
    expect(canSupport(support(["Attack", "Bow", "AND", "Hit", "AND"]), skill(["Attack", "Hit", "Bow"]))).toBe(true);
    expect(canSupport(support(["Attack", "Bow", "AND", "Hit", "AND"]), skill(["Attack", "Hit", "Melee"]))).toBe(false);
    // Several values left over: any of them.
    expect(canSupport(support(["Hit", "Spell", "DamageOverTime"]), skill(["Spell"]))).toBe(true);
    expect(canSupport(support([]), skill(["Anything"]))).toBe(true);
    expect(canSupport(support(["Attack"], ["Channel"]), skill(["Attack", "Channel"]))).toBe(false);
    expect(canSupport(support(["Cooldown", "SupportedByX", "NOT", "AND"]), skill(["Cooldown"]))).toBe(true);
    // The text names a weapon the rule leaves out.
    expect(canSupport(support(["Attack"], undefined, "Supports Bow Attacks, making them fire extra Projectiles."), skill(["Attack", "Melee"]))).toBe(false);
    expect(canSupport(support(["Attack"], undefined, "Supports Bow or Spear Projectile Attacks you use yourself."), skill(["Attack", "Spear"]))).toBe(true);
    // No rule in the data: not known.
    expect(canSupport({ ...byName("Charged Shots I"), supportRule: undefined }, skill(["Attack"]))).toBeNull();
  });

  it("a sword skill takes no bow, crossbow or spear supports", () => {
    const got = dataset.entities.filter((e) => canSupport(e, slash) === true);
    expect(got.length).toBeGreaterThan(100);
    for (const e of got) expect(supportWeapons(e), e.name).toEqual([]);
    const names = got.map((e) => e.name);
    for (const no of ["Charged Shots I", "Charged Shots II", "Hyrri's Draw", "Alignment III", "Fresh Clip", "Caltrops"]) expect(names, no).not.toContain(no);
    expect(names).toEqual(expect.arrayContaining(["Elemental Armament II", "Close Combat II", "Lightning Attunement"]));
  });

  it("agrees with the supports the game itself recommends for each skill", () => {
    // Checked on the rule alone, without the recommended list canSupport also accepts.
    let ok = 0, all = 0;
    for (const skill of dataset.entities) {
      if (!skill.skillTypes?.length || !skill.supports?.length || skill.skillTypes.some((t) => t.includes("Minion") || t.includes("CreatesMinion"))) continue;
      for (const name of skill.supports) {
        const support = byName(name, "support");
        if (!support?.supportRule) continue;
        all++;
        if (canSupport(support, { ...skill, supports: [] })) ok++;
      }
    }
    expect(all).toBeGreaterThan(3000);
    expect(ok / all).toBeGreaterThan(0.97);
  });
});

describe("the kind a query names", () => {
  it("is read from the words for a kind", () => {
    expect(kindsOf("supports that give frenzy charges")).toEqual(["support"]);
    expect(kindsOf("best support gems for bossing")).toEqual(["support"]);
    expect(kindsOf("fire damage uniques")).toEqual(["unique"]);
    expect(kindsOf("unique items with movement speed")).toEqual(["unique"]);
    expect(kindsOf("ascendancy nodes for minions")).toEqual(["ascendancy"]);
    expect(kindsOf("passive nodes with attack speed")).toEqual(["notable", "keystone", "passive"]);
    expect(kindsOf("keystones")).toEqual(["keystone"]);
    expect(kindsOf("skill gems that chain")).toEqual(["skill", "spirit"]);
    expect(kindsOf("what supports go with fireball")).toEqual(["support"]);
  });

  it("is not read from a kind word that is half of a term, or from 'skills'", () => {
    for (const q of ["skill speed", "increased skill effect duration", "item rarity", "passive skill points", "damage against uniques", "more damage to rares and uniques", "level of all skills", "socketed gems", "skills that give frenzy charges", "fire skills", "energy shield"])
      expect(kindsOf(q), q).toBeNull();
  });

  it("lists that kind only", () => {
    for (const [q, kinds] of [["supports that consume frenzy charges", ["support"]], ["uniques with fire damage", ["unique"]], ["attack speed passives", ["notable", "keystone", "passive"]]] as const) {
      const r = run(q);
      expect(r.kinds, q).toEqual(kinds);
      expect(r.hits.length, q).toBeGreaterThan(3);
      for (const h of r.hits) expect(kinds, `${q}: ${h.entity.name}`).toContain(h.entity.kind);
    }
  });

  it("can be lifted: anyKind lists the rest again", () => {
    const kinds = new Set(run("uniques with fire damage", { anyKind: true }).hits.map((h) => h.entity.kind));
    expect(kinds.size).toBeGreaterThan(1);
  });
});

describe("the class a query names", () => {
  it("leaves out every other class's ascendancy nodes", () => {
    for (const [q, cls] of [["more damage duelist", "Duelist"], ["attack speed for my monk", "Monk"], ["sorceress fire damage", "Sorceress"]] as const) {
      const nodes = run(q).hits.filter((h) => h.entity.kind === "ascendancy");
      for (const h of nodes) expect(h.entity.className, `${q}: ${h.entity.name}`).toBe(cls);
    }
  });

  it("an ascendancy name leaves only its own nodes", () => {
    const nodes = run("more damage witchhunter").hits.filter((h) => h.entity.kind === "ascendancy");
    for (const h of nodes) expect(h.entity.ascendancy, h.entity.name).toBe("Witchhunter");
    expect(read("blood mage life").classes).toEqual([{ className: "Witch", ascendancy: "Blood Mage" }]);
  });

  it("a class word inside a skill's name is the skill", () => {
    if (!byName("Assassin's Mark")) return;
    expect(read("supports for assassin's mark").classes).toEqual([]);
  });
});

describe.skipIf(!hasRules || !slash)("supports for a skill gem", () => {
  const compatible = (e: Entity) => e.kind === "support" && canSupport(e, slash) === true;

  it("lists the supports the game lets you socket with it, however it is asked", () => {
    for (const q of ["supports for charged slash", "best support gems for charged slash", "what supports go with charged slash", "charged slash supports", "good supports for my Charged Slash", "support gems for duelist charged slash", "charged slash support gems", "what should i link with charged slash", "charged slash links", "6 link for charged slash"]) {
      const r = run(q);
      expect(r.scope, q).toEqual({ type: "supports", name: "Charged Slash", rule: "" });
      expect(r.hits.length, q).toBeGreaterThan(100);
      for (const h of r.hits) expect(compatible(h.entity), `${q}: ${h.entity.name}`).toBe(true);
      // Nothing else to rank by: the game's own picks come first.
      expect(slash.supports, q).toContain(r.hits[0].entity.name);
      expect(rankText(index, q), q).toBe("");
    }
  });

  it("the player's search: support gems for more single target damage for duelist charged slash", () => {
    const q = "Support gems to give More single target damage for duelist charged slash";
    const r = run(q);
    expect(r.scope?.name).toBe("Charged Slash");
    expect(r.hits.length).toBeGreaterThan(10);
    for (const h of r.hits) expect(compatible(h.entity), h.entity.name).toBe(true);
    const names = r.hits.map((h) => h.entity.name);
    for (const no of ["Charged Shots I", "Charged Shots II", "Charged Mark", "Charged Slash", "Thornskin I"]) expect(names).not.toContain(no);
    // Ranked by what is left, with "more" read as the game's multiplier.
    expect(rankText(index, q)).toBe("to give more single target damage");
    for (const h of r.hits.slice(0, 5)) expect([h.entity.text, ...h.entity.stats].join(" "), h.entity.name).toMatch(/\bmore\b[^.]*\bdamage\b/i);
  });

  it("without the word 'supports' the skill is what the results are for", () => {
    const r = run("more single target damage for duelist charged slash");
    expect(r.scope).toEqual({ type: "target", name: "Charged Slash", rule: "" });
    for (const h of r.hits) {
      const e = h.entity;
      if (e.kind === "support") expect(compatible(e), e.name).toBe(true);
      if (e.kind === "ascendancy") expect(e.className, e.name).toBe("Duelist");
    }
    expect(r.hits.slice(0, 10).some((h) => h.entity.kind === "support")).toBe(true);
  });

  it("works for a bow skill too, and keeps bow supports there", () => {
    const arrow = byName("Lightning Arrow", "skill");
    if (!arrow) return;
    const names = run("supports for lightning arrow").hits.map((h) => h.entity.name);
    expect(names).toEqual(expect.arrayContaining(["Charged Shots I", "Hyrri's Draw"]));
    expect(names).not.toContain("Barbs I");
  });

  it("a skill name that is also an everyday word needs to be tied to the request", () => {
    if (!byName("Detonate", "skill")) return;
    expect(run("supports that detonate").scope).toBeUndefined();
    expect(run("supports for detonate").scope?.name).toBe("Detonate");
    expect(run("detonate supports").scope?.name).toBe("Detonate");
  });

  it("somebody's own skill is the skill, even when its name is an everyday word", () => {
    if (!byName("Arc", "skill") || !byName("Parry", "skill")) return;
    expect(run("more damage for druid arc").scope).toEqual({ type: "target", name: "Arc", rule: "" });
    expect(run("more damage for my parry").scope?.name).toBe("Parry");
    // Not tied to anyone, or a word in a longer thought: still just a word.
    for (const q of ["more damage for parry", "more block for my parry build", "druid arc", "life on parry for monk"]) expect(run(q).scope, q).toBeUndefined();
    // "Grenade" is one skill and also every grenade.
    if (byName("Grenade", "skill")) expect(run("more damage for mercenary grenade").scope).toBeUndefined();
  });

  it("a link in a skill's name does not ask for its links", () => {
    if (!byName("Holyflame Link", "skill")) return;
    expect(run("more damage for holyflame link").scope?.type).toBe("target");
    expect(run("what should i link with holyflame link").scope?.type).toBe("supports");
    // The same query reads the same every time.
    for (let i = 0; i < 3; i++) expect(run("what should i link with fireball").scope?.type).toBe("supports");
  });

  it("naming a skill without asking what goes with it is a normal search", () => {
    for (const q of ["charged slash", "skills like charged slash", "want to blink between nearby enemies", "linked skills", "how to scale charged slash"]) expect(run(q).scope, q).toBeUndefined();
  });

  it("another kind asked for the skill keeps that kind", () => {
    const r = run("passives with attack speed for charged slash");
    expect(r.scope?.type).toBe("target");
    expect(r.kinds).toEqual(["notable", "keystone", "passive"]);
    for (const h of r.hits) expect(["notable", "keystone", "passive"], h.entity.name).toContain(h.entity.kind);
  });

  it("supports for the squire are supports, skills for the squire are its skills", () => {
    expect(run("supports for squire").scope).toBeUndefined();
    if (byName("Summon Squire")) expect(run("skills for my squire").scope?.type).toBe("skills");
  });
});
