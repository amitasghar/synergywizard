// Everything that keeps the AI cheap: a daily and a monthly spending cap for the whole site, and a limit per visitor.
// Checked in the database before any paid call, so nothing the page does can get around it.

/** The part of Cloudflare D1 used here. */
export interface Db {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<unknown>;
}
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Limits {
  dayNanos: number;
  monthNanos: number;
  /** Paid calls per visitor. One question is two calls: plan and answer. */
  visitorDay: number;
  visitorMinute: number;
}

const usd = (v: string | undefined, fallback: number, max: number) => Math.round(num(v, fallback, max) * 1e9);
/** A missing, broken or oversized setting never raises a limit above `max`. */
function num(v: string | undefined, fallback: number, max: number): number {
  const n = v === undefined || v.trim() === "" ? fallback : Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
}

export function readLimits(env: Record<string, unknown>): Limits {
  const s = (k: string) => (typeof env[k] === "string" ? (env[k] as string) : undefined);
  return {
    dayNanos: usd(s("ASK_DAY_USD"), 0.5, 5),
    monthNanos: usd(s("ASK_MONTH_USD"), 5, 25),
    visitorDay: num(s("ASK_VISITOR_DAY"), 20, 1000),
    visitorMinute: num(s("ASK_VISITOR_MINUTE"), 6, 100),
  };
}

const day = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Counts one call for this visitor. False = over a limit. */
export async function countVisit(db: Db, visitor: string, limits: Limits, now: number): Promise<"ok" | "minute" | "day"> {
  const bump = async (key: string, ttl: number) =>
    (await db
      .prepare("INSERT INTO visits (key, n, expires) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n")
      .bind(key, now + ttl)
      .first<{ n: number }>())!.n;
  if ((await bump(`m:${Math.floor(now / 60_000)}:${visitor}`, 120_000)) > limits.visitorMinute) return "minute";
  if ((await bump(`d:${day(now)}:${visitor}`, 86_400_000)) > limits.visitorDay) return "day";
  return "ok";
}

/** Sets the most a call can cost aside, in one statement, so calls at the same moment can't pass a cap together. */
export async function reserve(db: Db, nanos: number, limits: Limits, now: number): Promise<string[] | null> {
  const keys = [day(now), day(now).slice(0, 7)];
  await db.prepare("INSERT OR IGNORE INTO spend (key, nanos) VALUES (?1, 0), (?2, 0)").bind(...keys).run();
  const { meta } = await db
    .prepare(
      `UPDATE spend SET nanos = nanos + ?3 WHERE key IN (?1, ?2) AND NOT EXISTS (
         SELECT 1 FROM spend WHERE (key = ?1 AND nanos + ?3 > ?4) OR (key = ?2 AND nanos + ?3 > ?5))`,
    )
    .bind(...keys, nanos, limits.dayNanos, limits.monthNanos)
    .run();
  return meta.changes >= 2 ? keys : null;
}

/** Replaces the amount set aside with what the call really cost. */
export async function settle(db: Db, keys: string[], reserved: number, actual: number): Promise<void> {
  await db.prepare("UPDATE spend SET nanos = MAX(0, nanos + ?3) WHERE key IN (?1, ?2)").bind(...keys, actual - reserved).run();
}

export async function cleanUp(db: Db, now: number): Promise<void> {
  await db.batch([db.prepare("DELETE FROM visits WHERE expires < ?1").bind(now), db.prepare("DELETE FROM answers WHERE expires < ?1").bind(now)]);
}
