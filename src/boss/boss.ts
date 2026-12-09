// Daily Boss: a new made-up boss every day with a few traits. Players pick 4 skills that counter them;
// the fight is worked out from the skill data alone (damage types, tags, effects), so it is the same
// for everyone and survives patches (traits key off tags, not particular skills).
import type { Entity } from "../data/types.ts";

export type Element = "fire" | "cold" | "lightning" | "chaos" | "physical";
export type TraitId = "swarm" | "blink" | "ironhide" | "skyborne" | "truck" | "enrage";

export interface Trait {
  id: TraitId;
  name: string;
  icon: string;
  /** What it does to you if nothing counters it. */
  threat: string;
  /** What counters it, in player words. */
  counter: string;
  /** Log line when countered / not countered. */
  won: string;
  lost: string;
  counters: (e: Entity) => boolean;
  /** Search shortcut that surfaces counters. */
  hint: { label: string; query?: string; effect?: string };
}

const tag = (...t: string[]) => (e: Entity) => t.some((x) => e.tags.includes(x));
const effect = (...t: string[]) => (e: Entity) => t.some((x) => e.effects.includes(x));

/** Uncountered damage traits cut your damage by this much each. */
export const SOAK = 0.6;
/** Uncountered deadly traits: when you go down. */
export const TRUCK_DEATH = 20;
export const ENRAGE_AT = 30;
export const OUT_OF_FLASKS = 60;
export const BOSS_HP = 1000;
export const SKILL_DPS = 10;
export const LOADOUT = 4;
export const TRAITS_PER_BOSS = 4;

export const TRAITS: Record<TraitId, Trait> = {
  swarm: {
    id: "swarm", name: "Brood Mother", icon: "🕷️",
    threat: "Spawns swarms of adds that soak your hits (-40% damage).",
    counter: "Area skills", won: "clears the swarm", lost: "The swarm soaks your hits (-40% damage)",
    counters: tag("aoe", "nova", "chaining"), hint: { label: "area skills", query: "aoe" },
  },
  blink: {
    id: "blink", name: "Blinker", icon: "💨",
    threat: "Teleports around so you keep missing (-40% damage).",
    counter: "Crowd control: freeze, stun, slow", won: "pins it down", lost: "It keeps blinking away (-40% damage)",
    counters: effect("control"), hint: { label: "crowd control", effect: "control" },
  },
  ironhide: {
    id: "ironhide", name: "Iron Hide", icon: "🛡️",
    threat: "Thick armour shrugs off your hits (-40% damage).",
    counter: "Curses, exposure, armour break", won: "cracks its armour", lost: "Your hits bounce off its iron hide (-40% damage)",
    counters: effect("debuff"), hint: { label: "curses and debuffs", effect: "debuff" },
  },
  skyborne: {
    id: "skyborne", name: "Skyborne", icon: "🦇",
    threat: "Hovers out of reach of most hits (-40% damage).",
    counter: "Projectiles", won: "shoots it out of the sky", lost: "It hovers out of reach (-40% damage)",
    counters: tag("projectile", "chaining"), hint: { label: "projectiles", query: "projectile" },
  },
  truck: {
    id: "truck", name: "Hits Like a Truck", icon: "🚚",
    threat: `Kills you at ${TRUCK_DEATH}s unless you can take a hit.`,
    counter: "Defensive or recovery skills", won: "keeps you standing", lost: `A huge slam flattens you at 0:${TRUCK_DEATH}`,
    counters: effect("defense", "recovery"), hint: { label: "defence and healing", effect: "defense" },
  },
  enrage: {
    id: "enrage", name: "Enrage", icon: "😡",
    threat: `Enrages and kills you at ${ENRAGE_AT}s unless you can burst it.`,
    counter: "Burst: payoff, detonate or crit skills", won: "bursts through the enrage", lost: `It enrages and kills you at 0:${ENRAGE_AT}`,
    counters: (e) => tag("payoff", "detonator")(e) || effect("crit")(e), hint: { label: "burst skills", effect: "crit" },
  },
};
const TRAIT_IDS = Object.keys(TRAITS) as TraitId[];
const IMMUNE: Element[] = ["fire", "cold", "lightning", "chaos"];
const ELEMENTS: Element[] = ["fire", "cold", "lightning", "chaos", "physical"];

const EPITHET: Record<Element, string> = {
  fire: "the Emberborn",
  cold: "the Frostbound",
  lightning: "the Stormforged",
  chaos: "the Voidtouched",
  physical: "the Ironskin",
};
const NAME_A = ["Gloom", "Rot", "Grim", "Ash", "Bile", "Murk", "Dread", "Hollow", "Scorn", "Vex", "Gnash", "Mire", "Blight", "Sludge", "Thorn", "Wretch", "Grub", "Cinder", "Fester", "Snarl"];
const NAME_B = ["fang", "maw", "gut", "hide", "jaw", "claw", "horn", "spine", "tooth", "belly", "wing", "eye", "knuckle", "gob", "snout"];

export interface Boss {
  day: number;
  name: string;
  immune: Element;
  weak: Element;
  traits: TraitId[];
  /** Seed for the sprite. */
  seed: number;
}

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Boss #1 is launch day. Days follow the player's local calendar, like other daily games. */
export const EPOCH = [2026, 11, 9] as const; // 9 Dec 2026 (month is 0-based)

export function dayNumber(now: Date = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const start = Date.UTC(...EPOCH);
  return Math.max(1, Math.floor((today - start) / 86_400_000) + 1);
}

export function bossFor(day: number): Boss {
  const r = rng(day * 7919 + 17);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
  const immune = pick(IMMUNE);
  const weak = pick(ELEMENTS.filter((e) => e !== immune));
  const pool = [...TRAIT_IDS];
  const traits: TraitId[] = [];
  while (traits.length < TRAITS_PER_BOSS) traits.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  traits.sort((a, b) => TRAIT_IDS.indexOf(a) - TRAIT_IDS.indexOf(b));
  return { day, name: `${pick(NAME_A)}${pick(NAME_B)} ${EPITHET[immune]}`, immune, weak, traits, seed: Math.floor(r() * 2 ** 31) };
}

export const canFight = (e: Entity): boolean => e.kind === "skill" || e.kind === "spirit";

/** Damage multiplier of a skill against this boss: 0 if it only deals the immune type, 2 if only the weak one. */
export function multiplier(boss: Boss, e: Entity): number {
  if (!e.damage.length) return 0;
  const sum = e.damage.reduce((s, d) => s + (d === boss.immune ? 0 : d === boss.weak ? 2 : 1), 0);
  return sum / e.damage.length;
}

/** Short notes for a result card: what this skill does in today's fight. */
export function notes(boss: Boss, e: Entity): { text: string; good: boolean }[] {
  const out: { text: string; good: boolean }[] = [];
  for (const t of boss.traits) if (TRAITS[t].counters(e)) out.push({ text: `✓ ${TRAITS[t].name}`, good: true });
  if (!e.damage.length) out.push({ text: "no damage", good: false });
  else if (e.damage.includes(boss.weak)) out.push({ text: `×2 ${boss.weak}`, good: true });
  if (e.damage.includes(boss.immune)) out.push({ text: `immune to ${boss.immune}`, good: false });
  return out;
}

export interface LogLine {
  text: string;
  good: boolean;
}

export interface Fight {
  won: boolean;
  /** Seconds to kill, or when you went down. */
  time: number;
  /** Boss health left (0–100) when it ended. */
  bossLeft: number;
  countered: Record<TraitId, boolean>;
  crown: boolean;
  log: LogLine[];
}

export function fight(boss: Boss, skills: Entity[]): Fight {
  const log: LogLine[] = [];
  let dps = 0;
  for (const s of skills) {
    const m = multiplier(boss, s);
    dps += SKILL_DPS * m;
    if (!s.damage.length) log.push({ text: `${s.name} deals no damage, but it's here for the job.`, good: true });
    else if (m === 0) log.push({ text: `${s.name} does nothing: ${boss.name.split(" ")[0]} is immune to ${boss.immune}.`, good: false });
    else if (m >= 2) log.push({ text: `${s.name} hits its weak spot: ${boss.weak} does double damage.`, good: true });
    else if (m > 1) log.push({ text: `${s.name} partly hits its weak spot (${boss.weak}).`, good: true });
    else if (m < 1) log.push({ text: `${s.name} is half wasted on ${boss.immune}.`, good: false });
  }
  const countered = {} as Record<TraitId, boolean>;
  let deadline = OUT_OF_FLASKS;
  for (const id of boss.traits) {
    const t = TRAITS[id];
    const by = skills.find(t.counters);
    countered[id] = !!by;
    if (by) log.push({ text: `${t.icon} ${by.name} ${t.won}.`, good: true });
    else {
      log.push({ text: `${t.icon} ${t.lost}.`, good: false });
      if (id === "truck") deadline = Math.min(deadline, TRUCK_DEATH);
      else if (id === "enrage") deadline = Math.min(deadline, ENRAGE_AT);
      else dps *= SOAK;
    }
  }
  const killAt = dps > 0 ? BOSS_HP / dps : Infinity;
  const won = killAt <= deadline;
  const time = won ? Math.round(killAt * 10) / 10 : deadline;
  const bossLeft = won ? 0 : Math.max(1, Math.round(100 - (dps * deadline * 100) / BOSS_HP));
  const crown = won && boss.traits.every((t) => countered[t]);
  return { won, time, bossLeft, countered, crown, log };
}

/** The fastest possible kill today, so players have something to aim at. */
export function bestTime(boss: Boss, pool: Entity[]): number {
  // Group skills by which traits they counter; within a group only the hardest hitters matter.
  const groups = new Map<number, Entity[]>();
  for (const e of pool) {
    if (!canFight(e)) continue;
    const mask = boss.traits.reduce((m, t, i) => (TRAITS[t].counters(e) ? m | (1 << i) : m), 0);
    const g = groups.get(mask) ?? [];
    g.push(e);
    groups.set(mask, g);
  }
  // Same maths as fight(), on plain numbers: this runs ~600k times.
  const cand: [number, number][] = [];
  for (const [mask, g] of groups) {
    for (const e of g.sort((a, b) => multiplier(boss, b) - multiplier(boss, a)).slice(0, LOADOUT)) cand.push([mask, multiplier(boss, e)]);
  }
  const all = (1 << boss.traits.length) - 1;
  const cost = (mask: number): [number, number] => {
    let soak = 1;
    let deadline = OUT_OF_FLASKS;
    boss.traits.forEach((t, i) => {
      if (mask & (1 << i)) return;
      if (t === "truck") deadline = Math.min(deadline, TRUCK_DEATH);
      else if (t === "enrage") deadline = Math.min(deadline, ENRAGE_AT);
      else soak *= SOAK;
    });
    return [soak, deadline];
  };
  const costs = Array.from({ length: all + 1 }, (_, m) => cost(m));
  let best = Infinity;
  const n = cand.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) {
          const [soak, deadline] = costs[cand[a][0] | cand[b][0] | cand[c][0] | cand[d][0]];
          const dps = SKILL_DPS * (cand[a][1] + cand[b][1] + cand[c][1] + cand[d][1]) * soak;
          const t = dps > 0 ? BOSS_HP / dps : Infinity;
          if (t <= deadline && t < best) best = t;
        }
  return Math.round(best * 10) / 10;
}

export function formatTime(s: number): string {
  const whole = Math.floor(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}${s % 1 ? `.${Math.round((s % 1) * 10)}` : ""}`;
}

export function shareText(boss: Boss, f: Fight, url: string): string {
  const grid = boss.traits.map((t) => (f.countered[t] ? "🟩" : "🟥")).join("");
  const result = f.won ? `☠️ Killed in ${formatTime(f.time)}${f.crown ? " 👑" : ""}` : `💀 Died at ${formatTime(f.time)}, boss at ${f.bossLeft}%`;
  return `⚔️ Synergy Wizard Daily Boss #${boss.day}\n${boss.name}\n${grid} ${result}\n${url}`;
}
