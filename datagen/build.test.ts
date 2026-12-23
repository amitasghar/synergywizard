import { describe, expect, it } from "vitest";
import { gemEntities, type RawData } from "./build.ts";

const gem = (name: string, gem_type: "active" | "support", skill: string, extra = {}) => ({
  base_item: { display_name: name, id: `Metadata/${name}`, release_state: "released" },
  gem_type,
  grants_skills: [skill],
  tags: [],
  ...extra,
});

describe("gemEntities", () => {
  it("keeps what the game checks when a support is socketed: the skill's types and the support's rule", () => {
    const data = {
      gems: {
        a: gem("Charged Slash", "active", "ChargedSlashPlayer"),
        b: gem("Charged Shots I", "support", "SupportChargedShotsPlayer", { support_text: "Supports Bow Attacks that Hit." }),
        c: gem("Efficiency I", "support", "SupportEfficiency", { support_text: "Supports any Skill." }),
      },
      skills: {
        ChargedSlashPlayer: { active_skill: { description: "Slash in front of you.", types: ["Attack", "Melee", "Strike"] } },
        SupportChargedShotsPlayer: { support_gem: { allowed_types: ["Attack", "Bow", "AND"], excluded_types: ["Channel"] } },
        SupportEfficiency: { support_gem: {} },
      },
    } as unknown as RawData;
    const byName = new Map(gemEntities(data).map((e) => [e.name, e]));
    expect(byName.get("Charged Slash")?.skillTypes).toEqual([["Attack", "Melee", "Strike"]]);
    expect(byName.get("Charged Slash")?.supportRule).toBeUndefined();
    expect(byName.get("Charged Shots I")?.supportRule).toEqual({ allow: ["Attack", "Bow", "AND"], exclude: ["Channel"] });
    expect(byName.get("Efficiency I")?.supportRule).toEqual({ allow: [] });
  });
  it("takes a skill's weapons from the game's own list, not its description", () => {
    const skill = (description: string, weapon_restrictions?: string[], types = ["Attack"]) => ({ active_skill: { description, types, weapon_restrictions } });
    const skills = {
      arrow: skill("Fire a charged arrow.", ["Bow"]),
      bell: skill("Grow the Bell on your staff.", ["Warstaff"]),
      slam: skill("Slam the ground.", ["One Hand Mace", "Two Hand Mace"]),
      any: skill("Hold your sword high.", ["One Hand Sword", "Two Hand Axe", "Claw", "Dagger", "Spear", "Flail"]),
      none: skill("Throw your spear."),
    };
    const gems = Object.fromEntries(Object.keys(skills).map((k) => [k, gem(k, "active", k)]));
    const weapons = Object.fromEntries(gemEntities({ gems, skills } as unknown as RawData).map((e) => [e.name, e.weapons]));
    expect(weapons).toEqual({ arrow: ["bow"], bell: ["quarterstaff"], slam: ["mace"], any: [], none: ["spear"] });
  });
});
