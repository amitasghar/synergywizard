import { describe, expect, it } from "vitest";
import { parseLua, pobPassiveEntities } from "./pobtree.ts";

const TREE = `return {
	classes={
		[1]={ name="Duelist", ascendancies={ [1]={ id="Knight", internalId="Duelist1", name="Knight" } } }
	},
	nodes={
		[1]={ name="Duelist", classStartIndex=1, stats={} },
		[2]={ name="Esteemed Mentor", ascendancyName="Knight", isNotable=true, stats={ [1]="Grants Skill: Summon Squire" } },
		[3]={ name="Shock Chance", stats={ [1]="15% increased chance to [Shock|Shocked]" } },
		[4]={ name="Shock Chance", stats={ [1]="15% increased chance to [Shock|Shocked]" } },
		[5]={ name="Iron Reflexes", isKeystone=true, stats={ [1]="Converts all Evasion Rating to Armour" }, reminderText={ [1]="(reminder)" } },
		[6]={ name="Jewel Socket", isJewelSocket=true, stats={ [1]="x" } },
		[7]={ name="[DNT] Test", stats={ [1]="y" } },
		[8]={ name="Empty", stats={} } -- comment
	}
}`;

describe("PoB tree", () => {
  it("parses Lua tables, strings, numbers, booleans and nil", () => {
    expect(parseLua(`return { a=1, b="x\\"y", c={ [1]=true, [2]=nil }, ["d e"]=-2.5 }`)).toEqual({ a: 1, b: 'x"y', c: { 1: true, 2: null }, "d e": -2.5 });
  });

  it("turns nodes into passive entities with the RePoE build's ids and kinds", () => {
    const ents = pobPassiveEntities(TREE);
    expect(ents.map((e) => [e.id, e.kind])).toEqual([
      ["ascendancy-knight-esteemed-mentor", "ascendancy"],
      ["passive-shock-chance", "passive"],
      ["keystone-iron-reflexes", "keystone"],
    ]);
    const [mentor, shock, iron] = ents;
    expect(mentor).toMatchObject({ ascendancy: "Knight", className: "Duelist", stats: ["Grants Skill: Summon Squire"] });
    expect(shock).toMatchObject({ stats: ["15% increased chance to Shocked"], count: 2 });
    expect(iron.text).toBe("(reminder)");
  });
});
