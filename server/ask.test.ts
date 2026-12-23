import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handle, network, normalise, pickIds, readAnswer, readPicks, readPlan, type Env, type GameData } from "./ask.ts";
import { readLimits, reserve, settle, type Db, type Statement } from "./limits.ts";

// This Vite's resolver doesn't know node:sqlite yet, so it is fetched from Node directly.
interface Sqlite { exec(sql: string): void; prepare(sql: string): { get(...v: string[]): unknown; all(): unknown[]; run(...v: string[]): { changes: number | bigint } } }
const { DatabaseSync } = (process as unknown as { getBuiltinModule(id: string): { DatabaseSync: new (path: string) => Sqlite } }).getBuiltinModule("node:sqlite");

/** D1's interface over an in-memory SQLite, which is the engine D1 runs. */
function memoryDb(): Db & { all: (sql: string) => Record<string, unknown>[] } {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("server/schema.sql", "utf8"));
  const prepare = (sql: string, args: unknown[] = []): Statement => ({
    bind: (...v) => prepare(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...(args as string[])) as T) ?? null,
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...(args as string[])).changes) } }),
  });
  return { prepare, batch: async (s) => { for (const x of s) await x.run(); }, all: (sql) => db.prepare(sql).all() as Record<string, unknown>[] };
}

const data: GameData = { version: "1", classes: "Duelist (Knight)", names: [["beta", "b"]], lines: { a: "Alpha", b: "Beta", c: "Gamma" } };
const NOW = Date.UTC(2026, 11, 22, 12);

let server: Server;
let base = "";
let calls = 0;
let sent = "";
let reply: () => { status: number; body: unknown };
const message = (out: unknown, stop = "end_turn") => ({
  status: 200,
  body: { id: "m", type: "message", role: "assistant", model: "x", stop_reason: stop, stop_sequence: null, content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: JSON.stringify(out) }], usage: { input_tokens: 1000, output_tokens: 200 } },
});
const writing = () => sent.includes("You explain build advice");
/** Answers the first call with the picks and the second with the words. */
const chooseThenWrite = (names: [number, string][], words: unknown) => () => message(writing() ? words : { picks: names.map(([n, name]) => ({ n, name })) });
const PLAN = { on_topic: true, searches: ["one", "two"] };
const COST = 1000 * 100 + 200 * 500;

beforeAll(async () => {
  server = createServer((req, res) => {
    sent = "";
    req.on("data", (d) => (sent += d)).on("end", () => {
      calls++;
      const r = reply();
      res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

let db: ReturnType<typeof memoryDb>;
let env: Env;
beforeEach(() => {
  db = memoryDb();
  calls = 0;
  reply = () => message(PLAN);
  env = { ANTHROPIC_API_KEY: "test", ASK_DB: db, ASK_BASE_URL: base };
});
const post = (kind: "plan" | "answer", body: unknown, over: Partial<Env> = {}, ip = "1.2.3.4", now = NOW, headers = {}) =>
  handle(kind, new Request("https://x.test/api", { method: "POST", body: JSON.stringify(body), headers: { "cf-connecting-ip": ip, ...headers } }), { ...env, ...over }, data, now);
const spent = () => Object.fromEntries(db.all("SELECT key, nanos FROM spend").map((r) => [r.key, r.nanos]));

describe("spending", () => {
  it("counts what a call really cost, by day and month", async () => {
    expect((await post("plan", { question: "best bleed support" })).status).toBe(200);
    expect(spent()).toEqual({ "2026-12-22": COST, "2026-12": COST });
  });
  it("answers a repeated question for free, however it is typed", async () => {
    await post("plan", { question: "Best bleed support?" });
    const again = await post("plan", { question: "  best  BLEED support " }, {}, "9.9.9.9");
    expect(await again.json()).toMatchObject({ saved: true, searches: ["one", "two"] });
    expect(calls).toBe(1);
  });
  it("makes no call once the day's or the month's cap would be passed", async () => {
    for (const cap of [{ ASK_DAY_USD: "0.0001" }, { ASK_MONTH_USD: "0.0001" }]) {
      const res = await post("plan", { question: "best bleed support" }, cap);
      expect([res.status, await res.json()]).toEqual([429, { error: "budget" }]);
    }
    expect(calls).toBe(0);
  });
  it("never passes the cap when many ask at once", async () => {
    const limits = { ...readLimits({}), dayNanos: 1000, monthNanos: 5000 };
    const held = await Promise.all(Array.from({ length: 50 }, () => reserve(db, 300, limits, NOW)));
    expect(held.filter(Boolean)).toHaveLength(3);
    await settle(db, held.find(Boolean)!, 300, 100);
    expect(spent()["2026-12-22"]).toBe(700);
  });
  it("keeps the month's cap across days", async () => {
    const limits = { ...readLimits({}), dayNanos: 1000, monthNanos: 1500 };
    expect(await reserve(db, 1000, limits, NOW)).toBeTruthy();
    expect(await reserve(db, 1000, limits, NOW + 86_400_000)).toBeNull();
  });
  it("gives the money back when the API refuses the call, and does not retry", async () => {
    reply = () => ({ status: 529, body: { type: "error", error: { type: "overloaded_error", message: "x" } } });
    expect((await post("plan", { question: "best bleed support" })).status).toBe(502);
    expect(calls).toBe(1);
    expect(spent()["2026-12-22"]).toBe(0);
  });
  it("still counts a reply that can't be used, and doesn't save it", async () => {
    for (const stop of ["max_tokens", "refusal", "schema_enforcement_failed"]) {
      reply = () => message(PLAN, stop);
      expect((await post("plan", { question: "best bleed support" })).status).toBeGreaterThan(400);
    }
    expect(spent()["2026-12-22"]).toBe(3 * COST);
    expect(db.all("SELECT * FROM answers")).toHaveLength(0);
  });
  it("ignores broken or oversized settings", () => {
    expect(readLimits({ ASK_DAY_USD: "lots", ASK_MONTH_USD: "9999", ASK_VISITOR_DAY: "" })).toMatchObject({ dayNanos: 0.5e9, monthNanos: 25e9, visitorDay: 20 });
  });
});

describe("visitors", () => {
  it("limits each one by the minute and by the day", async () => {
    const ask = (i: number, now: number, ip?: string) => post("plan", { question: `question number ${i}` }, {}, ip, now).then(async (r) => (r.ok ? "ok" : ((await r.json()) as { error: string }).error));
    const minute = [];
    for (let i = 0; i < 7; i++) minute.push(await ask(i, NOW));
    expect(minute).toEqual([...Array(6).fill("ok"), "slow_down"]);
    expect(await ask(50, NOW, "5.5.5.5")).toBe("ok");
    const day = [];
    for (let i = 10; i < 26; i++) day.push(await ask(i, NOW + i * 60_000));
    expect(day.filter((x) => x === "ok")).toHaveLength(14); // 20 minus the 6 above
    expect(day.at(-1)).toBe("visitor_day");
  });
  it("counts an IPv6 home as one, and stores no address or question", async () => {
    expect(network("2001:db8:0:1::5")).toBe(network("2001:0db8:0000:0001:aaaa:bbbb:cccc:dddd"));
    expect(network("2001:db8:0:1::5")).not.toBe(network("2001:db8:0:2::5"));
    await post("plan", { question: "secret question" }, {}, "77.88.99.11");
    const all = JSON.stringify(["visits", "calls", "answers", "spend"].map((t) => db.all(`SELECT * FROM ${t}`)));
    expect(all).not.toMatch(/77\.88|secret/);
  });
});

describe("requests", () => {
  it("is off without a key, without a database or when switched off", async () => {
    for (const over of [{ ANTHROPIC_API_KEY: undefined }, { ASK_DB: undefined }, { ASK_ON: "0" }]) expect((await post("plan", { question: "best bleed" }, over)).status).toBe(503);
  });
  it("turns away other sites, long questions and junk", async () => {
    expect((await post("plan", { question: "best bleed" }, {}, "1.1.1.1", NOW, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post("plan", { question: "x".repeat(201) })).status).toBe(400);
    expect((await post("plan", null)).status).toBe(400);
    expect((await post("answer", { question: "best bleed", ids: ["nope", "__proto__", 4] })).status).toBe(400);
    expect(calls).toBe(0);
  });
  it("shows the AI what the player names", async () => {
    await post("plan", { question: "what goes with beta" });
    expect(sent).toMatch(/Entries with a name from the question[^"]*Beta/);
    await post("plan", { question: "alphabeta soup" });
    expect(sent).not.toContain("Entries with a name");
  });
  it("answers with real entries only", async () => {
    reply = chooseThenWrite([[2, "Beta"], [2, "Beta"], [1, "gamma (notable)"], [9, "Delta"]], { summary: "Take Beta.", picks: [{ n: 1, keep: true, why: "fits" }, { n: 2, keep: true, why: "wrong number" }, { n: 3, keep: true, why: "made up" }] });
    const res = await post("answer", { question: "best bleed", ids: ["c", "b", "a", "zzz"] });
    expect(await res.json()).toEqual({ summary: "Take Beta.", picks: [{ id: "b", why: "fits" }, { id: "c", why: "wrong number" }] });
  });
  it("still gives the picks when the words fail, and pays only for the words next time", async () => {
    const names: [number, string][] = [[1, "Alpha"], [2, "Beta"], [3, "Gamma"]];
    const ask = () => post("answer", { question: "best bleed", ids: ["a", "b", "c"] }).then((r) => r.json());
    reply = () => (writing() ? { status: 529, body: {} } : chooseThenWrite(names, null)());
    expect(await ask()).toEqual({ summary: "", picks: [{ id: "a", why: "" }, { id: "b", why: "" }, { id: "c", why: "" }] });
    expect(calls).toBe(2);
    reply = chooseThenWrite(names, { summary: "Take Alpha.", picks: [{ n: 1, keep: true, why: "on kill only" }, { n: 2, keep: false, why: "" }] });
    const good = { summary: "Take Alpha.", picks: [{ id: "a", why: "on kill only" }, { id: "c", why: "" }] };
    expect(await ask()).toEqual(good);
    expect(calls).toBe(3);
    expect(await ask()).toEqual({ ...good, saved: true });
    expect(calls).toBe(3);
  });
  it("doesn't let odd entries change the answer others get", async () => {
    reply = chooseThenWrite([[1, "Gamma"]], { summary: "Poor.", picks: [] });
    await post("answer", { question: "best bleed", ids: ["c"] });
    reply = chooseThenWrite([[1, "Alpha"]], { summary: "Good.", picks: [{ n: 1, keep: true, why: "fits" }] });
    expect(await (await post("answer", { question: "best bleed", ids: ["b", "a"] })).json()).toMatchObject({ summary: "Good." });
    expect(await (await post("answer", { question: "best bleed", ids: ["a", "b"] })).json()).toMatchObject({ summary: "Good.", saved: true });
  });
  it("reads replies defensively", () => {
    expect(readPlan("not json")).toBeNull();
    expect(readPlan('{"on_topic":false,"searches":["x"]}')).toEqual({ on_topic: false, searches: [] });
    expect(readPlan(JSON.stringify({ on_topic: true, searches: Array(20).fill("x") }))!.searches).toHaveLength(6);
    expect(readPicks('{"picks":[null,{"n":1,"name":"Delta"}]}', ["a"], data)).toBeNull();
    expect(readAnswer('{"summary":" ","picks":[]}', [])).toBeNull();
    expect(readAnswer('{"summary":"x","picks":[null]}', ["a"])).toEqual({ summary: "x", picks: [{ id: "a", why: "" }] });
    expect(readAnswer(JSON.stringify({ summary: "Take Alpha (12) and Beta [3], for (20-30)% more.", picks: [] }), [])!.summary).toBe("Take Alpha and Beta, for (20-30)% more.");
    expect(normalise("What’s\u0000 best?!")).toBe("what’s best");
    expect(pickIds(["b", "a", "b"], data)).toEqual(["a", "b"]);
  });
});
