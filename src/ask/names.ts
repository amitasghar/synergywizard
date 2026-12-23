import type { Entity } from "../data/types.ts";

/** Lower-cased name and entry id, longest name first. */
export type Names = [string, string][];
// Small passives and ascendancy nodes carry plain words as names ("Attack Damage", "Life Regeneration").
const KINDS = new Set(["skill", "spirit", "support", "unique", "keystone", "notable"]);
const plain = (s: string) => s.toLowerCase().replace(/’/g, "'");

export const nameList = (entities: Entity[]): Names =>
  entities
    .filter((e) => KINDS.has(e.kind) && e.name.length > 2)
    .map((e): [string, string] => [plain(e.name), e.id])
    .sort((a, b) => b[0].length - a[0].length || (a[1] < b[1] ? -1 : 1));

/** The entries whose names are in the question: what they do is needed to plan and to answer. The longest name wins
 *  where two overlap; `most` different names at most. */
export function namedIn(question: string, names: Names, most = 4): string[] {
  const q = plain(question);
  const taken: { name: string; at: number }[] = [];
  const ids: string[] = [];
  const letter = /[a-z0-9]/;
  for (const [name, id] of names) {
    if (taken.some((t) => t.name === name)) {
      ids.push(id);
      continue;
    }
    if (taken.length >= most) continue;
    for (let at = q.indexOf(name); at >= 0; at = q.indexOf(name, at + 1)) {
      const end = at + name.length;
      if (letter.test(q[at - 1] ?? "") || letter.test(q[end] ?? "") || taken.some((t) => at < t.at + t.name.length && end > t.at)) continue;
      taken.push({ name, at });
      ids.push(id);
      break;
    }
  }
  return ids;
}
