import React, { useEffect, useMemo, useRef, useState } from "react";
import { track } from "../api/analytics.ts";
import type { Entity } from "../data/types.ts";
import { BossSprite } from "./BossSprite.tsx";
import { isMuted, play, setMuted } from "./sfx.ts";
import {
  bestTime, dayNumber, fight, formatTime, LOADOUT, multiplier, notes, RULES, shareText, shortName, TRAITS,
  type Boss, type Fight,
} from "./boss.ts";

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

export interface BossHint {
  label: string;
  test: (e: Entity) => boolean;
}

interface Props {
  boss: Boss;
  picks: Entity[];
  pool: Entity[];
  onRemove: (id: string) => void;
  onClear: () => void;
  onHint: (h: BossHint) => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}

export function DailyBoss({ boss, picks, pool, onRemove, onClear, onHint, onBusy, onClose }: Props): React.ReactElement {
  const today = dayNumber();
  const official = boss.day === today;
  const [result, setResult] = useState<Fight | null>(null);
  const [shown, setShown] = useState(0); // log lines revealed so far
  const [phase, setPhase] = useState<"pick" | "fighting" | "done">("pick");
  const [stored, setStored] = useState(loadResults);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const par = useMemo(() => bestTime(boss, pool), [boss, pool]);
  const crownBy = Math.round(par * RULES.crownWithin * 10) / 10;
  const name = shortName(boss);
  const mine = stored[boss.day];
  const timers = useRef<number[]>([]);
  // Live preview of which traits the current picks cover (one job per skill).
  const preview = useMemo(() => (picks.length ? fight(boss, picks, par) : null), [boss, picks, par]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  useEffect(() => onBusy(phase === "fighting"), [phase, onBusy]);
  // Changing the picks starts a new attempt.
  const pickKey = picks.map((p) => p.id).join();
  useEffect(() => {
    setResult(null);
    setPhase("pick");
  }, [pickKey]);

  function finish(f: Fight): void {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    setShown(f.log.length);
    setPhase("done");
    play(f.won ? "bossdie" : "youdie");
    if (f.won) timers.current.push(window.setTimeout(() => play("coin", 0.4), 1200)); // the loot drops
    if (f.crown) timers.current.push(window.setTimeout(() => play("crown"), 1900));
  }

  function go(): void {
    const f = fight(boss, picks, par);
    // The first fight of the day counts, saved now so closing mid-animation can't dodge it.
    const isOfficial = official && !(String(boss.day) in loadResults());
    if (isOfficial) saveResult(boss.day, f, boss);
    setStored(loadResults());
    track("boss_fight", { day: boss.day, won: f.won, time: f.time, crown: f.crown, official: isOfficial });
    setResult(f);
    setShown(0);
    setPhase("fighting");
    setShareMsg(null);
    play("start");
    const step = FIGHT_MS / (f.log.length + 1);
    timers.current = f.log.map((_, i) =>
      window.setTimeout(() => {
        setShown(i + 1);
        play(f.log[i].good ? "hit" : "club", 0.4);
      }, step * (i + 1)),
    );
    timers.current.push(window.setTimeout(() => finish(f), FIGHT_MS));
  }

  // What Share sends: today's first fight (the official one), or this practice run on other days.
  const shareFight: Fight | null =
    mine && official ? { ...(result ?? fight(boss, [])), ...mine, countered: Object.fromEntries(boss.traits.map((t, i) => [t, mine.grid[i]])) as Fight["countered"] } : result;

  async function share(): Promise<void> {
    if (!shareFight) return;
    const text = shareText(boss, shareFight, bossUrl(boss.day));
    track("boss_share", { day: boss.day });
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShareMsg("Copied! Paste it in Discord or Reddit.");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return; // share sheet closed
      setShareMsg(text); // no clipboard: show it to copy by hand
    }
  }

  const hpLeft = phase === "pick" || !result ? 100 : phase === "done" ? result.bossLeft : 100 - ((100 - result.bossLeft) * shown) / (result.log.length + 1);
  const ready = picks.length === LOADOUT;
  const soft = `+${Math.round((RULES.softBonus - 1) * 100)}%`;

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
            <span className="text-[11px] font-ui text-[#333]">{boss.hp.toLocaleString()} HP</span>
          </div>
          <div className="flex-1 min-w-[260px]">
            <h2 className="m-0 text-[18px] text-navy">{boss.name}</h2>
            <p className="mt-0.5 mb-2 text-[13px] text-[#333]">
              Pick {LOADOUT} skills: search below, then tap <b>⚔ Add to fight</b>. Each skill counters <b>one</b> trait. Best possible today:{" "}
              <b>{formatTime(par)}</b>. 👑 Crown: counter all {boss.traits.length} and kill in {formatTime(crownBy)} or less.
            </p>
            <ul className="m-0 p-0 list-none flex flex-col gap-1 text-[13px]">
              <li>
                ⚡ <b>Weak to {boss.weak}</b>: {boss.weak} skills deal double.{" "}
                <button type="button" className="link-btn" onClick={() => onHint({ label: `${boss.weak} skills`, test: (e) => e.damage.includes(boss.weak) })}>
                  🔎 find {boss.weak} skills
                </button>
              </li>
              <li>
                🎯 <b>Soft spot: {boss.soft}</b>: {boss.soft} skills deal {soft}.{" "}
                <button type="button" className="link-btn" onClick={() => onHint({ label: `${boss.soft} skills`, test: (e) => e.tags.includes(boss.soft) && e.damage.length > 0 })}>
                  🔎 find {boss.soft} skills
                </button>
              </li>
              <li>🚫 <b>Immune to {boss.immune}</b>: {boss.immune} damage does nothing.</li>
              {boss.traits.map((id) => {
                const t = TRAITS[id];
                const ok = (phase === "done" ? result : preview)?.countered[id];
                return (
                  <li key={id}>
                    {t.icon} <b>{t.name}</b>: {t.threat} <i>Counter: {t.counter}.</i> {ok && <span className="text-[#007a00] font-bold">✓</span>}{" "}
                    <button type="button" className="link-btn" onClick={() => onHint({ label: `counters for ${t.name}`, test: t.counters })}>
                      🔎 find {t.hint.label}
                    </button>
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
                    <span className="min-w-0">
                      <span className="block truncate">{p.name}</span>
                      <span className="block truncate text-[10px] font-normal" style={{ color: multiplier(boss, p) > 0 ? "#006400" : "#a00000" }}>
                        {notes(boss, p).map((n) => n.text).join(" · ") || "normal damage"}
                      </span>
                    </span>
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
          {phase === "fighting" && result && (
            <button type="button" className="link-btn" onClick={() => finish(result)}>Skip ▶▶</button>
          )}
          {picks.length > 0 && phase !== "fighting" && (
            <button type="button" className="link-btn" onClick={onClear}>Clear picks</button>
          )}
          <span className="text-[12px] text-[#555]">
            {!official
              ? "Practice: this isn't today's boss."
              : mine
                ? `Today's result: ${mine.won ? `killed in ${formatTime(mine.time)}${mine.crown ? " 👑" : ""}` : `died, boss at ${mine.bossLeft}%`}. More fights are practice.`
                : "Your first fight today is the one that counts."}
          </span>
          <span className="ml-auto flex gap-1.5">
            <button
              type="button"
              className="ext-btn"
              aria-pressed={muted}
              onClick={() => { setMuted(!muted); setMutedState(!muted); }}
            >
              {muted ? "🔇 Sound off" : "🔊 Sound on"}
            </button>
            <button type="button" className="ext-btn" onClick={onClose}>✕ Close game</button>
          </span>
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
                  {result.won ? `☠️ ${name} is dead in ${formatTime(result.time)}${result.crown ? " 👑" : ""}` : `💀 You died at ${formatTime(result.time)}. ${name} had ${result.bossLeft}% left.`}
                </p>
                <p className="m-0 text-[13px]">
                  {result.won ? `Loot: ${boss.loot}.` : boss.taunt}{" "}
                  {result.crown
                    ? "Crown! Every trait countered, and close to the best time."
                    : result.won && result.time > par
                      ? `Best possible is ${formatTime(par)}. Try more ${boss.weak} or ${boss.soft} skills, and no wasted slots.`
                      : ""}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button type="button" className="btn-play" onClick={share}>📣 Share{official ? " today's result" : ""}</button>
                  {official && mine && (mine.time !== result.time || mine.won !== result.won) && (
                    <span className="text-[12px] text-[#555]">Shares your first fight today ({mine.won ? formatTime(mine.time) : "died"}).</span>
                  )}
                </div>
                {shareMsg && (shareMsg.includes("\n") ? (
                  <textarea readOnly className="mt-2 w-full text-[12px]" rows={5} value={shareMsg} onFocus={(e) => e.currentTarget.select()} />
                ) : (
                  <p className="mt-1 mb-0 text-[12px]">{shareMsg}</p>
                ))}
              </>
            )}
          </div>
        )}
        <p className="mt-2 mb-0 text-[11px] text-[#555] font-ui">
          A new boss every day at midnight. The fight uses each skill's damage types, tags and effects from the game data; it's a puzzle, not a DPS calculator.
          {!official && (
            <>
              {" "}
              <button type="button" className="link-btn !text-[11px]" onClick={() => window.location.assign(bossUrl(today))}>Play today's boss #{today}</button>
            </>
          )}
        </p>
      </div>
    </section>
  );
}
