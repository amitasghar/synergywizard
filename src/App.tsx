import React, { useEffect, useMemo, useRef, useState } from "react";
import logoSrc from "./assets/banner-90s.webp";
import { adConfig } from "./ads/config.ts";
import { mustAsk, track } from "./api/analytics.ts";
import { useDebouncedValue } from "./hooks/useDebouncedValue.ts";
import { useEmbedder } from "./hooks/useEmbedder.ts";
import { emptyFilters, matchesFilters, parseQuery, rankText, search, type Filters } from "./search/search.ts";
import { readUrl, writeUrl } from "./search/url.ts";
import { useDataset } from "./search/useDataset.ts";
import { AdSlot } from "./ui/AdSlot.tsx";
import { ConsentBar } from "./ui/ConsentBar.tsx";
import { FilterPanel } from "./ui/FilterPanel.tsx";
import { ResultCard } from "./ui/ResultCard.tsx";
import { AskPanel } from "./ask/AskPanel.tsx";
import { ASK_BUILT, MAX_QUESTION, useAsk } from "./ask/useAsk.ts";
import { ListPanel } from "./ui/ListPanel.tsx";

import { readSharedList, useSaved } from "./saved/saved.ts";
import { WhatsNew } from "./ui/WhatsNew.tsx";
import { HotpantsDancer } from "./ui/HotpantsDancer.tsx";
import { LATEST_NEWS } from "./data/whatsnew.ts";
import type { Entity } from "./data/types.ts";
import { bossFor, canFight, dayNumber, LOADOUT, notes as bossNotes, playable } from "./boss/boss.ts";
import { DailyBoss, playedToday, type BossHint } from "./boss/DailyBoss.tsx";
import { play as playSfx } from "./boss/sfx.ts";

/** ?boss=N opens that day's boss, ?boss=today today's. One day ahead is allowed: a friend in a later timezone may already be there. */
function readBossDay(): number | null {
  const raw = new URLSearchParams(window.location.search).get("boss");
  if (raw === "today") return dayNumber(); // evergreen link for posts
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, dayNumber() + 1) : null;
}

// Picks survive a reload (phones discard background tabs), per boss day.
const PICKS_KEY = "sw.bossPicks";
function loadPicks(day: number | null): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(PICKS_KEY) ?? "null") as { day: number; ids: string[] } | null;
    return v && v.day === day && Array.isArray(v.ids) ? v.ids.slice(0, LOADOUT) : [];
  } catch {
    return [];
  }
}

const FEEDBACK_URL = "https://90sgamer.com/games/synergy-wizard/#feedback";
/** The feedback form's "Where?" box starts with the page the visitor was on (their search, filters, list). */
function withPage(e: { currentTarget: HTMLAnchorElement }) {
  e.currentTarget.href = `https://90sgamer.com/games/synergy-wizard/?ref=${encodeURIComponent(location.href)}#feedback`;
}

const NEWS_KEY = "sw.newsSeen";
function readNewsSeen(): string {
  try {
    return window.localStorage.getItem(NEWS_KEY) ?? "";
  } catch {
    return "";
  }
}

const EXAMPLES = [
  "a skill that protects me for a few seconds",
  "heal myself quickly",
  "get away from enemies fast",
  "freeze enemies in place",
  "make my minions tankier",
  "cast spells automatically when I get hit",
];
// Shown once the data is 1.0 (the first three also show on phones). Each was checked against 1.0 text.
const EXAMPLES_1_0 = [
  "skills for my Squire",
  "become invisible and ambush enemies",
  "make my bleeds hit harder",
  "heal myself quickly",
  "create shades that fight for me",
  "freeze enemies in place",
];
const PAGE = 40;

const KIND_PLURAL: Record<string, string> = { skill: "skill gems", spirit: "spirit gems", support: "support gems", notable: "notables", keystone: "keystones", passive: "small passives", ascendancy: "ascendancy nodes", unique: "uniques" };
/** "skill gems and spirit gems", for the note that says which kinds a search was narrowed to. */
function kindsLabel(kinds: string[]): string {
  const names = kinds.map((k) => KIND_PLURAL[k] ?? k);
  if (names.length === 3 && ["notable", "keystone", "passive"].every((k) => kinds.includes(k))) return "passives";
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function App(): React.ReactElement {
  const initial = useMemo(() => readUrl(window.location.search), []);
  const [query, setQuery] = useState(initial.query);
  const [filters, setFilters] = useState<Filters>(initial.filters);
  const [limit, setLimit] = useState(PAGE);
  const [showFilters, setShowFilters] = useState(false);
  const [browse, setBrowse] = useState(false);
  const shared = useMemo(() => readSharedList(window.location.search), []);
  const [view, setView] = useState<"search" | "mine" | "shared">(shared ? "shared" : "search");
  const saved = useSaved();
  const [consentOpen, setConsentOpen] = useState(mustAsk);
  // "#whats-new" (used in "we did it" replies to feedback) opens the list straight away.
  const [newsOpen, setNewsOpen] = useState(() => window.location.hash === "#whats-new");
  const [newsSeen, setNewsSeen] = useState(readNewsSeen);
  const hasNews = newsSeen < LATEST_NEWS;
  const [queryVector, setQueryVector] = useState<{ q: string; v: number[] } | null>(null);
  const data = useDataset();
  const { status: modelStatus, embed } = useEmbedder();
  const debounced = useDebouncedValue(query, 300);
  const wizard = useAsk(data.status === "ready" ? data.index : null, embed);
  const asking = wizard.state.status === "planning" || wizard.state.status === "searching" || wizard.state.status === "answering";
  function askWizard(): void {
    if (asking && "question" in wizard.state && wizard.state.question === query.trim()) return;
    setView("search");
    void wizard.ask(query, filters);
  }
  const searchRef = useRef<HTMLInputElement>(null);
  const [bossDay, setBossDay] = useState<number | null>(readBossDay);
  // The boss's 🔎 shortcuts change the search; closing the boss puts the search from before it opened back.
  const beforeBoss = useRef<{ query: string; filters: Filters } | null>(bossDay ? { query: initial.query, filters: initial.filters } : null);
  const [picks, setPicks] = useState<string[]>(() => loadPicks(bossDay));
  const [bossBusy, setBossBusy] = useState(false);
  const [bossFilter, setBossFilter] = useState<BossHint | null>(null);
  // The phone "back to boss" bar only shows while the boss panel is scrolled away.
  const [bossInView, setBossInView] = useState(true);
  useEffect(() => {
    const el = bossDay ? document.getElementById("daily-boss") : null;
    if (!el || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setBossInView(e.isIntersecting), { threshold: 0.05 });
    io.observe(el);
    return () => io.disconnect();
  }, [bossDay, data.status]);
  useEffect(() => {
    try {
      localStorage.setItem(PICKS_KEY, JSON.stringify({ day: bossDay, ids: picks }));
    } catch {
      /* private mode */
    }
  }, [bossDay, picks]);
  const [bossNew, setBossNew] = useState(() => !playedToday());
  const fightPool = useMemo(() => (data.status === "ready" ? data.index.dataset.entities.filter(canFight) : []), [data]);
  // Before the data loads the pool is empty; keep every trait until then.
  const boss = useMemo(() => (bossDay ? (fightPool.length ? playable(bossFor(bossDay), fightPool) : bossFor(bossDay)) : null), [bossDay, fightPool]);

  function openBoss(source: string): void {
    track("boss_open", { source });
    if (!bossDay) beforeBoss.current = { query, filters };
    const day = dayNumber();
    if (day !== bossDay) setPicks(loadPicks(day));
    setBossDay(day);
    setBossNew(false);
    setNewsOpen(false);
    window.setTimeout(() => document.getElementById("daily-boss")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }
  function togglePick(id: string): void {
    if (bossBusy) return; // no changes mid-fight
    if (picks.includes(id)) return setPicks(picks.filter((x) => x !== id));
    if (picks.length >= LOADOUT) return;
    track("boss_pick", { id });
    playSfx("pick", 0.4);
    setPicks([...picks, id]);
  }
  function closeBoss(): void {
    track("boss_close", { picks: picks.length });
    setBossDay(null);
    setBossFilter(null);
    setPicks([]);
    if (beforeBoss.current) {
      setQuery(beforeBoss.current.query);
      setFilters(beforeBoss.current.filters);
      beforeBoss.current = null;
    }
  }
  // A 🔎 shortcut lists exactly the skills that count for it (the game's own rule), leaving your filters alone.
  function bossHint(h: BossHint): void {
    track("boss_hint", { hint: h.label });
    setQuery("");
    setBossFilter(h);
    setLimit(PAGE);
    setBrowse(true);
    setView("search");
    window.setTimeout(() => searchRef.current?.closest("section")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  // Clears the typed words (and -word exclusions) but keeps filters, which have their own "Clear filters".
  function clearSearch(): void {
    track("search_clear");
    setQuery("");
    setBossFilter(null);
    setView("search");
    searchRef.current?.focus();
  }

  useEffect(() => {
    const qs = writeUrl(debounced, filters);
    const boss = bossDay ? `${qs ? "&" : "?"}boss=${bossDay}` : "";
    window.history.replaceState(null, "", `${window.location.pathname}${qs}${boss}`);
    setLimit(PAGE);
  }, [debounced, filters, bossDay]);

  // `-word` exclusions filter results; they stay out of the embedding.
  // With "supports for charged slash" in it, only the rest ("more damage") says what to rank by.
  const meaning = useMemo(() => (data.status === "ready" ? rankText(data.index, debounced) : parseQuery(debounced).text), [data, debounced]);
  // The query this was pressed for: "skills that …" lists only skills until the player asks for every kind.
  const [anyKindFor, setAnyKindFor] = useState<string | null>(null);

  useEffect(() => {
    const q = meaning;
    if (!q) return;
    let cancelled = false;
    embed(q)
      .then((v) => !cancelled && setQueryVector({ q, v }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [debounced, meaning, embed]);

  const results = useMemo(() => {
    if (data.status !== "ready") return null;
    if (bossFilter && boss && !debounced.trim()) {
      const all = data.index.dataset.entities.filter((e) => canFight(e) && bossFilter.test(e) && matchesFilters(e, filters));
      return { hits: all.slice(0, limit).map((entity) => ({ entity, score: 0 })), total: all.length };
    }
    const vec = queryVector && queryVector.q === meaning ? queryVector.v : null;
    return search(data.index, { query: debounced, filters, queryVector: vec, limit, anyKind: anyKindFor === debounced });
  }, [data, debounced, meaning, filters, queryVector, limit, bossFilter, boss, anyKindFor]);

  // One "search" event per settled search (not per pause while typing), with what came back, so weak searches
  // can be found later: literal_hits 0 and a low top_score mean nothing really matched.
  const lastTracked = useRef("");
  useEffect(() => {
    const raw = debounced.trim();
    if (!raw || !results || raw === lastTracked.current) return;
    const t = window.setTimeout(() => {
      lastTracked.current = raw;
      track("search", {
        search_term: raw,
        results: results.total,
        literal_hits: "literal" in results ? results.literal ?? 0 : 0,
        top_score: "top" in results && typeof results.top === "number" ? Math.round(results.top * 10) / 10 : 0,
        rule: "scope" in results && results.scope ? results.scope.name : "",
      });
    }, 1500);
    return () => window.clearTimeout(t);
  }, [debounced, results]);

  function toggle(field: keyof Filters, value: string): void {
    track("filter_use", { group: field, value });
    setFilters((f) => {
      const cur = f[field] as string[];
      return { ...f, [field]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] };
    });
  }

  const activeCount = Object.values(filters).reduce((n, v) => n + v.filter((x: string) => x.trim()).length, 0);
  const searching = debounced.trim().length > 0;
  // First visit: explain the tool instead of an alphabetical list nobody asked for.
  const welcome = data.status === "ready" && !searching && activeCount === 0 && !browse;
  const since = data.status === "ready" && data.index.dataset.entities.some((e) => e.change) ? data.index.dataset.baseline : undefined;
  const smart =
    modelStatus === "ready" ? "Smart search" : modelStatus === "loading" ? "Loading smart search…" : modelStatus === "error" ? "Keyword search" : "";
  const dataset = data.status === "ready" ? data.index.dataset : null;
  const is10 = !!dataset && !dataset.version.startsWith("0.");
  const byId = useMemo(() => new Map((dataset?.entities ?? []).map((e) => [e.id, e])), [dataset]);
  const pickedSkills = picks.map((id) => byId.get(id)).filter((e) => !!e);
  const bossProps = (e: Entity) =>
    boss && canFight(e)
      ? { notes: bossNotes(boss, e), picked: picks.includes(e.id), full: bossBusy || picks.length >= LOADOUT, onToggle: () => togglePick(e.id) }
      : undefined;

  function markNewsSeen(): void {
    setNewsSeen(LATEST_NEWS);
    try {
      window.localStorage.setItem(NEWS_KEY, LATEST_NEWS);
    } catch {
      /* private mode: the NEW tag just shows again next visit */
    }
  }

  function toggleNews(): void {
    const open = !newsOpen;
    setNewsOpen(open);
    if (open) {
      track("whats_new_open", { unseen: hasNews });
      markNewsSeen();
    }
  }

  useEffect(() => {
    if (newsOpen) markNewsSeen(); // opened from a #whats-new link
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (shared) track("list_open_shared", { count: shared.length });
  }, [shared]);

  return (
    <div className="max-w-[1100px] mx-auto px-4 py-4 sm:py-6 flex flex-col gap-4">
      <p className="font-pixel text-[14px] leading-[1.6] text-center text-white m-0" style={{ textShadow: "2px 2px 0 #000" }}>
        <a
          href="https://90sgamer.com"
          className="text-white no-underline hover:underline"
          onClick={() => track("outbound_click", { site: "90sgamer", id: "header" })}
        >
          90sGamer.com
        </a>{" "}
        presents
      </p>

      <header className="window">
        <div className="title-bar">
          <div className="title-bar-text">🧙 Synergy Wizard - a 90sGamer.com tool</div>
          <div className="title-bar-controls">
            <button aria-label="Minimize" tabIndex={-1}></button>
            <button aria-label="Maximize" tabIndex={-1}></button>
          </div>
        </div>
        <div className="window-body">
          <h1
            className="m-0 bg-[#050f3a] overflow-hidden"
            style={{ boxShadow: "inset -1px -1px #fff, inset 1px 1px grey, inset -2px -2px #dfdfdf, inset 2px 2px #0a0a0a", padding: 2 }}
          >
            <img src={logoSrc} alt="Synergy Wizard - PoE2 Skill Finder" width={2100} height={420} className="block w-full h-auto" />
          </h1>
          <p className="font-prose text-[15px] leading-[1.6] mt-2 mb-0">Search every Path of Exile 2 skill, support, passive and unique by what it does.</p>
          <p className="mt-0.5 mb-0" style={{ fontFamily: "Tahoma, Verdana, sans-serif", fontSize: 12, color: "#555" }}>
            Covers skill gems, spirit gems, supports, passives and unique items.
          </p>
          {dataset && (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-[#555]">
              <span>
                <span className="tag mr-2" style={{ background: "#ffe600" }}>PATCH {dataset.version}</span>
                Updated {formatDate(dataset.sourceUpdated)} · {dataset.entities.length.toLocaleString()} entries
                {/* Launch-weekend notice: hides itself once the pipeline publishes 1.0 data. */}
                {dataset.version.startsWith("0.") && (
                  <span
                    role="status"
                    className="block mt-1.5 mb-1"
                    style={{ background: "#ffe600", border: "2px solid #000", boxShadow: "3px 3px 0 #000", padding: "6px 10px", color: "#000", fontSize: 14, fontWeight: 700, lineHeight: 1.4 }}
                  >
                    ⏳ PoE2 1.0 skills and passives are coming soon!{" "}
                    <span style={{ fontWeight: 400 }}>Our game-data source is fixing a launch-day bug. The site updates itself the moment it's out. Until then you're seeing patch 0.5.5.10.</span>
                  </span>
                )}
              </span>
              <span className="flex flex-wrap gap-1.5">
              <button type="button" className="ext-btn boss-btn" onClick={() => openBoss("header")}>
                ⚔️ Daily Boss
                {bossNew && <span className="tag ml-1.5" style={{ background: "#ff4d4d", color: "#fff", padding: "0 4px", fontSize: 10 }}>NEW</span>}
              </button>
              <button type="button" className="ext-btn" aria-expanded={newsOpen} aria-controls="whats-new" onClick={toggleNews}>
                📰 What's new
                {hasNews && <span className="tag ml-1.5" style={{ background: "#ff4d4d", color: "#fff", padding: "0 4px", fontSize: 10 }}>NEW</span>}
              </button>
              <a
                className="ext-btn"
                href={FEEDBACK_URL}
                onMouseDown={withPage}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => { withPage(e); track("outbound_click", { site: "feedback", id: "header" }); }}
              >
                💬 Feedback
              </a>
              </span>
            </div>
          )}
        </div>
      </header>

      {newsOpen && (
        <WhatsNew
          onClose={() => setNewsOpen(false)}
          feedbackLink={
            <a
              href={FEEDBACK_URL}
              target="_blank"
              rel="noopener noreferrer"
              onMouseDown={withPage}
              onClick={(e) => { withPage(e); track("outbound_click", { site: "feedback", id: "whats_new" }); }}
            >
              Send feedback
            </a>
          }
        />
      )}

      {boss && dataset && (
        <DailyBoss
          boss={boss}
          picks={pickedSkills}
          pool={fightPool}
          onRemove={togglePick}
          onClear={() => setPicks([])}
          onHint={bossHint}
          onBusy={setBossBusy}
          onClose={closeBoss}
        />
      )}

      <main className="grid gap-4 md:grid-cols-[250px_minmax(0,1fr)] items-start">
        <aside className="md:order-first md:sticky md:top-4 md:self-start min-w-0">
          <button type="button" className="md:hidden w-full tap" onClick={() => setShowFilters(!showFilters)} aria-expanded={showFilters}>
            Filters{activeCount ? ` (${activeCount})` : ""} {showFilters ? "▲" : "▼"}
          </button>
          <div className={`${showFilters ? "block mt-3" : "hidden"} md:block md:mt-0 window`}>
            <div className="title-bar">
              <div className="title-bar-text">⚙️ Filters</div>
              <div className="title-bar-controls">
                <button aria-label="Minimize" tabIndex={-1}></button>
                <button aria-label="Maximize" tabIndex={-1}></button>
              </div>
            </div>
            <div className="window-body">
              <FilterPanel
                filters={filters}
                onToggle={toggle}
                onHide={(hide) => setFilters((f) => ({ ...f, hide }))}
                onClear={() => setFilters(emptyFilters())}
                since={since}
              />
            </div>
          </div>
        </aside>

        <section className="window min-w-0">
          <div className="title-bar">
            <div className="title-bar-text">🔎 Search.exe</div>
            <div className="title-bar-controls">
              <button aria-label="Minimize" tabIndex={-1}></button>
              <button aria-label="Maximize" tabIndex={-1}></button>
            </div>
          </div>
          <div className="window-body">
            <label htmlFor="q" className="sr-only">
              Describe what you want
            </label>
            <div className="search-box">
              <input
                id="q"
                ref={searchRef}
                type="search"
                value={query}
                autoFocus
                onChange={(e) => {
                  setQuery(e.target.value);
                  setBossFilter(null);
                  setView("search");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    clearSearch();
                  }
                  // A name or a word or two is a lookup the normal search handles; a question goes to the AI.
                  if (e.key === "Enter" && ASK_BUILT && !e.nativeEvent.isComposing && query.trim().split(/\s+/).length >= 3) askWizard();
                }}
                placeholder="Describe what your build needs…"
                className="search-input"
              />
              {query && (
                <button type="button" className="search-clear" onClick={clearSearch} aria-label="Clear search" title="Clear search (Esc)">
                  ✕
                </button>
              )}
            </div>
            {ASK_BUILT && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" className="ext-btn" disabled={asking || data.status !== "ready" || query.trim().length < 3 || query.trim().length > MAX_QUESTION} onClick={askWizard}>
                  🧙 {asking ? "Asking…" : "Ask the Wizard"}
                </button>
                <span className="text-[12px] text-[#333] font-ui">Press Enter and an AI picks the best cards. Your question is sent to Anthropic's Claude, so leave out anything personal.</span>
                <details className="basis-full text-[12px] text-[#333] font-ui">
                  <summary className="cursor-pointer w-fit underline">What happens to my question?</summary>
                  <p className="m-0 mt-1 max-w-prose leading-[1.5]">
                    When you press Ask the Wizard, or press Enter on a search of three words or more, your question goes to Anthropic, the company behind the Claude AI, which picks the results. Your name, email and
                    internet address are not sent with it. The picks are saved for up to 30 days, without your question or who asked. To limit how many questions one visitor can ask, they are counted under a scrambled
                    version of your internet address that changes every day. If analytics is on, Google Analytics also counts the question, the same as a normal search. Normal searches are not sent to the AI.
                  </p>
                </details>
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-xs">{is10 ? "Try (1.0):" : "Try:"}</span>
              {(is10 ? EXAMPLES_1_0 : EXAMPLES).map((ex, i) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    track("example_click", { example: ex });
                    setQuery(ex);
                    setView("search");
                  }}
                  className={`tap !min-w-0 !h-auto py-1 px-2 text-left${i >= 3 ? " max-sm:hidden" : ""}`}
                >
                  {ex}
                </button>
              ))}
            </div>
            <p className="mt-2 mb-0 text-[12px] text-[#333] font-ui">
              <b>Hide what you don't want:</b> put a minus in front of a word, e.g. <code>protect me -minion</code> or{" "}
              <code>-"energy shield"</code>.
            </p>

            {wizard.state.status !== "idle" && wizard.state.question === query.trim() && view === "search" && (
              <AskPanel
                state={wizard.state}
                byId={byId}
                onClose={wizard.reset}
                card={(e) => <ResultCard key={e.id} entity={e} since={dataset?.baseline} saved={saved.has(e.id)} onToggleSave={() => saved.toggle(e.id)} boss={bossProps(e)} />}
              />
            )}

            <div className="mt-3 flex gap-1" role="tablist" aria-label="Results or saved list">
              {(
                [
                  ["search", "🔎 Results"],
                  ["mine", `☆ My list (${saved.ids.length})`],
                  ...(shared ? [["shared", `🔗 Shared list (${shared.length})`]] : []),
                ] as [typeof view, string][]
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  className={`tap !min-w-0 !h-auto py-1 px-2 ${view === v ? "font-bold" : ""}`}
                  style={view === v ? { boxShadow: "inset -1px -1px #fff, inset 1px 1px #0a0a0a, inset -2px -2px #dfdfdf, inset 2px 2px grey" } : undefined}
                  onClick={() => setView(v)}
                >
                  {label}
                </button>
              ))}
            </div>

            {boss && bossFilter && !debounced.trim() && view === "search" && (
              <div className="mt-1 flex flex-wrap items-center gap-2 px-2 py-1 bg-[#fff7b0] border border-[#b8860b] text-[13px] font-ui">
                <span>⚔️ Showing <b>{bossFilter.label}</b> for today's boss ({results?.total ?? 0})</span>
                <button type="button" className="link-btn" onClick={() => setBossFilter(null)}>✕ show everything</button>
              </div>
            )}
            {results && "scope" in results && results.scope && debounced.trim() && view === "search" && (
              <div className="mt-1 px-2 py-1 bg-[#fff7b0] border border-[#b8860b] text-[13px] font-ui" role="status">
                {results.scope.type === "skills" && (
                  <>🛡️ Skills your {results.scope.name.replace(/^(?:summon|raise|call|create)\s+/i, "")} can use. <b>{results.scope.name}</b> says: “Can only use {results.scope.rule}” ({results.total})</>
                )}
                {results.scope.type === "supports" && (
                  <>💎 Supports that work with <b>{results.scope.name}</b> ({results.total}). Supports the game won't let you socket with it are left out.</>
                )}
                {results.scope.type === "target" && (
                  <>🎯 Results for <b>{results.scope.name}</b>: supports that can't go with it are left out.</>
                )}
              </div>
            )}
            {results && "kinds" in results && results.kinds && debounced.trim() && view === "search" && !filters.kinds.length && (
              <div className="mt-1 flex flex-wrap items-center gap-2 px-2 py-1 bg-[#eef3ff] border border-[#7a8fc2] text-[13px] font-ui" role="status">
                {anyKindFor === debounced ? (
                  <>
                    <span>Showing every kind.</span>
                    <button type="button" className="link-btn" onClick={() => setAnyKindFor(null)}>only {kindsLabel(results.kinds)}</button>
                  </>
                ) : (
                  <>
                    <span>Only <b>{kindsLabel(results.kinds)}</b> are listed, because you asked for them.</span>
                    <button type="button" className="link-btn" onClick={() => { track("filter_use", { group: "any_kind", value: debounced.trim() }); setAnyKindFor(debounced); }}>show every kind</button>
                  </>
                )}
              </div>
            )}
            <div className="sunken-panel mt-1 bg-white" style={{ maxHeight: "none", overflow: "visible" }}>
              {view !== "search" && dataset && (
                <ListPanel
                  mode={view === "shared" ? "shared" : "mine"}
                  ids={view === "shared" ? shared ?? [] : saved.ids}
                  byId={byId}
                  since={since}
                  isSaved={saved.has}
                  onToggleSave={saved.toggle}
                  onAddAll={(ids) => {
                    saved.add(ids);
                    setView("mine");
                  }}
                  onClear={saved.clear}
                  bossFor={bossProps}
                />
              )}
              {view === "search" && welcome && (
                <div className="px-4 py-5 font-prose text-[14px] leading-[1.6]">
                  <p className="mt-0 mb-3 boss-promo">
                    <b>New: ⚔️ Daily Boss.</b> A new boss every day. Find 4 skills that counter it and share your kill time.{" "}
                    <button type="button" className="ext-btn" onClick={() => openBoss("welcome")}>Fight today's boss</button>
                  </p>
                  <p className="mt-0 mb-2 text-[16px] font-bold text-navy">Describe what your build needs, and get the gems, passives and uniques that do it.</p>
                  <ul className="m-0 pl-5 space-y-1">
                    <li>
                      Type it in plain words, like <i>"heal myself quickly"</i> or <i>"unique boots with movement speed"</i>, or tap an example above.
                    </li>
                    <li>Narrow it down with Filters: type, what it does, damage or weapon.</li>
                    <li>
                      Hide what doesn't fit your build with a minus: <code>protect me -minion</code>.
                    </li>
                    <li>Every result links to poe2db and the PoE2 Wiki for the full details.</li>
                  </ul>
                  <button type="button" className="link-btn mt-3 -ml-1" onClick={() => setBrowse(true)}>
                    Or browse all {dataset?.entities.length.toLocaleString()} entries
                  </button>
                </div>
              )}
              {view === "search" && !welcome && results?.hits.flatMap((h, i) => {
                const card = (
                  <ResultCard
                    key={h.entity.id}
                    entity={h.entity}
                    since={dataset?.baseline}
                    saved={saved.has(h.entity.id)}
                    onToggleSave={() => saved.toggle(h.entity.id)}
                    boss={bossProps(h.entity)}
                  />
                );
                return i === 4 && adConfig?.inlineSlot
                  ? [card, <AdSlot key="ad-inline" slot={adConfig.inlineSlot} config={adConfig} />]
                  : [card];
              })}
              {view === "search" && !welcome && results && results.hits.length > 0 && adConfig?.bottomSlot && (
                <AdSlot key="ad-bottom" slot={adConfig.bottomSlot} config={adConfig} />
              )}
              {data.status !== "ready" && (
                <p className="px-4 py-8 text-center text-sm font-prose m-0">
                  {data.status === "loading" ? "Loading game data…" : `Couldn't load game data (${data.error})`}
                </p>
              )}
              {view === "search" && results && results.total === 0 && (
                <p className="px-4 py-10 text-center text-sm font-prose m-0">Nothing matches. Try fewer filters or different words.</p>
              )}
              {view === "search" && !welcome && results && results.total > results.hits.length && (
                <button type="button" onClick={() => setLimit(limit + PAGE)} className="link-btn w-full py-3 border-t border-[#c0c0c0]">
                  Show more ({(results.total - results.hits.length).toLocaleString()} left)
                </button>
              )}
            </div>
          </div>
          <div className="status-bar">
            {data.status === "ready" ? (
              <>
                <p className="status-bar-field">
                  {searching
                    ? `${results!.total.toLocaleString()} match${results!.total === 1 ? "" : "es"}`
                    : `Browsing all ${results!.total.toLocaleString()}`}
                </p>
                {searching && smart && <p className="status-bar-field">{smart}</p>}
                <p className="status-bar-field">Patch {dataset!.version}</p>
              </>
            ) : (
              <p className="status-bar-field">{data.status === "loading" ? "Loading game data…" : "Error"}</p>
            )}
          </div>
        </section>

      </main>

      <footer
        className={`text-xs text-white flex flex-col items-center gap-1 text-center${consentOpen ? " pb-32" : ""}`}
        style={{ textShadow: "1px 1px 0 #000" }}
      >
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          <a className="btn-play" href="https://90sgamer.com" onClick={() => track("outbound_click", { site: "90sgamer", id: "footer_back" })}>
            ◀ Back to 90sGamer.com
          </a>
          <a
            className="text-white underline text-[13px]"
            href="https://90sgamer.com"
            onClick={() => track("outbound_click", { site: "90sgamer", id: "footer_more" })}
          >
            More free games and tools at 90sGamer.com
          </a>
          <a
            className="text-white underline text-[13px]"
            href={FEEDBACK_URL}
            onMouseDown={withPage}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => { withPage(e); track("outbound_click", { site: "feedback", id: "footer" }); }}
          >
            Send feedback
          </a>
        </div>
        <span>
          Game data from{" "}
          <a className="text-white underline" href="https://repoe-fork.github.io/poe2/">
            RePoE
          </a>
          {" "}and{" "}
          <a className="text-white underline" href="https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2">
            Path of Building
          </a>{" "}
          (uniques), refreshed automatically. Not affiliated with Grinding Gear Games.
        </span>
        <button type="button" className="link-btn" style={{ color: "#fff" }} onClick={() => setConsentOpen(true)}>
          Cookie settings
        </button>
      </footer>
      {boss && !consentOpen && !bossInView && (
        <button type="button" className="boss-bar md:hidden" onClick={() => document.getElementById("daily-boss")?.scrollIntoView({ behavior: "smooth" })}>
          ⚔️ {picks.length}/{LOADOUT} picked · {picks.length === LOADOUT ? "Go fight ▲" : "back to boss ▲"}
        </button>
      )}
      <HotpantsDancer query={debounced} />
      <ConsentBar open={consentOpen} onClose={() => setConsentOpen(false)} />
    </div>
  );
}
