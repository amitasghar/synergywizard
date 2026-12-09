import React, { useMemo } from "react";
import { rng, type Element } from "./boss.ts";

const BODY: Record<Element, [string, string]> = {
  fire: ["#ff6a00", "#a83200"],
  cold: ["#7fdcff", "#2b7fa8"],
  lightning: ["#ffe600", "#a89500"],
  chaos: ["#b44dff", "#5a1a8c"],
  physical: ["#c0c0c0", "#606060"],
};
const W = 12;
const H = 12;

/** A little pixel monster, mirrored left-right, drawn from the boss's seed so each day looks different. */
export function BossSprite({ seed, element, className }: { seed: number; element: Element; className?: string }): React.ReactElement {
  const cells = useMemo(() => {
    const r = rng(seed);
    const out: { x: number; y: number; c: string }[] = [];
    const [main, dark] = BODY[element];
    const half = W / 2;
    for (let y = 1; y < H; y++)
      for (let x = 0; x < half; x++) {
        // Denser towards the middle so it reads as one body, not noise.
        const centre = 1 - (half - 1 - x) / half;
        const p = y < 3 ? 0.25 * centre : y > 9 ? 0.45 : 0.35 + 0.55 * centre;
        if (r() < p) {
          const c = r() < 0.2 ? dark : main;
          out.push({ x, y, c }, { x: W - 1 - x, y, c });
        }
      }
    // Horns, eyes and teeth so it always has a face.
    if (r() < 0.7) {
      const hx = 1 + Math.floor(r() * 3);
      out.push({ x: hx, y: 0, c: "#fff" }, { x: W - 1 - hx, y: 0, c: "#fff" }, { x: hx, y: 1, c: dark }, { x: W - 1 - hx, y: 1, c: dark });
    }
    const filled = new Set(out.map((p) => `${p.x},${p.y}`));
    for (let y = 2; y < 10; y++) for (let x = 2; x < W - 2; x++) if (!filled.has(`${x},${y}`) && y >= 4 && y <= 7) out.push({ x, y, c: main });
    const ex = 3 + Math.floor(r() * 2);
    const ey = 4 + Math.floor(r() * 2);
    out.push({ x: ex, y: ey, c: "#fff" }, { x: W - 1 - ex, y: ey, c: "#fff" }, { x: ex, y: ey + 1, c: "#e00000" }, { x: W - 1 - ex, y: ey + 1, c: "#e00000" });
    for (let x = 4; x < W - 4; x++) out.push({ x, y: ey + 3, c: x % 2 ? "#fff" : "#000" });
    return out;
  }, [seed, element]);

  return (
    <svg className={className} viewBox={`-1 -1 ${W + 2} ${H + 2}`} width="112" height="112" shapeRendering="crispEdges" aria-hidden="true">
      {cells.map((p, i) => (
        <rect key={i} x={p.x} y={p.y} width="1" height="1" fill={p.c} />
      ))}
    </svg>
  );
}
