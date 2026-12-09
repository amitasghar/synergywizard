// Daily Boss sounds (public/sfx/boss/, made by scripts/boss-sfx.mjs). Each sound has a few variants and one is
// picked at random; files are fetched only when first played. Mute is remembered.
const KEY = "sw.bossMuted";
const COUNTS = { pick: 1, start: 3, hit: 8, club: 5, bossdie: 2, youdie: 3, coin: 2, crown: 1 } as const;
export type Sfx = keyof typeof COUNTS;
const cache = new Map<string, HTMLAudioElement>();

export function isMuted(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
export function setMuted(m: boolean): void {
  try {
    localStorage.setItem(KEY, m ? "1" : "0");
  } catch {
    /* private mode: mute lasts this visit only */
  }
  if (m) cache.forEach((a) => a.pause());
}

export function play(name: Sfx, volume = 0.5): void {
  if (isMuted()) return;
  const file = `${name}${1 + Math.floor(Math.random() * COUNTS[name])}`;
  let a = cache.get(file);
  if (!a) {
    a = new Audio(`/sfx/boss/${file}.mp3`);
    cache.set(file, a);
  }
  a.volume = volume;
  a.currentTime = 0;
  a.play().catch(() => {}); // blocked or offline: the game works silently
}
