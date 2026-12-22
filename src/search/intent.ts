// What a query asks for, read into slots before anything is ranked:
//
//   kind    "supports …", "… uniques", "passive nodes that …"     → only that kind is listed
//   scope   "supports for charged slash", "skills for my squire"   → only what the game lets go with the thing named
//   class   "… duelist", "for my witchhunter"                      → no other class's ascendancy nodes
//   rest    whatever is left ("more single target damage")         → what the list is ranked by
//
// Every slot is recognised from the data (gem names, class names, the game's own support rules, the game's own word
// pairs), not from a list of game terms kept here, and every slot is a filter: an entry the slot rules out is not in
// the results, however well its words match. search.ts ranks what is left. scripts/search-probe.ts asks each slot for
// every skill gem, class and kind in the data, so a slot that stops working fails the gate.
import type { Entity, EntityKind } from "../data/types.ts";
import { userInQuery, type SkillUser } from "./users.ts";

// ---------------------------------------------------------------------------------------------------------------
// Supports that can go with a skill: the game's own rule.

/** The game's postfix type expression: "Attack Bow AND" is a bow attack; several values left over mean any of them. */
function typesMatch(expr: string[], types: Set<string>): boolean {
  const stack: boolean[] = [];
  for (const t of expr) {
    if (t === "AND" || t === "OR") {
      const b = stack.pop() ?? false;
      const a = stack.pop() ?? false;
      stack.push(t === "AND" ? a && b : a || b);
    } else if (t === "NOT") stack.push(!(stack.pop() ?? false));
    else stack.push(types.has(t));
  }
  return stack.some(Boolean);
}

const SUPPORTS_CLAUSE = /\bSupports ([^.,]*)/;
// The rule sometimes leaves the weapon out and only the text names it (Hyrri's Draw: "Supports Bow Attacks", rule "a
// projectile attack"). A skill made for a weapon carries a type that starts with the weapon's name: Bow, Spear,
// CrossbowSkill, ShieldSkill.
const CLAUSE_WEAPON = /\b(bow|crossbow|spear|shield)s?\b/g;

/** Weapons the support's own first sentence asks for: "Supports Bow or Spear Projectile Attacks" → bow, spear. */
export function supportWeapons(support: Entity): string[] {
  const clause = SUPPORTS_CLAUSE.exec(support.text)?.[1].toLowerCase() ?? "";
  return [...clause.matchAll(CLAUSE_WEAPON)].map((m) => m[1]);
}

const hasWeaponType = (types: string[], weapon: string) => types.some((t) => t.toLowerCase().startsWith(weapon));

/**
 * Can this support gem be socketed with this skill gem? Answered the way the game answers it: the skill's types against
 * the support's allowed and excluded types (both from the game files, see datagen/build.ts).
 * `null` when the data to tell is missing.
 */
export function canSupport(support: Entity, skill: Entity): boolean | null {
  if (support.kind !== "support") return false;
  // The game's own shortlist for this skill. It also covers minion gems: their supports apply to the minion's attacks,
  // whose types are not the gem's.
  if (skill.supports?.includes(support.name)) return true;
  const rule = support.supportRule;
  if (!rule || !skill.skillTypes?.length) return null;
  const weapons = supportWeapons(support);
  return skill.skillTypes.some((list) => {
    const types = new Set(list);
    if (rule.allow.length && !typesMatch(rule.allow, types)) return false;
    if (rule.exclude?.length && typesMatch(rule.exclude, types)) return false;
    return !weapons.length || weapons.some((w) => hasWeaponType(list, w));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The slots.

export interface Scope {
  /** "supports": supports that go with the skill named. "skills": skills the thing named can use. "target": the
   *  skill named is what the rest is for; supports that can't go with it are left out. */
  type: "supports" | "skills" | "target";
  source: Entity;
  /** The game's wording for the rule, when it has one ("Melee Attacks, Warcries and Marks"). */
  rule: string;
  allows: (e: Entity) => boolean;
  /** Entries the game itself suggests here: they lead when nothing else tells entries apart. */
  suggested?: Set<string>;
}

export interface Intent {
  /** Kinds the query asks for by name; nothing else is listed. Null when it names none. */
  kinds: EntityKind[] | null;
  scope: Scope | null;
  /** Classes and ascendancies named, as they are written in the data. */
  classes: { className: string; ascendancy?: string }[];
  /** The query without the words the scope used up: what to rank by. Empty = list everything the slots allow. */
  rest: string;
  /** All slots as one test. */
  allows: (e: Entity) => boolean;
}

/** What intent parsing needs from the index; built once in buildIndex. */
export interface IntentIndex {
  /** Skill gems by name, longest name first. `common`: the name is also an everyday game word ("Detonate", "Wither").
   *  `category`: it is also a gem tag ("Grenade"), so it may stand for every skill of that sort. */
  skills: { name: string; re: RegExp; entity: Entity; common: boolean; category: boolean }[];
  /** Class and ascendancy names, lower-cased → how the data writes them. */
  classes: Map<string, { className: string; ascendancy?: string }>;
  users: SkillUser[];
  /** Is this pair of words a term the game itself writes ("skill speed", "item rarity")? */
  isGameTerm: (pair: string) => boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const COMMON_NAME = 4;

export function buildIntentIndex(entities: Entity[], haystacks: string[], users: SkillUser[]): IntentIndex {
  const gemTags = new Set(entities.flatMap((e) => e.tags.map((t) => t.toLowerCase())));
  const skills = entities
    .filter((e) => (e.kind === "skill" || e.kind === "spirit") && e.name.length > 2)
    .map((entity) => {
      const name = entity.name.toLowerCase().replace(/’/g, "'");
      const re = new RegExp(`\\b${esc(name)}\\b`);
      return { name, re, entity, common: false, category: gemTags.has(name) };
    })
    .sort((a, b) => b.name.length - a.name.length);
  // Counted lazily: only names that turn up in a query are ever checked.
  const commonCache = new Map<string, boolean>();
  for (const s of skills)
    Object.defineProperty(s, "common", {
      get: () => {
        let v = commonCache.get(s.name);
        if (v === undefined) {
          let n = 0;
          for (let i = 0; i < haystacks.length && n < COMMON_NAME; i++) if (entities[i] !== s.entity && s.re.test(haystacks[i])) n++;
          commonCache.set(s.name, (v = n >= COMMON_NAME));
        }
        return v;
      },
    });
  const classes = new Map<string, { className: string; ascendancy?: string }>();
  for (const e of entities) {
    if (e.className) classes.set(e.className.toLowerCase(), { className: e.className });
    if (e.className && e.ascendancy) classes.set(e.ascendancy.toLowerCase(), { className: e.className, ascendancy: e.ascendancy });
  }
  const termCache = new Map<string, boolean>();
  const isGameTerm = (pair: string) => {
    let v = termCache.get(pair);
    if (v === undefined) {
      const re = new RegExp(`\\b${esc(pair)}`);
      let n = 0;
      for (let i = 0; i < haystacks.length && n < 3; i++) if (re.test(haystacks[i])) n++;
      termCache.set(pair, (v = n >= 3));
    }
    return v;
  };
  return { skills, classes, users, isGameTerm };
}

// A kind word → the kinds it names. A run of them is one request and the most specific word decides:
// "support gems" are supports, "ascendancy passive nodes" are ascendancy nodes, "unique items" are uniques.
const KIND_NOUNS: [RegExp, EntityKind[], number][] = [
  [/^supports?$/, ["support"], 6],
  [/^ascendanc(?:y|ies)$/, ["ascendancy"], 6],
  [/^keystones?$/, ["keystone"], 5],
  [/^notables?$/, ["notable"], 5],
  [/^uniques?$/, ["unique"], 5],
  [/^spirit$/, ["spirit"], 4],
  [/^(?:passives?|nodes?)$/, ["notable", "keystone", "passive"], 3],
  [/^items?$/, ["unique"], 3],
  [/^skills?$/, ["skill", "spirit"], 2],
  [/^gems?$/, ["skill", "spirit", "support"], 1],
];
// "skills" alone is not a kind: players call anything you can pick a skill, and the game calls the tree "passive
// skills" ("skills that give frenzy charges" is rightly answered by a notable). search.ts still lets skill gems lead.
// "skill gems" says gems, and "passive skills" says passives.
const LOOSE = /^skills?$/;
// Words in front of a kind word that still leave it the subject: "what supports …", "best fire skills …".
const LEAD_IN = /^(?:what|which|whats|any|all|some|best|good|great|top|the|show|me|list|find|give|are|is|there|do|does|can|i|need|want|looking|for|of)$/;
const ENEMY_BEFORE = /^(?:against|vs|versus|to|on|kill|kills|killing|rare|rares|hit|hitting|fighting|fight)$/;
// "spirit" only counts next to another kind word ("spirit gems"); alone it is the resource.
const NEEDS_COMPANY = /^spirit$/;
// Words that carry on a sentence. A kind word in front of any other word may be half of a game term instead.
const CONNECTORS = new Set(
  "that which who whose what to for with without from in on at of by and or but not i you my your me we it is are was be can could will would should do does did has have had if when while where like as than then so the a an any all only also just please pls plz thx thanks".split(" "),
);

/**
 * The kinds a query names as what it wants listed: "supports that …", "… uniques", "best support gems for …".
 * Not "skill speed", "item rarity", "passive skill points": there the kind word is half of a term the game writes.
 */
export function askedKinds(ii: IntentIndex, phrase: string): { kinds: EntityKind[]; words: [number, number][] } | null {
  const words = [...phrase.matchAll(/[a-z0-9'%+]+/g)].map((m) => ({ w: m[0], at: m.index!, end: m.index! + m[0].length }));
  const kindOf = (w: string) => KIND_NOUNS.find(([re]) => re.test(w));
  const kinds = new Set<EntityKind>();
  const spans: [number, number][] = [];
  for (let i = 0; i < words.length; i++) {
    if (!kindOf(words[i].w)) continue;
    const i0 = i;
    let j = i;
    while (j + 1 < words.length && kindOf(words[j + 1].w)) j++;
    const run = words.slice(i, j + 1);
    const next = words[j + 1]?.w;
    const prev = words[i - 1]?.w;
    i = j;
    if (run.length === 1 && (NEEDS_COMPANY.test(run[0].w) || LOOSE.test(run[0].w))) continue;
    const last = run[run.length - 1].w;
    // "skill effect duration", "item rarity", "support effect": a kind word in the singular in front of another word
    // describes that word. In the plural it can carry on ("supports go with …", "skills give …"), but only as the subject at the start, and
    // not when the game writes the pair as a term ("skills cost life").
    const leads = words.slice(0, i0).every((x) => LEAD_IN.test(x.w));
    if (next && !CONNECTORS.has(next) && (!/s$/.test(last) || !leads || ii.isGameTerm(`${last} ${next}`))) continue;
    // "damage against uniques", "rares and uniques": the enemy rarity, not the item.
    if (run.length === 1 && /^uniques?$/.test(last) && prev && (ENEMY_BEFORE.test(prev) || (/^(?:and|or)$/.test(prev) && /^rares?$/.test(words[i0 - 2]?.w ?? "")))) continue;
    // "level of all skills", "socketed gems": the kind word ends a game term and something else is being asked for.
    if (prev && run.length === 1 && /^(?:all|socketed|supported|triggered|other|linked|equipped)$/.test(prev)) continue;
    const best = Math.max(...run.map((r) => kindOf(r.w)![2]));
    for (const r of run) {
      const k = kindOf(r.w)!;
      if (k[2] === best) for (const kind of k[1]) kinds.add(kind);
    }
    spans.push([run[0].at, run[run.length - 1].end]);
  }
  return kinds.size ? { kinds: [...kinds], words: spans } : null;
}

// Words that say "for this skill" and nothing about what is wanted.
const LINK_BEFORE = /^(?:for|with|on|into|onto|alongside|supporting|support|boost(?:ing)?|buff(?:ing)?|improve|scal(?:e|ing))$/;
// "for my parry", "for druid arc": whose skill it is.
const WHOSE = /^(?:my|your|our)$/;
const OWNER = /^(?:my|a|an|the|your|our|this)$/;
// With the scope named, these words ask for nothing more: "what supports go with X", "best support gems for X".
const LINK_WORD = /\b(?:link(?:s|ed|ing)?|setup|sockets?|socketed)\b/g;
const FILLER = /\b(?:how|what|which|whats|can|could|should|would|i|you|we|to|do|does|is|are|there|any|some|all|put|equip|socket|link|links|linked|use|used|uses|using|good|best|great|top|strong|strongest|recommended|recommend|go|goes|going|work|works|working|well|pair|pairs|fit|fits|compatible|usable|that|in|on|with|for|my|me|the|a|an|and|of|it|please|list|show|find|need|want|get|build|setup|options?|choices?|ideas?|gems?|skills?|supports?)\b/g;

// Skills that act on your other skills or on the enemy for them, by the game's own gem tags. Any other skill gem does
// its own damage and has nothing to give the skill named.
const HELPER_TAGS = ["buff", "persistent", "aura", "herald", "curse", "mark", "warcry", "banner", "meta"];
const isOwnSkill = (e: Entity) => (e.kind === "skill" || e.kind === "spirit") && !e.tags.some((t) => HELPER_TAGS.includes(t));

/** Reads the slots out of a lower-cased query. */
export function parseIntent(ii: IntentIndex, phrase: string): Intent {
  const asked = askedKinds(ii, phrase);
  let kinds = asked?.kinds ?? null;
  let scope: Scope | null = null;
  let rest = phrase;

  // --- A skill gem named: longest name first, so "lightning arrow" is not "arc" or "lightning bolt".
  const named: { skill: IntentIndex["skills"][number]; at: number; end: number }[] = [];
  for (const skill of ii.skills) {
    const m = skill.re.exec(phrase);
    if (m && !named.some((n) => m.index < n.end && m.index + m[0].length > n.at)) named.push({ skill, at: m.index, end: m.index + m[0].length });
  }
  const outsideNames = (at: number, end: number) => !named.some((n) => at < n.end && end > n.at);

  // --- Who is asking: class and ascendancy names, unless the words belong to a skill's name ("assassin's mark").
  const classes: Intent["classes"] = [];
  const classSpans: [number, number][] = [];
  for (const [name, who] of ii.classes) {
    const m = new RegExp(`\\b${esc(name)}s?\\b`).exec(phrase);
    if (m && outsideNames(m.index, m.index + m[0].length)) {
      classes.push(who);
      classSpans.push([m.index, m.index + m[0].length]);
    }
  }

  // --- "skills for my squire": the thing named uses skills itself.
  const wantsSupports = !!kinds && kinds.length === 1 && kinds[0] === "support";
  const user = wantsSupports ? null : userInQuery(ii.users, phrase);
  if (user) {
    scope = { type: "skills", source: user.user.source, rule: user.user.rule, allows: user.user.allows };
    rest = user.rest;
    kinds = null;
  }

  // --- "supports for charged slash", "charged slash supports", "more damage for charged slash".
  if (!scope) {
    // "what should i link with fireball", "spark setup": players' words for the supports in a skill's sockets. They
    // only mean that next to a skill's name, so they are not kind words on their own. In the name ("Holyflame Link") they
    // are just the name.
    const linkWord = !kinds && [...phrase.matchAll(LINK_WORD)].some((m) => outsideNames(m.index!, m.index! + m[0].length));
    for (const n of named) {
      const e = n.skill.entity;
      if (!e.skillTypes?.length && !e.supports?.length) continue;
      // Is the name tied to the request ("for X", "for my duelist X", "X supports"), or just a word in it ("supports that detonate")?
      const lead = [...phrase.slice(0, n.at).matchAll(/\S+/g)].map((m) => ({ w: m[0], at: m.index!, end: m.index! + m[0].length }));
      let k = lead.length - 1;
      while (k >= 0 && classSpans.some(([x, y]) => lead[k].at >= x && lead[k].end <= y)) k--;
      if (k >= 0 && OWNER.test(lead[k].w)) k--;
      const linkedBefore = k >= 0 && LINK_BEFORE.test(lead[k].w);
      const after = phrase.slice(n.end);
      // "more damage for druid arc", "… for my parry": somebody's own X, and nothing after it. That is the skill, even
      // when the name is an everyday word too.
      const owned = linkedBefore && !n.skill.category && !/[a-z0-9]/.test(after) && lead.slice(k + 1).some((l) => WHOSE.test(l.w) || classSpans.some(([x, y]) => l.at >= x && l.end <= y));
      const linkedAfter = /^(?:'s)?\s+(?:supports?|support gems?|links?|setup|gems)\b/.test(after);
      const linked = linkedBefore || linkedAfter;
      // The slots' own words are used up: the name with the word that tied it on, the class, and the kind.
      const used: [number, number][] = [[linkedBefore ? lead[k].at : n.at, n.end + (after.startsWith("'s") ? 2 : 0)], ...classSpans, ...(asked?.words ?? [])];
      const blank = (text: string, spans: [number, number][]) => [...text].map((ch, at) => (spans.some(([a, b]) => at >= a && at < b) ? " " : ch)).join("").replace(/\s+/g, " ").trim();
      const nothingElse = !blank(phrase, used).replace(FILLER, " ").replace(/[^a-z]+/g, "");
      // Another kind's words stay in ("passives for X …"): that kind is still asked for.
      const without = blank(phrase, wantsSupports ? used : used.slice(0, 1 + classSpans.length));
      if (wantsSupports || (linkWord && linked)) {
        if (!linked && n.skill.common) continue;
        const suggested = new Set(e.supports ?? []);
        scope = { type: "supports", source: e, rule: "", allows: (x) => canSupport(x, e) === true, suggested };
        rest = wantsSupports ? without : without.replace(LINK_WORD, " ").replace(/\s+/g, " ").trim();
        kinds = null;
        break;
      }
      // No kind of its own, or another kind ("passives for charged slash"): the skill is what the rest is for.
      if (!linkedBefore || (n.skill.common && !owned)) continue;
      if (nothingElse) continue;
      scope = { type: "target", source: e, rule: "", allows: (x) => (x.kind === "support" ? canSupport(x, e) !== false : !isOwnSkill(x) || x === e), suggested: new Set(e.supports ?? []) };
      rest = without;
      break;
    }
  }

  if (scope) {
    // Nothing but filler left ("what supports go with X"): there is nothing to rank by.
    const bare = rest.replace(FILLER, " ").replace(/[^a-z]+/g, "");
    if (!bare) rest = "";
  }

  return withKinds({ scope, classes, rest }, kinds);
}

/** The intent with its kind slot set to `kinds` (null: any kind), and the test that goes with it. */
export function withKinds(intent: Pick<Intent, "scope" | "classes" | "rest">, kinds: EntityKind[] | null): Intent {
  const { scope, classes, rest } = intent;
  const allows = (e: Entity) => {
    if (kinds && !kinds.includes(e.kind)) return false;
    if (scope && !scope.allows(e)) return false;
    // Ascendancy nodes belong to one class: with a class named, the others' are out. Gems, uniques and the shared
    // tree are open to every class.
    if (classes.length && e.kind === "ascendancy" && e.className && !classes.some((c) => (c.ascendancy ? c.ascendancy === e.ascendancy : c.className === e.className))) return false;
    return true;
  };
  return { kinds, scope, classes, rest, allows };
}
