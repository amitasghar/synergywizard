import React, { useEffect, useMemo, useRef, useState } from "react";
import { track } from "../api/analytics.ts";
import type { Entity } from "../data/types.ts";
import { BossSprite } from "./BossSprite.tsx";
import { isMuted, play, setMuted } from "./sfx.ts";
import { bestTime, dayNumber, fight, formatTime, LOADOUT, shareText, TRAITS, type Boss, type Fight, type Trait } from "./boss.ts";

const KEY = "sw.boss";
const FIGHT_MS = 3600;

interface Stored {
  [day: string]: { won: boolean; time: number; bossLeft: number; crown: boolean; grid: boolean[] };
}
function loadResults(): Stored {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Stored;
  } catch {
    return {};
  }
}
function saveResult(day: number, f: Fight, boss: Boss): void {
  try {
    const all = loadResults();
    all[day] ??= { won: f.won, time: f.time, bossLeft: f.bossLeft, crown: f.crown, grid: boss.traits.map((t) => f.countered[t]) };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* private mode: no official result kept */
  }
}
export function playedToday(): boolean {
  return String(dayNumber()) in loadResults();
}

export function bossUrl(day: number): string {
  return `${window.location.origin}/?boss=${day}`;
}

interface Props {
  boss: Boss;
  picks: Entity[];
  pool: Entity[];
  onRemove: (id: string) => void;
  onClear: () => void;
  onHint: (h: Trait["hint"] | { label: string; damage: string }) => void;
  onClose: () => void;
}

export function DailyBoss({ boss, picks, pool, onRemove, onClear, onHint, onClose }: Props): React.ReactElement {
  const today = dayNumber();
  const official = boss.day === today;
  const [result, setResult] = useState<Fight | null>(null);
  const [shown, setShown] = useState(0); // log lines revealed so far
  const [phase, setPhase] = useState<"pick" | "fighting" | "done">("pick");
  const [stored, setStored] = useState(loadResults);
  const [copied, setCopied] = useState(false);
  const [muted, setMutedState] = useState(isMuted);
  const par = useMemo(() => bestTime(boss, pool), [boss, pool]);
  const first = boss.name.split(" ")[0];
  const mine = stored[boss.day];
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  // Changing the picks starts a new attempt.
  const pickKey = picks.map((p) => p.id).join();
  useEffect(() => {
    setResult(null);
    setPhase("pick");
  }, [pickKey]);

  function go(): void {
    const f = fight(boss, picks);
    setResult(f);
    setShown(0);
    setPhase("fighting");
    setCopied(false);
    const step = FIGHT_MS / (f.log.length + 1);
    play("start");
    timers.current = f.log.map((_, i) =>
      window.setTimeout(() => {
        setShown(i + 1);
        play(f.log[i].good ? (i % 2 ? "hit1" : "hit2") : "hit3", 0.4);
      }, step * (i + 1)),
    );
    timers.current.push(
      window.setTimeout(() => {
        setPhase("done");
        play(f.won ? "bossdie" : "youdie");
        if (f.crown) timers.current.push(window.setTimeout(() => play("crown"), 1400));
        const isOfficial = official && !(String(boss.day) in loadResults());
        if (isOfficial) saveResult(boss.day, f, boss);
        setStored(loadResults());
        track("boss_fight", { day: boss.day, won: f.won, time: f.time, crown: f.crown, official: isOfficial });
      }, FIGHT_MS),
    );
  }

  async function share(): Promise<void> {
    if (!result) return;
    // Today's first fight is the one that counts; practice runs share as practice.
    const f: Fight = mine && official ? { ...result, ...mine, countered: Object.fromEntries(boss.traits.map((t, i) => [t, mine.grid[i]])) as Fight["countered"] } : result;
    const text = shareText(boss, f, bossUrl(boss.day));
    track("boss_share", { day: boss.day });
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      /* share sheet closed */
    }
  }

  const hpLeft = phase === "pick" || !result ? 100 : phase === "done" ? result.bossLeft : 100 - ((100 - result.bossLeft) * shown) / (result.log.length + 1);
  const ready = picks.length === LOADOUT;

  return (
    <section className="window" id="daily-boss" aria-labelledby="boss-title">
      <div className="title-bar">
        <div className="title-bar-text" id="boss-title">⚔️ Daily Boss #{boss.day}{official ? "" : " (practice)"}</div>
        <div className="title-bar-controls">
          <button aria-label="Close" onClick={onClose}></button>
        </div>
      </div>
      <div className="window-body font-prose text-[14px] leading-[1.5]">
        <div className="flex flex-wrap gap-4 items-start">
          <div className="flex flex-col items-center gap-1 mx-auto sm:mx-0">
            <div className={`boss-arena${phase === "fighting" ? " boss-hit" : ""}${phase === "done" && result?.won ? " boss-dead" : ""}`}>
              <BossSprite boss={boss} className="boss-sprite" />
            </div>
            <div className="boss-hp" role="meter" aria-label="Boss health" aria-valuenow={Math.round(hpLeft)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${hpLeft}%` }} />
            </div>
          </div>
          <div className="flex-1 min-w-[260px]">
            <h2 className="m-0 text-[18px] text-navy">{boss.name}</h2>
            <p className="mt-0.5 mb-2 text-[13px] text-[#333]">
              Pick {LOADOUT} skills that counter it. Use the search below, then tap <b>⚔ Add to fight</b> on a skill. Best possible today:{" "}
              <b>{par < Infinity ? formatTime(par) : "?"}</b>.
            </p>
            <ul className="m-0 p-0 list-none flex flex-col gap-1 text-[13px]">
              <li className="flex flex-wrap items-center gap-x-2">
                <span>⚡ <b>Weak to {boss.weak}</b>: {boss.weak} skills deal double.</span>
                <button type="button" className="link-btn !min-h-0" onClick={() => onHint({ label: boss.weak, damage: boss.weak })}>🔎 find {boss.weak} skills</button>
              </li>
              <li>🚫 <b>Immune to {boss.immune}</b>: {boss.immune} damage does nothing.</li>
              {boss.traits.map((id) => {
                const t = TRAITS[id];
                const ok = phase === "done" && result ? result.countered[id] : picks.some(t.counters);
                return (
                  <li key={id} className="flex flex-wrap items-center gap-x-2">
                    <span>
                      {t.icon} <b>{t.name}</b>: {t.threat} <i>Counter: {t.counter}.</i> {ok && <span className="text-[#007a00] font-bold">✓</span>}
                    </span>
                    <button type="button" className="link-btn !min-h-0" onClick={() => onHint(t.hint)}>🔎 find {t.hint.label}</button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {Array.from({ length: LOADOUT }, (_, i) => {
            const p = picks[i];
            return (
              <div key={i} className="boss-slot">
                {p ? (
                  <>
                    <span className="truncate">{p.name}</span>
                    {phase !== "fighting" && (
                      <button type="button" className="boss-slot-x" aria-label={`Remove ${p.name}`} onClick={() => onRemove(p.id)}>✕</button>
                    )}
                  </>
                ) : (
                  <span className="text-[#808080]">empty slot</span>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="btn-play" disabled={!ready || phase === "fighting"} onClick={go}>
            {phase === "fighting" ? "Fighting…" : result ? "⚔ Fight again" : `⚔ Fight! (${picks.length}/${LOADOUT})`}
          </button>
          {picks.length > 0 && phase !== "fighting" && (
            <button type="button" className="link-btn" onClick={() => { onClear(); setResult(null); setPhase("pick"); }}>Clear picks</button>
          )}
          {mine && official && phase !== "fighting" && (
            <span className="text-[12px] text-[#555]">
              Today's result: {mine.won ? `killed in ${formatTime(mine.time)}${mine.crown ? " 👑" : ""}` : `died, boss at ${mine.bossLeft}%`}. Later fights are practice.
            </span>
          )}
          <button
            type="button"
            className="ext-btn ml-auto"
            aria-pressed={muted}
            onClick={() => { setMuted(!muted); setMutedState(!muted); }}
            title={muted ? "Sound off" : "Sound on"}
          >
            {muted ? "🔇 Sound off" : "🔊 Sound on"}
          </button>
          <button type="button" className="ext-btn" onClick={onClose}>✕ Close game</button>
        </div>

        {result && phase !== "pick" && (
          <div className="sunken-panel bg-white mt-2 px-3 py-2" aria-live="polite">
            <ul className="m-0 p-0 list-none text-[13px] font-ui">
              {result.log.slice(0, shown).map((l, i) => (
                <li key={i} style={{ color: l.good ? "#006400" : "#a00000" }}>{l.text}</li>
              ))}
            </ul>
            {phase === "done" && (
              <>
                <p className="mt-2 mb-1 text-[18px] font-bold text-navy">
                  {result.won
                    ? `☠️ ${first} is dead in ${formatTime(result.time)}${result.crown ? " 👑 Every trait countered!" : ""}`
                    : `💀 You died at ${formatTime(result.time)}. ${first} had ${result.bossLeft}% left.`}
                </p>
                {result.won && result.time > par && <p className="m-0 text-[13px]">Best possible is {formatTime(par)}: more {boss.weak} damage, fewer wasted slots.</p>}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" className="btn-play" onClick={share}>📣 Share</button>
                  {copied && <span className="text-[12px]">Copied! Paste it in Discord or Reddit.</span>}
                </div>
              </>
            )}
          </div>
        )}
        <p className="mt-2 mb-0 text-[11px] text-[#555] font-ui">
          A new boss every day at midnight. The fight uses each skill's damage types, tags and effects from the game data; it's a puzzle, not a DPS calculator.
          {!official && (
            <>
              {" "}
              <button type="button" className="link-btn !min-h-0 !text-[11px]" onClick={() => window.location.assign(bossUrl(today))}>Play today's boss #{today}</button>
            </>
          )}
        </p>
      </div>
    </section>
  );
}
