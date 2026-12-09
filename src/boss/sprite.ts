// Pixel boss drawn from its seed: one of several body types (golem, slime, serpent, spider, floating eye,
// brute, wraith, beetle), colour from what it's immune to, and ONE signature trait shown so the look hints at
// the fight without every boss growing the same wings. All original art.
import { rng, type Boss, type Element, type TraitId } from "./boss.ts";

export const GRID_W = 24;
export const GRID_H = 20;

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

export const BODIES = ["golem", "slime", "serpent", "spider", "eye", "brute", "wraith", "beetle"] as const;
export type Body = (typeof BODIES)[number];

/** Which body and signature trait a boss gets. */
export function looks(boss: Boss): { body: Body; signature: TraitId } {
  const r = rng(boss.seed ^ 0x5bd1e995);
  return { body: BODIES[Math.floor(r() * BODIES.length)], signature: boss.traits[Math.floor(r() * boss.traits.length)] };
}

const WHITE = "#fff";
const BLACK = "#000";

class Canvas {
  px = new Map<string, Px>();
  set(x: number, y: number, c: string): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return;
    this.px.set(`${x},${y}`, { x, y, c });
  }
  has(x: number, y: number): boolean {
    return this.px.has(`${x},${y}`);
  }
  /** Draw at x and mirrored across the centre line. */
  sym(x: number, y: number, c: string): void {
    this.set(x, y, c);
    this.set(GRID_W - 1 - x, y, c);
  }
  rect(x0: number, y0: number, w: number, h: number, c: string, mirror = false): void {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) (mirror ? this.sym(x, y, c) : this.set(x, y, c));
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: string): void {
    for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++)
      for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++)
        if (((x - cx) / (rx + 0.5)) ** 2 + ((y - cy) / (ry + 0.5)) ** 2 <= 1) this.set(x, y, c);
  }
  /** Shade the lower edge of body pixels, then a black outline around everything. */
  finish(main: string, dark: string): Px[] {
    const base = [...this.px.values()];
    for (const p of base) if (p.c === main && !this.has(p.x, p.y + 1)) p.c = dark;
    const outline = new Map<string, Px>();
    for (const p of base)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = p.x + dx;
        const y = p.y + dy;
        if (x >= 0 && y >= 0 && x < GRID_W && y < GRID_H && !this.has(x, y)) outline.set(`${x},${y}`, { x, y, c: BLACK });
      }
    return [...outline.values(), ...base];
  }
}

const C = GRID_W / 2 - 0.5; // centre line

export function spritePixels(boss: Boss): Px[] {
  const r = rng(boss.seed);
  const [main, dark] = PALETTES[boss.immune][Math.floor(r() * 3)];
  const { body, signature } = looks(boss);
  const k = new Canvas();
  const eyeC = signature === "enrage" ? "#ff0000" : r() < 0.5 ? "#ffe600" : "#ff2020";
  const eye = (x: number, y: number) => {
    k.sym(x, y, WHITE);
    k.sym(x, y + 1, eyeC);
  };
  const teeth = (y: number, half: number) => {
    for (let x = Math.round(C - half); x <= Math.round(C + half); x++) k.set(x, y, x % 2 ? WHITE : BLACK);
  };

  switch (body) {
    case "golem":
      k.rect(5, 7, 7, 7, main, true); // torso
      k.rect(9, 3, 3, 4, main, true); // head
      k.rect(3, 7, 2, 8, dark, true); // arms
      k.rect(2, 14, 3, 2, main, true); // hands
      k.rect(7, 14, 3, 5, dark, true); // legs
      for (let i = 0; i < 3; i++) k.sym(7 + i * 2, 9 + (i % 2) * 2, BLACK); // cracks
      eye(10, 4);
      break;
    case "slime":
      k.ellipse(C, 12, 9, 6, main);
      k.rect(2, 13, 20, 4, main);
      for (let x = 3; x < 21; x += 3) k.set(x, 17 + (x % 2), main); // drips
      k.set(C - 4, 8, WHITE), k.set(C - 5, 9, WHITE); // shine
      eye(8, 10);
      eye(10, 11);
      teeth(15, 4);
      break;
    case "serpent": {
      for (let y = 18; y >= 6; y--) k.rect(Math.round(C + Math.sin(y / 2.2) * 4) - 2, y, 5, 1, main);
      const hx = Math.round(C + Math.sin(6 / 2.2) * 4);
      k.ellipse(hx, 4, 4, 2, main); // head
      k.set(hx - 2, 3, WHITE), k.set(hx + 2, 3, WHITE), k.set(hx - 2, 4, eyeC), k.set(hx + 2, 4, eyeC);
      k.set(hx, 7, "#ff6fa8"), k.set(hx - 1, 8, "#ff6fa8"), k.set(hx + 1, 8, "#ff6fa8"); // forked tongue
      k.set(hx - 3, 6, WHITE), k.set(hx + 3, 6, WHITE); // fangs
      break;
    }
    case "spider":
      k.ellipse(C, 12, 5, 4, main); // abdomen
      k.ellipse(C, 6, 3, 2, main); // head
      for (let i = 0; i < 4; i++) {
        const y = 7 + i * 2;
        k.sym(6, y, dark), k.sym(5, y - 1, dark), k.sym(4, y - 1, dark), k.sym(3, y, dark), k.sym(2, y + 1, dark), k.sym(2, y + 2, dark);
      }
      for (let i = 0; i < 3; i++) k.sym(10 + (i % 2), 5 + (i > 1 ? 1 : 0), WHITE); // eye cluster
      k.sym(10, 8, WHITE); // fangs
      k.set(C, 12, WHITE), k.set(C, 13, WHITE); // hourglass mark
      break;
    case "eye":
      k.ellipse(C, 8, 7, 7, main);
      k.ellipse(C, 8, 4, 3, WHITE);
      k.ellipse(C, 8, 2, 2, eyeC);
      k.set(C - 0.5, 8, BLACK), k.set(C + 0.5, 8, BLACK);
      for (let i = 0; i < 4; i++) {
        const x = 6 + i * 4;
        for (let y = 16; y < 20; y++) k.set(x + ((y + i) % 2), y, dark); // tentacles
      }
      for (let i = 0; i < 5; i++) k.sym(7 + i, i % 2 ? 0 : 1, dark); // lid spikes
      break;
    case "brute":
      k.ellipse(C, 12, 8, 6, main); // belly
      k.rect(9, 4, 3, 4, main, true); // small head
      k.sym(8, 3, WHITE), k.sym(7, 2, WHITE); // horns
      k.rect(2, 8, 3, 6, main, true); // arms
      k.rect(1, 14, 4, 3, dark, true); // fists
      k.rect(7, 18, 3, 2, dark, true); // feet
      eye(10, 5);
      teeth(7, 1);
      k.set(C, 13, dark); // belly button
      break;
    case "wraith":
      k.ellipse(C, 5, 4, 4, dark); // hood
      for (let y = 8; y < 19; y++) {
        const half = 3 + (y - 8) * 0.6;
        k.rect(Math.round(C - half), y, Math.round(half * 2) + 1, 1, main);
      }
      k.ellipse(C, 6, 2, 2, BLACK); // face hole
      k.sym(10, 6, eyeC);
      k.rect(4, 10, 3, 1, main, true), k.rect(3, 11, 2, 3, WHITE, true); // bony hands
      break;
    case "beetle":
      k.ellipse(C, 11, 8, 6, main); // shell
      for (let y = 6; y < 17; y++) k.set(C - 0.5, y, BLACK); // shell split
      k.ellipse(C, 4, 3, 2, dark); // head
      k.sym(9, 1, WHITE), k.sym(8, 0, WHITE); // mandibles
      for (let i = 0; i < 3; i++) k.sym(3, 8 + i * 3, dark), k.sym(2, 9 + i * 3, dark); // legs
      k.sym(7, 9, WHITE), k.sym(8, 13, WHITE); // spots
      eye(10, 4);
      break;
  }

  // One signature trait, drawn on top.
  switch (signature) {
    case "skyborne":
      for (let i = 0; i < 5; i++) for (let y = 2 - i; y <= 6 - Math.floor(i / 2); y++) k.sym(i, y + 4, y === 2 - i ? dark : "#3a2a4a");
      break;
    case "ironhide":
      k.rect(7, 0, 10, 1, "#9a9a9a");
      for (let y = 7; y < 16; y += 4) k.sym(5, y, "#d0d0d0"), k.sym(6, y, "#d0d0d0");
      break;
    case "truck":
      k.rect(0, 12, 2, 4, "#e0e0e0", true);
      break;
    case "enrage":
      k.sym(5, 1, WHITE), k.sym(4, 0, "#d0d0d0"), k.sym(6, 0, "#d0d0d0");
      break;
    case "swarm":
      for (const sx of [0, GRID_W - 3]) {
        k.rect(sx, 18, 3, 1, dark);
        k.set(sx + 1, 17, main);
      }
      break;
    case "blink":
      break; // afterimage below
  }
  const px = k.finish(main, dark);
  if (signature === "blink") return [...px.map((p) => ({ ...p, x: p.x - 2, ghost: true })), ...px];
  return px;
}
