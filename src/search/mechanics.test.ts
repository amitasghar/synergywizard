import { describe, expect, it } from "vitest";
import { mechanicsOf, mechanicsOfLine, queryVerb } from "./mechanics.ts";

describe("mechanics", () => {
  it("reads verb and objects from a sentence", () => {
    const tags = mechanicsOfLine("Plunge your Spear into the ground to emit a pulse that Consumes Freeze, Shock and Ignite on a number of nearby enemies, Allies and Corpses.");
    expect(tags).toEqual(["consume:freeze", "consume:shock", "consume:ignite"]); // stops at "on": the Corpses are not consumed
    expect(mechanicsOfLine("Consumes a Fire Infusion if possible to also create Ignited Ground.")).toEqual(["consume:fire infusion", "create:ignited ground"]);
    expect(mechanicsOfLine("Gain 5 Rage on Melee Hit")).toEqual(["gain:rage"]);
  });

  it("reads the object in front of a participle or noun form", () => {
    expect(mechanicsOfLine("Frozen enemies hit by the final spike are dealt heavy damage but the Freeze is Consumed.")).toContain("consume:freeze");
    expect(mechanicsOfLine("20% increased Evasion Rating if you've consumed a Frenzy Charge Recently").some((t) => t.startsWith("consume:frenzy charge"))).toBe(true);
    expect(mechanicsOfLine("12% increased amount of Life Leeched")).toContain("recover:life");
  });

  it("reads ailments the game states as a verb or a chance", () => {
    expect(mechanicsOfLine("Fire an arrow that Shocks enemies.")).toEqual(["inflict:shocks"]);
    expect(mechanicsOfLine("25% chance to Poison on Hit")).toEqual(["inflict:poison"]);
    expect(mechanicsOfLine("40% increased Damage against Ignited enemies")).toEqual([]); // a payoff, not an applier
  });

  it("skips what the text denies", () => {
    expect(mechanicsOfLine("Cannot inflict Freeze, Shock or Ignite")).toEqual([]);
    expect(mechanicsOfLine("Supported Skills Consume Ignite on Hit, but cannot themselves inflict Ignite.")).toEqual(["consume:ignite"]);
  });

  it("leaves stat names alone", () => {
    expect(mechanicsOf("", ["15% increased Energy Shield Recharge Rate", "10% increased Shock Duration", "12% increased Mana Regeneration Rate"])).toEqual([]);
  });

  it("needs no list of game terms, so new mechanics are picked up from their text", () => {
    expect(mechanicsOfLine("Gain a Zephyr Charge when you Unravel an enemy")).toEqual(["gain:zephyr charge"]);
    expect(mechanicsOfLine("Consumes Gloom on Hit to create a Hollow Rift")).toEqual(["consume:gloom", "create:hollow rift"]);
  });

  it("finds the verb a query asks about", () => {
    expect(queryVerb("what gives me frenzy charges")).toBe("gain");
    expect(queryVerb("use up ignite")).toBe("consume");
    expect(queryVerb("get rid of curses")).toBe("remove");
    expect(queryVerb("how do i get back mana")).toBe("recover");
    expect(queryVerb("apply poison")).toBe("inflict");
    expect(queryVerb("freeze enemies")).toBeNull();
  });
});
