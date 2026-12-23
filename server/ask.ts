import Anthropic from "@anthropic-ai/sdk";
import { namedIn, type Names } from "../src/ask/names.ts";
import { cleanUp, countVisit, readLimits, reserve, settle, type Db, type Limits } from "./limits.ts";
import { CHOOSE_PROMPT, CHOOSE_SCHEMA, CHOOSE_VERSION, MAX_PICKS, MAX_SEARCHES, PLAN_SCHEMA, PLAN_VERSION, planPrompt, WRITE_PROMPT, WRITE_SCHEMA, WRITE_VERSION } from "./prompts.ts";

// "Ask the Wizard": the AI plans searches (plan), the visitor's browser runs them, and the AI answers from what they
// found (answer). Answering is two calls: one chooses the picks, the next explains them with only their game text in
// front of it, which keeps the words true. The page only sends entry ids; the text the AI reads comes from this
// build's own game data.

const MODEL = "claude-haiku-5-5";
// Nano-dollars per token, prompts up to 100K tokens (MAX_CHARS keeps them far below that).
const IN = 100;
const OUT = 500;
const MAX_QUESTION = 200;
const MAX_ENTRIES = 110;
const MAX_CHARS = 60_000;
const KEEP_MS = 30 * 86_400_000;

export interface GameData {
  version: string;
  classes: string;
  names: Names;
  /** Entry id -> the line of text the AI reads. */
  lines: Record<string, string>;
}
export interface Env {
  ANTHROPIC_API_KEY?: string;
  ASK_DB?: Db;
  /** "0" turns the AI off without a new deploy of the code. */
  ASK_ON?: string;
  /** Tests only. */
  ASK_BASE_URL?: string;
  [key: string]: unknown;
}
export type Plan = { on_topic: boolean; searches: string[] };
export type Answer = { summary: string; picks: { id: string; why: string }[] };
type Kind = "plan" | "answer";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status: number, error: string) => json({ error }, status);

export const normalise = (q: string) => q.normalize("NFKC").toLowerCase().replace(/[\u0000-\u001f\s]+/g, " ").replace(/[\s?!.]+$/, "").trim();

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One home connection holds a whole IPv6 /64, so that is what gets counted. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head, tail = ""] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

export async function handle(kind: Kind, request: Request, env: Env, data: GameData, now = Date.now()): Promise<Response> {
  if (request.method === "GET" && kind === "plan") return json({ on: isOn(env) });
  if (request.method !== "POST") return fail(405, "method");
  if (!isOn(env)) return fail(503, "off");
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return fail(403, "origin");
  try {
    return await ask(kind, request, env, data, now);
  } catch (err) {
    // The database is down or over its free quota: without it there are no limits, so there are no calls.
    console.error("ask failed", err instanceof Error ? err.message : err);
    return fail(503, "down");
  }
}

const isOn = (env: Env) => !!env.ANTHROPIC_API_KEY && !!env.ASK_DB && env.ASK_ON !== "0";

async function ask(kind: Kind, request: Request, env: Env, data: GameData, now: number): Promise<Response> {
  const raw = await request.text();
  if (raw.length > 12_000) return fail(413, "too_long");
  let body: { question?: unknown; ids?: unknown };
  try {
    body = JSON.parse(raw) ?? {};
  } catch {
    return fail(400, "json");
  }
  const question = typeof body.question === "string" ? normalise(body.question) : "";
  if (question.length < 3) return fail(400, "question");
  if (question.length > MAX_QUESTION) return fail(400, "too_long");

  // The saved answer's key holds everything the AI saw. Someone who sends odd entries for a question
  // only ever changes the answer saved for those same odd entries.
  const ids = kind === "answer" ? pickIds(body.ids, data) : [];
  if (kind === "answer" && !ids.length) return fail(400, "ids");
  const db = env.ASK_DB!;
  const named = namedIn(question, data.names);
  const key = await sha([kind, kind === "plan" ? PLAN_VERSION : CHOOSE_VERSION, MODEL, question, data.version, ...ids].join("\n"));
  const final = kind === "plan" ? key : await sha(["write", WRITE_VERSION, key].join("\n"));
  const saved = await load<Plan | Answer>(db, final, now);
  if (saved) return json({ ...saved, saved: true });

  const limits = readLimits(env);
  const ip = network(request.headers.get("cf-connecting-ip") ?? "local");
  // The address itself is never stored: only a code that changes every day and can't be turned back without the key.
  const visitor = (await sha(`${env.ANTHROPIC_API_KEY}|${new Date(now).toISOString().slice(0, 10)}|${ip}`)).slice(0, 24);
  const visit = await countVisit(db, visitor, limits, now);
  if (visit !== "ok") return fail(429, visit === "minute" ? "slow_down" : "visitor_day");
  if (Math.random() < 0.02) await cleanUp(db, now);

  const asked = `Player's question: ${question}`;
  const run = <T>(c: Call<T>) => callAi(env, db, limits, now, c);
  if (kind === "plan") {
    const names = named.length ? `\n\nEntries with a name from the question (the player may mean them, or only the ordinary word):\n${named.map((id) => data.lines[id]).join("\n")}` : "";
    const plan = await run({ kind, system: planPrompt(data.classes), user: asked + names, maxTokens: 1500, schema: PLAN_SCHEMA, timeout: 25_000, read: readPlan });
    if ("failed" in plan) return plan.failed;
    await save(db, final, plan.result, now);
    return json(plan.result);
  }

  let picks = await load<string[]>(db, key, now);
  if (!picks) {
    const names = named.length ? `\nNames in it that are entries: ${[...new Set(named.map((id) => data.lines[id].split(" (")[0]))].join(", ")}` : "";
    const user = `${asked}${names}\n\nEntries:\n${ids.map((id, i) => `${i + 1}. ${data.lines[id]}`).join("\n")}`;
    const chosen = await run({ kind: "choose", system: CHOOSE_PROMPT, user, maxTokens: 3000, schema: CHOOSE_SCHEMA, timeout: 25_000, read: (text) => readPicks(text, ids, data) });
    if ("failed" in chosen) return chosen.failed;
    picks = chosen.result;
    await save(db, key, picks, now);
  }
  const others = named.filter((id) => !picks.includes(id)).map((id) => data.lines[id]);
  const written = await run({
    kind: "write",
    system: WRITE_PROMPT,
    user: `${asked}${others.length ? `\n\nGame text of what the player names:\n${others.join("\n")}` : ""}\n\nPicks:\n${picks.map((id, i) => `${i + 1}. ${data.lines[id]}`).join("\n")}`,
    maxTokens: 3000,
    schema: WRITE_SCHEMA,
    timeout: 20_000,
    read: (text) => readAnswer(text, picks),
  });
  // Without the words the player still gets the picks and their game text.
  if ("failed" in written) return json({ summary: "", picks: picks.map((id) => ({ id, why: "" })) });
  if (written.result.picks.length) await save(db, final, written.result, now);
  return json(written.result);
}

async function load<T>(db: Db, key: string, now: number): Promise<T | null> {
  const row = await db.prepare("SELECT json FROM answers WHERE key = ?1 AND expires > ?2").bind(key, now).first<{ json: string }>();
  return row && (JSON.parse(row.json) as T);
}
const save = (db: Db, key: string, value: unknown, now: number) => db.prepare("INSERT OR REPLACE INTO answers (key, json, expires) VALUES (?1, ?2, ?3)").bind(key, JSON.stringify(value), now + KEEP_MS).run();

interface Call<T> {
  kind: "plan" | "choose" | "write";
  system: string;
  user: string;
  maxTokens: number;
  schema: Record<string, unknown>;
  timeout: number;
  read: (text: string) => T | null;
}

/** One paid call: sets the money aside first, then counts what it really cost. */
async function callAi<T>(env: Env, db: Db, limits: Limits, now: number, c: Call<T>): Promise<{ result: T } | { failed: Response }> {
  // Two characters a token is well above what English takes, so the real cost always fits in what is set aside.
  const reserved = Math.ceil((c.system.length + c.user.length) / 2 + 500) * IN + c.maxTokens * OUT;
  const held = await reserve(db, reserved, limits, now);
  if (!held) return { failed: fail(429, "budget") };

  const started = Date.now();
  let cost = reserved;
  let usage: Anthropic.Usage | null = null;
  let outcome = "error";
  let result: T | null = null;
  try {
    // No automatic retries: each one could be billed on top of the amount set aside.
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: c.timeout, ...(env.ASK_BASE_URL ? { baseURL: env.ASK_BASE_URL } : {}) });
    const reply = await client.messages.create({
      model: MODEL,
      max_tokens: c.maxTokens,
      system: c.system,
      messages: [{ role: "user", content: c.user }],
      output_config: { effort: "low", format: { type: "json_schema", schema: c.schema } },
    });
    usage = reply.usage;
    cost = usage.input_tokens * IN + usage.output_tokens * OUT;
    outcome = reply.stop_reason ?? "none";
    if (reply.stop_reason === "end_turn") {
      result = c.read(reply.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
      if (!result) outcome = "bad_json";
    }
  } catch (err) {
    // An error answer from the API isn't billed. A timeout might be, so the full amount stays counted.
    if (err instanceof Anthropic.APIError && typeof err.status === "number") {
      cost = 0;
      outcome = `http_${err.status}`;
    }
    console.error("ask", c.kind, outcome, err instanceof Error ? err.name : "");
  }
  await settle(db, held, reserved, cost);
  await db
    .prepare("INSERT INTO calls (at, kind, tokens_in, tokens_out, nanos, ms, outcome) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(now, c.kind, usage?.input_tokens ?? 0, usage?.output_tokens ?? 0, cost, Date.now() - started, outcome)
    .run();
  return result ? { result } : { failed: fail(outcome === "refusal" ? 422 : 502, outcome === "refusal" ? "refused" : "down") };
}

/** Known entries only, in one fixed order, cut to what fits. */
export function pickIds(ids: unknown, data: GameData): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  let chars = 0;
  for (const id of new Set(ids)) {
    if (typeof id !== "string" || !Object.hasOwn(data.lines, id)) continue;
    chars += data.lines[id].length + 6;
    if (out.length >= MAX_ENTRIES || chars > MAX_CHARS) break;
    out.push(id);
  }
  return out.sort();
}

// The AI sometimes cites an entry by its number in the list: "Pure Energy (42)". Players never see that list.
const uncite = (s: string) => s.replace(/\s*[([]#?\d{1,3}(?:,\s*#?\d{1,3})*[)\]]/g, "").trim();
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function readPlan(text: string): Plan | null {
  const v = parse(text) as Partial<Plan> | null;
  if (!v || typeof v.on_topic !== "boolean" || !Array.isArray(v.searches)) return null;
  const searches = v.searches.filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => clip(s.trim(), 100)).slice(0, MAX_SEARCHES);
  return v.on_topic && searches.length ? { on_topic: true, searches } : { on_topic: false, searches: [] };
}

const nameOf = (line: unknown) => String(line ?? "").split(" (")[0].trim().toLowerCase();

/** At least one pick, or null: advice without a pick is worth another try. */
export function readPicks(text: string, ids: string[], data: GameData): string[] | null {
  const v = parse(text) as { picks?: unknown } | null;
  if (!v || !Array.isArray(v.picks)) return null;
  const picks = new Set<string>();
  for (const p of v.picks as { n?: unknown; name?: unknown }[]) {
    // Number and name must agree. When the number is off by a line, the name decides.
    const at = typeof p?.n === "number" ? ids[p.n - 1] : undefined;
    const id = at && nameOf(data.lines[at]) === nameOf(p.name) ? at : ids.find((x) => nameOf(data.lines[x]) === nameOf(p?.name));
    if (id) picks.add(id);
  }
  return picks.size ? [...picks].slice(0, MAX_PICKS) : null;
}

/** The words for the chosen picks. One the AI said nothing about is shown without words. */
export function readAnswer(text: string, ids: string[]): Answer | null {
  const v = parse(text) as { summary?: unknown; picks?: unknown } | null;
  if (!v || typeof v.summary !== "string" || !v.summary.trim() || !Array.isArray(v.picks)) return null;
  const notes = new Map((v.picks as { n?: unknown; keep?: unknown; why?: unknown }[]).map((p) => [p?.n, p]));
  const picks = ids.flatMap((id, i) => {
    const note = notes.get(i + 1);
    return note?.keep === false ? [] : [{ id, why: typeof note?.why === "string" ? clip(uncite(note.why), 300) : "" }];
  });
  return { summary: clip(uncite(v.summary), 700), picks };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
