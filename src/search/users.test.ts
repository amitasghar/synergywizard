import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Dataset } from "../data/types.ts";
import { buildIndex, emptyFilters, search } from "./search.ts";
import { parseSkillTypes } from "./users.ts";

const dataset = JSON.parse(readFileSync("public/data/poe2.json", "utf8")) as Dataset;
const index = buildIndex(dataset, null);
const names = (q: string) => search(index, { query: q, filters: emptyFilters(), limit: 999 });

describe("skills for a skill user", () => {
  it("reads the game's skill-type wording", () => {
    expect(parseSkillTypes("Melee Attacks, Warcries and Marks")).toEqual([["melee", "attack"], ["warcry"], ["mark"]]);
    expect(parseSkillTypes("Non-Talisman Melee Martial Weapons")).toBeNull();
  });

  it.skipIf(!dataset.entities.some((e) => e.name === "Summon Squire"))("skills for my squire: melee attacks, warcries and marks, not the squire itself", () => {
    for (const q of ["skills for my squire", "what can my squire use", "squire skills", "skills for squire"]) {
      const r = names(q);
      expect(r.scope?.name, q).toBe("Summon Squire");
      const got = r.hits.map((h) => h.entity);
      expect(got.length, q).toBeGreaterThan(20);
      expect(got.some((e) => e.name === "Summon Squire"), q).toBe(false);
      for (const e of got) {
        expect(e.kind).toBe("skill");
        expect(e.attribute, `${e.name} is a gem`).toBeTruthy();
        expect(e.tags.some((t) => ["minion", "shapeshift", "totem"].includes(t)), e.name).toBe(false);
        expect((e.tags.includes("melee") && e.tags.includes("attack")) || e.tags.includes("warcry") || e.tags.includes("mark"), e.name).toBe(true);
        expect(e.weapons.some((w) => ["bow", "crossbow", "talisman"].includes(w)) && !e.weapons.some((w) => ["sword", "mace", "axe", "spear"].includes(w)), e.name).toBe(false);
      }
      expect(got.map((e) => e.name), q).toEqual(expect.arrayContaining(["Boneshatter", "Infernal Cry"]));
    }
  });

  it.skipIf(!dataset.entities.some((e) => e.name === "Summon Squire"))("keeps the rest of the query: fire skills for my squire", () => {
    const r = names("fire skills for my squire");
    expect(r.scope?.name).toBe("Summon Squire");
    expect(r.hits.slice(0, 5).some((h) => h.entity.tags.includes("fire"))).toBe(true);
  });

  it("a plain question about the squire stays a normal search", () => {
    expect(names("squire takes less damage").scope).toBeUndefined();
  });
});
