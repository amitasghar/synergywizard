import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Dataset, Entity } from "../data/types.ts";
import { bestTime, bossFor, playable, canFight, dayNumber, fight, formatTime, multiplier, shareText, TRAITS, TRAITS_PER_BOSS, TRUCK_DEATH, type TraitId } from "./boss.ts";

const data = JSON.parse(readFileSync("public/data/poe2.json", "utf8")) as Dataset;
const pool = data.entities.filter(canFight);
const byName = (n: string) => pool.find((e) => e.name === n)!;

const skill = (over: Partial<Entity>): Entity => ({ id: "x", kind: "skill", name: "X", text: "", stats: [], tags: [], damage: [], weapons: [], effects: [], ...over });

describe("daily boss", () => {
  it("numbers days from launch, local calendar, never below 1", () => {
    expect(dayNumber(new Date(2026, 11, 9, 0, 5))).toBe(1);
    expect(dayNumber(new Date(2026, 11, 9, 23, 55))).toBe(1);
    expect(dayNumber(new Date(2026, 11, 10, 8))).toBe(2);
    expect(dayNumber(new Date(2027, 0, 9, 8))).toBe(32);
    expect(dayNumber(new Date(2026, 10, 1))).toBe(1);
  });

  it("gives everyone the same boss for a day, and different bosses on different days", () => {
    expect(bossFor(5)).toEqual(bossFor(5));
    const names = new Set(Array.from({ length: 30 }, (_, i) => bossFor(i + 1).name));
    expect(names.size).toBeGreaterThan(20);
    for (let d = 1; d < 200; d++) {
      const b = bossFor(d);
      expect(b.traits).toHaveLength(TRAITS_PER_BOSS);
      expect(new Set(b.traits).size).toBe(TRAITS_PER_BOSS);
      expect(b.weak).not.toBe(b.immune);
    }
  });

  it("scores damage types: immune 0, weak 2, mixed averaged", () => {
    const b = { ...bossFor(1), immune: "cold" as const, weak: "fire" as const };
    expect(multiplier(b, skill({ damage: ["cold"] }))).toBe(0);
    expect(multiplier(b, skill({ damage: ["fire"] }))).toBe(2);
    expect(multiplier(b, skill({ damage: ["fire", "cold"] }))).toBe(1);
    expect(multiplier(b, skill({ damage: [] }))).toBe(0);
  });

  it("uncountered deadly traits kill you; countering everything gives the crown", () => {
    const b = { ...bossFor(1), immune: "cold" as const, weak: "fire" as const, traits: ["swarm", "truck", "enrage"] as const, hp: 1000, soft: "none" };
    const plain = Array.from({ length: 4 }, () => skill({ damage: ["physical"] }));
    const lost = fight({ ...b, traits: [...b.traits] }, plain);
    expect(lost.won).toBe(false);
    expect(lost.time).toBe(TRUCK_DEATH);
    expect(lost.bossLeft).toBeGreaterThan(0);
    const team = [
      skill({ name: "A", damage: ["fire"], tags: ["aoe"] }),
      skill({ name: "B", damage: ["fire"], effects: ["defense"] }),
      skill({ name: "C", damage: ["fire"], tags: ["payoff"] }),
      skill({ name: "D", damage: ["fire"] }),
    ];
    const f = fight({ ...b, traits: [...b.traits] }, team);
    expect(f).toMatchObject({ won: true, crown: true, time: 12.5 });
    expect(shareText({ ...b, traits: [...b.traits] }, f, "https://synergywizard.com/?boss=1")).toContain("🟩🟩🟩 ☠️ Killed in 0:12.5 👑");
    // The crown also needs a time close to the day's best.
    expect(fight({ ...b, traits: [...b.traits] }, team, 8).crown).toBe(false);
  });

  it("a skill counters only one trait", () => {
    const b = { ...bossFor(1), immune: "cold" as const, weak: "fire" as const, traits: ["swarm", "skyborne"] as TraitId[], hp: 1000, soft: "none" };
    const both = skill({ name: "Both", damage: ["fire"], tags: ["aoe", "projectile"] });
    const plain = skill({ name: "Plain", damage: ["fire"] });
    const f = fight(b, [both, plain, plain, plain]);
    expect(Object.values(f.countered).filter(Boolean)).toHaveLength(1);
    const g = fight(b, [both, skill({ name: "Aoe", damage: ["fire"], tags: ["aoe"] }), plain, plain]);
    expect(g.countered).toEqual({ swarm: true, skyborne: true });
  });

  it("every trait has real counters in the data, including ones that deal damage", () => {
    for (const t of Object.values(TRAITS)) {
      expect(pool.filter(t.counters).length, t.id).toBeGreaterThan(8);
      expect(pool.filter((e) => t.counters(e) && e.damage.length).length, t.id).toBeGreaterThan(5);
    }
  });

  it("every boss for the first year can be beaten with the crown, and is not trivial", () => {
    const times: number[] = [];
    for (let d = 1; d <= 365; d++) {
      const b = playable(bossFor(d), pool);
      const best = bestTime(b, pool, true); // best time that also counters every trait
      expect(best, `boss ${d}`).toBeLessThan(Infinity);
      times.push(best);
    }
    // The best time changes from day to day, so shared results differ.
    expect(new Set(times).size).toBeGreaterThan(15);
  }, 60_000);

  it("formats times", () => {
    expect(formatTime(12.5)).toBe("0:12.5");
    expect(formatTime(20)).toBe("0:20");
  });

  it("finds a real skill's notes", () => {
    expect(byName("Fireball").damage).toContain("fire");
  });

  it("drops a trait nothing in the game counters, so the day stays winnable", () => {
    const b = bossFor(1);
    const stripped = pool.filter((e) => !TRAITS[b.traits[0]].counters(e));
    expect(playable(b, stripped).traits).toEqual(b.traits.slice(1));
    expect(playable(b, pool)).toBe(b);
  });
});
