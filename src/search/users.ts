// "skills for my squire": some entries are things that use skills themselves, and their text says which
// ("Can only use Melee Attacks, Warcries and Marks", "Can only use Non-Talisman Melee Martial Weapons").
// Read those lines once, and when the query asks for skills *for* one of them, list the skills it can use.
import type { Entity } from "../data/types.ts";

export interface SkillUser {
  /** The entry whose text sets the rules, e.g. Summon Squire. */
  source: Entity;
  /** What the player calls it: "squire". */
  word: string;
  /** The game's own wording, shown back to the player. */
  rule: string;
  allows: (e: Entity) => boolean;
}

// Skill-type words in a "Can only use …" line → the gem tag they mean.
const TYPE_TAGS: [RegExp, string][] = [
  [/^attacks?$/, "attack"],
  [/^spells?$/, "spell"],
  [/^melee$/, "melee"],
  [/^warcr(?:y|ies)$/, "warcry"],
  [/^marks?$/, "mark"],
  [/^curses?$/, "curse"],
  [/^slams?$/, "slam"],
  [/^strikes?$/, "strike"],
  [/^projectiles?$/, "projectile"],
  [/^minions?$/, "minion"],
  [/^auras?$/, "aura"],
  [/^heralds?$/, "herald"],
  [/^totems?$/, "totem"],
];
const MELEE_MARTIAL = ["sword", "axe", "mace", "spear", "flail", "dagger", "claw", "quarterstaff", "unarmed"];
const RANGED = ["bow", "crossbow"];
// The skill makes something else do the work, or turns you into something: not one of the user's own attacks.
const NOT_OWN_ATTACK = ["minion", "shapeshift", "totem"];
const NAME_FILLER = /^(?:summon|raise|call|create)\s+/i;

/** Each "or" option of a skill-type line, as the tags it needs: "Melee Attacks, Warcries and Marks" → [[melee, attack], [warcry], [mark]]. */
export function parseSkillTypes(list: string): string[][] | null {
  const options = list.split(/,\s*|\s+(?:and|or)\s+/).map((part) =>
    part.toLowerCase().split(/\s+/).filter(Boolean).map((w) => TYPE_TAGS.find(([re]) => re.test(w))?.[1]),
  );
  if (!options.length || options.some((o) => !o.length || o.some((t) => !t))) return null;
  return options as string[][];
}

export function skillUsers(entities: Entity[]): SkillUser[] {
  const users: SkillUser[] = [];
  for (const source of entities) {
    let types: string[][] | null = null;
    let typeLine = "";
    let weapons: ((e: Entity) => boolean) | null = null;
    for (const stat of source.stats) {
      const m = /^Can only use (.+?)\.?$/i.exec(stat);
      if (!m) continue;
      const what = m[1];
      if (/\bweapons?\b/i.test(what)) {
        const melee = /\bmelee\b/i.test(what);
        const banned = [...what.toLowerCase().matchAll(/\bnon-(\w+)/g)].map((x) => x[1].replace(/s$/, ""));
        weapons = (e) =>
          !e.weapons.length ||
          e.weapons.some((w) => !banned.includes(w) && (!melee || MELEE_MARTIAL.includes(w)) && !(melee && RANGED.includes(w)));
      } else {
        types = parseSkillTypes(what);
        typeLine = what;
      }
    }
    if (!types) continue;
    const word = source.name.replace(NAME_FILLER, "").toLowerCase();
    const ok = types;
    users.push({
      source,
      word,
      rule: typeLine,
      // Only gems go in its sockets: skills from items or ascendancies have no attribute requirement.
      allows: (e) =>
        e.kind === "skill" &&
        !!e.attribute &&
        !NOT_OWN_ATTACK.some((t) => e.tags.includes(t)) &&
        ok.some((need) => need.every((t) => e.tags.includes(t))) && (!weapons || weapons(e)),
    });
  }
  return users;
}

/**
 * "skills for my squire", "what can my squire use", "squire skills": the user named, and the query with that part taken out.
 * Only when the query is about the user's skills, so "squire takes less damage" stays a normal search.
 */
export function userInQuery(users: SkillUser[], phrase: string): { user: SkillUser; rest: string } | null {
  for (const user of users) {
    const w = user.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const forUser = new RegExp(`\\b(?:for|on|with|in)\\s+(?:my|a|the|your|our)?\\s*${w}s?\\b`);
    const userUses = new RegExp(`\\b(?:my|a|the|your)?\\s*${w}s?\\s+(?:can\\s+)?(?:use|uses|equip|socket)\\b`);
    const userSkills = new RegExp(`\\b${w}(?:'s|s)?\\s+(?=skills?\\b|gems?\\b|attacks?\\b)`);
    for (const re of [forUser, userUses, userSkills]) {
      if (!re.test(phrase)) continue;
      // "skills for my squire" still needs the skill words gone, or "skills" searches for itself.
      const rest = phrase
        .replace(re, " ")
        .replace(/\b(?:what|which|can|could|i|to|give|put|equip|socket|use|uses|good|best|skills?|gems?)\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      return { user, rest };
    }
  }
  return null;
}
