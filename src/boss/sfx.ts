// Daily Boss sounds (public/sfx/boss/, ~150 KB total, fetched only when first played). Mute is remembered.
const KEY = "sw.bossMuted";
export type Sfx = "pick" | "start" | "hit1" | "hit2" | "hit3" | "bossdie" | "youdie" | "crown";
const cache = new Map<Sfx, HTMLAudioElement>();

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
  let a = cache.get(name);
  if (!a) {
    a = new Audio(`/sfx/boss/${name}.mp3`);
    cache.set(name, a);
  }
  a.volume = volume;
  a.currentTime = 0;
  a.play().catch(() => {}); // blocked or offline: the game works silently
}
