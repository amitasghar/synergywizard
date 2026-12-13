// Passive tree from Path of Building PoE2's own data (MIT licence), used when RePoE's export is unusable.
// RePoE's 1.0.0.2.4 export shipped with every stat translation empty (repoe-fork/repoe-fork#83), which
// leaves passives with no text. PoB's tree.lua has each node's stats already written out in English.
import type { Entity } from "../src/data/types.ts";
import { passivesFrom, type PassiveNode } from "./build.ts";

/** PoB keeps one folder per tree version; bump this when PoB adds a newer one. */
export const POB_TREE_VERSION = "1_0";
const URL = `https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/TreeData/${POB_TREE_VERSION}/tree.lua`;

export async function fetchPobTree(): Promise<string> {
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`PoB tree ${res.status} for ${URL}`);
  return res.text();
}

type Lua = string | number | boolean | null | Lua[] | { [k: string]: Lua };

/** Parses a data-only Lua file (`return { ... }`): tables, strings, numbers, booleans and nil. */
export function parseLua(src: string): Lua {
  let i = 0;
  const ws = () => {
    for (;;) {
      while (/\s/.test(src[i] ?? "")) i++;
      if (!src.startsWith("--", i)) return;
      while (i < src.length && src[i] !== "\n") i++;
    }
  };
  const str = (): string => {
    const q = src[i++];
    let s = "";
    while (src[i] !== q) {
      if (i >= src.length) throw new Error("unterminated string");
      if (src[i] === "\\") {
        i++;
        const c = src[i++];
        s += c === "n" ? "\n" : c === "t" ? "\t" : c;
      } else s += src[i++];
    }
    i++;
    return s;
  };
  const value = (): Lua => {
    ws();
    const c = src[i];
    if (c === "{") {
      i++;
      const arr: Lua[] = [];
      const obj: Record<string, Lua> = {};
      let keyed = false;
      for (;;) {
        ws();
        if (src[i] === "}") {
          i++;
          break;
        }
        if (src[i] === "[") {
          i++;
          ws();
          const k = src[i] === '"' || src[i] === "'" ? str() : String(value());
          ws();
          i++; // ]
          ws();
          i++; // =
          obj[k] = value();
          keyed = true;
        } else {
          const m = /^[A-Za-z_]\w*\s*=(?!=)/.exec(src.slice(i, i + 80));
          if (m) {
            i += m[0].length;
            obj[m[0].replace(/\s*=$/, "")] = value();
            keyed = true;
          } else arr.push(value());
        }
        ws();
        if (src[i] === "," || src[i] === ";") i++;
      }
      if (!keyed) return arr;
      arr.forEach((v, n) => (obj[n + 1] = v));
      return obj;
    }
    if (c === '"' || c === "'") return str();
    const m = /^(-?\d+\.?\d*(?:e[-+]?\d+)?|true|false|nil|[A-Za-z_][\w.]*)/.exec(src.slice(i, i + 60));
    if (!m) throw new Error(`Lua parse error at ${i}: ${src.slice(i, i + 40)}`);
    i += m[0].length;
    return m[0] === "true" ? true : m[0] === "false" ? false : m[0] === "nil" ? null : /^-?\d/.test(m[0]) ? Number(m[0]) : m[0];
  };
  ws();
  if (src.startsWith("return", i)) i += 6;
  return value();
}

interface PobNode {
  name?: string;
  stats?: Record<string, string> | string[];
  reminderText?: Record<string, string> | string[];
  ascendancyName?: string;
  isKeystone?: boolean;
  isNotable?: boolean;
  isJewelSocket?: boolean;
  isAscendancyStart?: boolean;
  classStartIndex?: number;
}
interface PobTree {
  classes: Record<string, { name: string; ascendancies?: Record<string, { name: string; internalId?: string }> }>;
  nodes: Record<string, PobNode>;
}

const lines = (v: PobNode["stats"]): string[] =>
  Object.values(v ?? {})
    .flatMap((s) => String(s).split("\n"))
    .map((s) => s.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1").replace(/\^x[0-9A-Fa-f]{6}|\^\d/g, "").trim())
    .filter(Boolean);

/** PoB's tree.lua → passive entities, the same shape and ids as the RePoE build. */
export function pobPassiveEntities(treeLua: string): Entity[] {
  const tree = parseLua(treeLua) as unknown as PobTree;
  const classOf = new Map<string, string>();
  for (const c of Object.values(tree.classes ?? {})) for (const a of Object.values(c.ascendancies ?? {})) classOf.set(a.name, c.name);

  const nodes: PassiveNode[] = [];
  for (const n of Object.values(tree.nodes ?? {})) {
    if (!n.name || n.isJewelSocket || n.isAscendancyStart || n.classStartIndex !== undefined) continue;
    nodes.push({
      name: n.name,
      stats: lines(n.stats),
      reminder: lines(n.reminderText).join(" "),
      keystone: !!n.isKeystone,
      notable: !!n.isNotable,
      ascendancy: n.ascendancyName,
      className: n.ascendancyName ? classOf.get(n.ascendancyName) : undefined,
    });
  }
  return passivesFrom(nodes);
}
