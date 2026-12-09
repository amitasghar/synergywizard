// Pixel boss drawn from its seed and traits, so each day looks different and the look hints at the fight:
// wings = Skyborne, armour plates = Iron Hide, spiderlings = Brood Mother, afterimage = Blinker,
// big fists = Hits Like a Truck, steam and red eyes = Enrage. Colour = what it's immune to.
import { rng, type Boss, type Element } from "./boss.ts";

export const GRID_W = 22;
export const GRID_H = 18;

export interface Px {
  x: number;
  y: number;
  c: string;
  /** Afterimage pixels are drawn faint. */
  ghost?: boolean;
}

const PALETTES: Record<Element, [string, string][]> = {
  fire: [["#ff6a00", "#a83200"], ["#ff3b3b", "#8c0000"], ["#ffae00", "#b35900"]],
  cold: [["#7fdcff", "#2b7fa8"], ["#d8f6ff", "#5aa0c8"], ["#4d8cff", "#1a3f99"]],
  lightning: [["#ffe600", "#a89500"], ["#fff27a", "#b0a000"], ["#9bf0ff", "#2a8fa8"]],
  chaos: [["#b44dff", "#5a1a8c"], ["#5cff7a", "#1f7a33"], ["#ff4dc4", "#80105c"]],
  physical: [["#c0c0c0", "#606060"], ["#c8a27a", "#6b4a2a"], ["#9aa88a", "#4d5a3d"]],
};

export function spritePixels(boss: Boss): Px[] {
  const r = rng(boss.seed);
  const [main, dark] = PALETTES[boss.immune][Math.floor(r() * 3)];
  const has = (t: Boss["traits"][number]) => boss.traits.includes(t);
  const cx = GRID_W / 2; // body is mirrored around this line
  const half = 3 + Math.floor(r() * 4); // 3–6 pixels each side
  const top = 3 + Math.floor(r() * 3);
  const bottom = 13 + Math.floor(r() * 2);
  const shape = Math.floor(r() * 3); // 0 round, 1 pear, 2 boxy
  const grid = new Map<string, Px>();
  const put = (x: number, y: number, c: string, ghost = false) => {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return;
    grid.set(`${x},${y}`, { x, y, c, ghost });
  };
  const mirror = (dx: number, y: number, c: string) => {
    put(cx - 1 - dx, y, c);
    put(cx + dx, y, c);
  };

  // Body: a solid core with a ragged, seeded edge.
  for (let y = top; y <= bottom; y++) {
    const t = (y - top) / (bottom - top);
    let w = shape === 0 ? half * Math.sin(Math.PI * Math.min(0.95, 0.15 + t)) + 1 : shape === 1 ? half * (0.55 + 0.5 * t) : half;
    w = Math.max(2, Math.round(w + (r() < 0.3 ? 1 : 0)));
    for (let dx = 0; dx < w; dx++) mirror(dx, y, dx === w - 1 || r() < 0.12 ? dark : main);
  }
  // Legs or a tail.
  const legs = r() < 0.6;
  for (let y = bottom + 1; y < Math.min(GRID_H, bottom + 3); y++) {
    if (legs) mirror(Math.max(1, half - 2), y, dark);
    else mirror(0, y, dark);
  }

  // Horns.
  if (r() < 0.65) {
    const hx = Math.max(1, half - 1 - Math.floor(r() * 2));
    mirror(hx, top - 1, "#fff");
    mirror(hx + (r() < 0.5 ? 1 : 0), top - 2, "#fff");
  }

  // Face: 1–3 eyes and a mouth.
  const eyeY = top + 2 + Math.floor(r() * 2);
  const eyeColor = has("enrage") ? "#ff0000" : r() < 0.5 ? "#ffe600" : "#e00000";
  const eyes = Math.floor(r() * 3) + 1;
  const drawEye = (x: number) => {
    put(x, eyeY, "#fff");
    put(x, eyeY + 1, eyeColor);
  };
  if (eyes !== 2) {
    // a big centre eye (and two more for 3)
    drawEye(cx - 1);
    drawEye(cx);
  }
  if (eyes >= 2) {
    const ex = Math.min(half - 1, 2);
    drawEye(cx - 1 - ex);
    drawEye(cx + ex);
  }
  const mouthY = eyeY + 3;
  const mouth = Math.floor(r() * 3);
  const mw = Math.min(half - 1, 2 + Math.floor(r() * 2));
  for (let dx = 0; dx < mw; dx++) mirror(dx, mouthY, mouth === 2 ? "#000" : dx % 2 ? "#fff" : "#000");
  if (mouth === 1) mirror(mw - 1, mouthY + 1, "#fff"); // fangs
  if (mouth === 2) mirror(0, mouthY + 1, "#ff6fa8"); // tongue

  // Traits.
  if (has("ironhide")) {
    for (let dx = 0; dx < half + 1; dx++) mirror(dx, top, "#8a8a8a");
    for (let y = top + 4; y <= bottom - 1; y += 3) mirror(half, y, "#d0d0d0");
  }
  if (has("skyborne")) {
    const wy = top + 1;
    // Bat wings: rising to a tip, with a scalloped lower edge.
    for (let i = 0; i < 6; i++) {
      for (let y = wy - i; y <= wy + 4 - (i % 2) - Math.floor(i / 2); y++) mirror(half + 1 + i, y, y === wy - i ? dark : "#3a2a4a");
    }
  }
  if (has("truck")) {
    const fy = top + 5 + Math.floor(r() * 2);
    for (let y = fy; y < fy + 3; y++) for (let dx = half + 1; dx < half + 4; dx++) mirror(dx, y, y === fy ? "#fff" : dark);
  }
  if (has("enrage")) {
    mirror(half - 1, top - 3, "#ffffff");
    mirror(half, top - 4, "#d0d0d0");
    put(cx + half - 2, top + 1, "#ff0000");
    put(cx + half - 3, top, "#ff0000");
  }
  if (has("swarm")) {
    for (const sx of [1, GRID_W - 4]) {
      const sy = GRID_H - 3;
      put(sx, sy, dark), put(sx + 1, sy, dark), put(sx + 2, sy, dark);
      put(sx + 1, sy - 1, main);
      put(sx, sy + 1, "#000"), put(sx + 2, sy + 1, "#000");
    }
  }
  const px = [...grid.values()];
  if (has("blink")) {
    // A faint copy two pixels to the left, drawn first so the real boss sits on top.
    return [...px.map((p) => ({ ...p, x: p.x - 2, ghost: true })), ...px];
  }
  return px;
}
