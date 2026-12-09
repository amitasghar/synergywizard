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
export const TRUCK_DEATH = 5;
export const OUT_OF_FLASKS = 60;
/** Tunable rules (kept in one object so the balance simulator can sweep them). */
export const RULES = {
  /** Boss health differs by day, so kill times do too. */
  hps: [800, 900, 1000, 1100, 1200] as number[],
  softSpots: ["attack", "spell", "melee", "projectile", "minion", "duration", "slam", "strike", "channelling", "nova", "trigger", "payoff"] as string[],
  /** A skill can counter only one trait per fight. */
  oneJob: true,
  /** Damage multiplier for skills with the boss's soft-spot tag (1 = rule off). */
  softBonus: 1.5,
  /** Crown needs every trait countered AND a kill within this factor of the day's best time (Infinity = any win). */
  crownWithin: 1.1,
};
export const SKILL_DPS = 10;
export const LOADOUT = 4;
export const TRAITS_PER_BOSS = 4;

export const TRAITS: Record<TraitId, Trait> = {
  swarm: {
    id: "swarm", name: "Endless Adds", icon: "🕷️",
    threat: "The screen fills with adds that soak your hits (-40% damage).",
    counter: "Area skills", won: "clears the adds", lost: "The adds soak your hits (-40% damage)",
    counters: tag("aoe", "nova", "chaining"), hint: { label: "area skills", query: "aoe" },
  },
  blink: {
    id: "blink", name: "Teleport Spam", icon: "💨",
    threat: "Teleports every two seconds, so you keep missing (-40% damage).",
    counter: "Crowd control: freeze, stun, slow", won: "pins it down", lost: "It teleports away mid-combo (-40% damage)",
    counters: effect("control"), hint: { label: "crowd control", effect: "control" },
  },
  ironhide: {
    id: "ironhide", name: "Armour Stacker", icon: "🛡️",
    threat: "Stacked so much armour your hits tickle (-40% damage).",
    counter: "Curses, exposure, armour break", won: "breaks its armour", lost: "Your hits bounce off the armour stack (-40% damage)",
    counters: effect("debuff"), hint: { label: "curses and debuffs", effect: "debuff" },
  },
  skyborne: {
    id: "skyborne", name: "Off-Screen Menace", icon: "🦇",
    threat: "Fights you from off-screen, out of reach (-40% damage).",
    counter: "Projectiles", won: "shoots it from across the screen", lost: "It stays off-screen and out of reach (-40% damage)",
    counters: tag("projectile", "chaining"), hint: { label: "projectiles", query: "projectile" },
  },
  truck: {
    id: "truck", name: "One-Shot Machine", icon: "🚚",
    threat: `Its opening slam kills you at 0:0${TRUCK_DEATH} unless you can take a hit.`,
    counter: "Defensive or recovery skills", won: "keeps you standing", lost: `Its opening slam flattens you at 0:0${TRUCK_DEATH}`,
    counters: effect("defense", "recovery"), hint: { label: "defence and healing", effect: "defense" },
  },
  enrage: {
    id: "enrage", name: "Phase Two", icon: "😡",
    threat: "At half health it starts phase two and heals up (-40% damage).",
    counter: "Burst: payoff, detonate or crit skills", won: "bursts it through phase two", lost: "Phase two: it heals right back up (-40% damage)",
    counters: (e) => tag("payoff", "detonator")(e) || effect("crit")(e), hint: { label: "burst skills", effect: "crit" },
  },
};
const TRAIT_IDS = Object.keys(TRAITS) as TraitId[];
const IMMUNE: Element[] = ["fire", "cold", "lightning", "chaos"];
const ELEMENTS: Element[] = ["fire", "cold", "lightning", "chaos", "physical"];

// PoE2-flavoured jokes about playing the game. Original names only: no real bosses.
const TITLES = [
  "Hoarder of Exalts", "Eater of Waystones", "Who Was Nerfed Last Patch", "the Unskippable", "Breaker of Trade Deals",
  "Lord of Desync", "Keeper of the Empty Flask", "Bane of Melee", "Herald of the Loading Screen", "the Twice-Rerolled",
  "Who Drops Only Wisdom Scrolls", "Scourge of Hardcore", "Enjoyer of On-Death Effects", "Collector of Vendor Trash",
  "the Price-Fixer", "Devourer of Portals", "Who Ignores Your Dodge Roll", "the Unbuffed", "Tyrant of the Ground Effect",
  "Who Lives in Your Stash Tab",
];
const LOOT = [
  "a stack of Scrolls of Wisdom", "one (1) Orb of Transmutation", "a rare belt with nothing useful on it",
  "a waystone one tier too low", "a unique you already have five of", "lots of tiny gold piles", "a broken flask",
  "an Exalted Orb! No wait, it's an Orb of Augmentation", "a magic ring with light radius", "absolutely nothing. Classic",
];
const TAUNTS = [
  "Death recap: unknown.", "You stood in the ground effect.", "Your flasks were empty.", "Desync took you.",
  "You dodge-rolled into it.", "It was an on-death effect.",
];
/** Soft spots: gem tags with plenty of damaging skills each. */
export type SoftSpot = string;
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
  hp: number;
  /** Skills with this tag deal extra damage today. */
  soft: SoftSpot;
  /** Joke drop when it dies, and a line when you die. */
  loot: string;
  taunt: string;
}

/** "Grimclaw" from "Grimclaw, Hoarder of Exalts". */
export const shortName = (b: Boss): string => b.name.split(",")[0];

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
  const base = `${pick(NAME_A)}${pick(NAME_B)}`;
  const seed = Math.floor(r() * 2 ** 31);
  // Drawn after the original fields, so names, elements, traits and sprites stay as they were.
  const hp = pick(RULES.hps);
  const soft = pick(RULES.softSpots);
  const name = `${base}, ${pick(TITLES)}`;
  return { day, name, immune, weak, traits, seed, hp, soft, loot: pick(LOOT), taunt: pick(TAUNTS) };
}

export const canFight = (e: Entity): boolean => e.kind === "skill" || e.kind === "spirit";

/** The boss as fought with this pool: a trait nothing in the game counters (say a patch removed every counter) is dropped, so the day stays winnable. */
export function playable(boss: Boss, pool: Entity[]): Boss {
  const traits = boss.traits.filter((t) => pool.some((e) => TRAITS[t].counters(e)));
  return traits.length === boss.traits.length ? boss : { ...boss, traits };
}

/** Damage multiplier of a skill against this boss: 0 if it only deals the immune type, 2 if only the weak one. */
export function multiplier(boss: Boss, e: Entity): number {
  if (!e.damage.length) return 0;
  const sum = e.damage.reduce((s, d) => s + (d === boss.immune ? 0 : d === boss.weak ? 2 : 1), 0);
  return (sum / e.damage.length) * (e.tags.includes(boss.soft) ? RULES.softBonus : 1);
}

/** Short notes for a result card: what this skill does in today's fight. */
export function notes(boss: Boss, e: Entity): { text: string; good: boolean }[] {
  const out: { text: string; good: boolean }[] = [];
  for (const t of boss.traits) if (TRAITS[t].counters(e)) out.push({ text: `✓ ${TRAITS[t].name}`, good: true });
  if (!e.damage.length) out.push({ text: "no damage", good: false });
  else if (e.damage.includes(boss.weak)) out.push({ text: `×2 ${boss.weak}`, good: true });
  if (e.damage.includes(boss.immune)) out.push({ text: `immune to ${boss.immune}`, good: false });
  if (e.damage.length && RULES.softBonus !== 1 && e.tags.includes(boss.soft)) out.push({ text: `+${Math.round((RULES.softBonus - 1) * 100)}% ${boss.soft}`, good: true });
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

/** What uncountered traits cost: damage factor and the second you go down. */
function cost(boss: Boss, covered: number): [soak: number, deadline: number] {
  let soak = 1;
  let deadline = OUT_OF_FLASKS;
  boss.traits.forEach((t, i) => {
    if (covered & (1 << i)) return;
    if (t === "truck") deadline = Math.min(deadline, TRUCK_DEATH);
    else soak *= SOAK;
  });
  return [soak, deadline];
}

/** Every way to hand out jobs: masks[i] = traits skill i could counter; result = sets of traits covered (one trait per skill). */
function coverages(masks: number[], n: number): number[] {
  if (!RULES.oneJob) return [masks.reduce((a, m) => a | m, 0)];
  let sets = new Set<number>([0]);
  for (const m of masks) {
    const next = new Set(sets);
    for (const s of sets) for (let i = 0; i < n; i++) if (m & (1 << i) && !(s & (1 << i))) next.add(s | (1 << i));
    sets = next;
  }
  return [...sets];
}

/** Rates one way of covering traits: bigger is better. Wins beat losses; then faster / more damage dealt. */
function outcome(boss: Boss, rawDps: number, covered: number): { won: boolean; killAt: number; deadline: number; dps: number; score: number } {
  const [soak, deadline] = cost(boss, covered);
  const dps = rawDps * soak;
  const killAt = dps > 0 ? boss.hp / dps : Infinity;
  const won = killAt <= deadline;
  return { won, killAt, deadline, dps, score: won ? 1e9 - killAt : dps * deadline };
}

/**
 * `par` is the day's best time (bestTime); pass it so the crown can ask for a near-perfect kill.
 */
export function fight(boss: Boss, skills: Entity[], par?: number): Fight {
  const log: LogLine[] = [];
  let raw = 0;
  for (const s of skills) {
    const m = multiplier(boss, s);
    const el = s.damage.length ? m / (s.tags.includes(boss.soft) ? RULES.softBonus : 1) : 0;
    raw += SKILL_DPS * m;
    const soft = m > 0 && RULES.softBonus !== 1 && s.tags.includes(boss.soft) ? ` It's ${boss.soft === "attack" ? "an" : "a"} ${boss.soft} skill: +${Math.round((RULES.softBonus - 1) * 100)}%.` : "";
    if (!s.damage.length) log.push({ text: `${s.name} deals no damage, but it's here for the job.`, good: true });
    else if (m === 0) log.push({ text: `${s.name} does nothing: ${shortName(boss)} is immune to ${boss.immune}.`, good: false });
    else if (el >= 2) log.push({ text: `${s.name} hits its weak spot: ${boss.weak} does double damage.${soft}`, good: true });
    else if (el > 1) log.push({ text: `${s.name} partly hits its weak spot (${boss.weak}).${soft}`, good: true });
    else if (el < 1) log.push({ text: `${s.name} is partly wasted on ${boss.immune}.${soft}`, good: false });
    else if (soft) log.push({ text: `${s.name}:${soft}`, good: true });
  }
  // Each skill does one job. Try every way of handing the jobs out and keep the one that works out best for the player.
  const n = boss.traits.length;
  const masks = skills.map((s) => boss.traits.reduce((m, t, i) => (TRAITS[t].counters(s) ? m | (1 << i) : m), 0));
  let covered = 0;
  let best = outcome(boss, raw, 0);
  for (const c of coverages(masks, n)) {
    const o = outcome(boss, raw, c);
    if (o.score > best.score || (o.score === best.score && bits(c) > bits(covered))) [best, covered] = [o, c];
  }
  // Who does what, for the log: first skill free for each covered trait (a full assignment exists by construction).
  const who = assign(masks, covered, n);
  const countered = {} as Record<TraitId, boolean>;
  boss.traits.forEach((id, i) => {
    const t = TRAITS[id];
    countered[id] = !!(covered & (1 << i));
    if (countered[id]) log.push({ text: `${t.icon} ${skills[who[i]].name} ${t.won}.`, good: true });
    else if (RULES.oneJob && masks.some((m) => m & (1 << i))) log.push({ text: `${t.icon} ${t.lost}. (A skill can only do one job.)`, good: false });
    else log.push({ text: `${t.icon} ${t.lost}.`, good: false });
  });
  const { won, killAt, deadline, dps } = best;
  const time = won ? Math.round(killAt * 10) / 10 : deadline;
  const bossLeft = won ? 0 : Math.max(1, Math.round(100 - (dps * deadline * 100) / boss.hp));
  const all = boss.traits.every((t) => countered[t]);
  const crown = won && all && (par === undefined || time <= Math.round(par * RULES.crownWithin * 10) / 10);
  return { won, time, bossLeft, countered, crown, log };
}

const bits = (m: number): number => { let c = 0; for (; m; m &= m - 1) c++; return c; };

/** Which skill (index) takes each covered trait; -1 for uncovered. */
function assign(masks: number[], covered: number, n: number): number[] {
  const who = Array<number>(n).fill(-1);
  const used = masks.map(() => false);
  const go = (i: number): boolean => {
    if (i === n) return true;
    if (!(covered & (1 << i))) return go(i + 1);
    for (let s = 0; s < masks.length; s++) {
      if (used[s] || !(masks[s] & (1 << i))) continue;
      if (!RULES.oneJob) { who[i] = s; return go(i + 1); }
      used[s] = true; who[i] = s;
      if (go(i + 1)) return true;
      used[s] = false; who[i] = -1;
    }
    return false;
  };
  go(0);
  return who;
}

/** The fastest possible kill today, so players have something to aim at. */
export function bestTime(boss: Boss, pool: Entity[], crownOnly = false): number {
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
  const nT = boss.traits.length;
  const costs = Array.from({ length: 1 << nT }, (_, m) => cost(boss, m));
  // Coverage depends only on the four masks: remember it.
  const memo = new Map<number, [number, number][]>();
  const options = (a: number, b: number, c: number, d: number): [number, number][] => {
    const key = a | (b << nT) | (c << (2 * nT)) | (d << (3 * nT));
    let o = memo.get(key);
    if (!o) memo.set(key, (o = coverages([a, b, c, d], nT).filter((m) => !crownOnly || m === (1 << nT) - 1).map((m) => costs[m])));
    return o;
  };
  let best = Infinity;
  const n = cand.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) {
          const raw = SKILL_DPS * (cand[a][1] + cand[b][1] + cand[c][1] + cand[d][1]);
          if (raw <= 0 || boss.hp / raw >= best) continue;
          for (const [soak, deadline] of options(cand[a][0], cand[b][0], cand[c][0], cand[d][0])) {
            const t = boss.hp / (raw * soak);
            if (t <= deadline && t < best) best = t;
          }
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
  const loot = f.won ? `\nLoot: ${boss.loot}` : "";
  return `⚔️ Synergy Wizard Daily Boss #${boss.day}\n${boss.name}\n${grid} ${result}${loot}\n${url}`;
}
