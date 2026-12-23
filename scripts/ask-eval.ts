// Asks every question in ask-questions.json the way the page does, through a deployed preview or a local server, and
// writes the answers, today's plain search results and the timings to a file for judging. Costs real money (well under $1).
//   node scripts/ask-eval.ts https://ask-wizard.synergywizard.pages.dev F:/tmp/claude/ask/eval.json [how many]
import { readFileSync, writeFileSync } from "node:fs";
import { gather } from "../src/ask/gather.ts";
import { buildIndex, emptyFilters, rankText, search } from "../src/search/search.ts";
import { line } from "./ask-lines.ts";

const [url, out, count] = process.argv.slice(2);
if (!url || !out) throw new Error("usage: node scripts/ask-eval.ts <site> <output file> [how many]");
const bytes = (f: string) => new Int8Array(readFileSync(`public/data/${f}`).buffer.slice(0) as ArrayBuffer);
const index = buildIndex(JSON.parse(readFileSync("public/data/poe2.json", "utf8")), bytes("poe2.vec"), bytes("poe2.q.vec"));
const byId = new Map(index.dataset.entities.map((e) => [e.id, e]));
const { pipeline, env } = await import("@xenova/transformers");
env.allowLocalModels = false;
const model = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { quantized: true });
const embed = async (t: string) => (await model([t] as never, { pooling: "mean", normalize: true })).data as Float32Array;

const post = async (path: string, body: unknown) => {
  const t = performance.now();
  const res = await fetch(`${url.replace(/\/$/, "")}/api/ask/${path}`, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(55_000) });
  return { status: res.status, body: await res.text().then((t) => { try { return JSON.parse(t); } catch { return { error: `${res.status} ${/error code:? *\d+|Error \d+/i.exec(t)?.[0] ?? ""} ${t.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 160)}` }; } }), s: (performance.now() - t) / 1000 };
};
const questions = (JSON.parse(readFileSync("scripts/ask-questions.json", "utf8")) as string[]).slice(0, Number(count) || undefined);
const results: Record<string, unknown>[] = [];
const seconds: number[] = [];
const next = questions.map((q, i) => [i, q] as const);
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = next.shift(); job; job = next.shift()) {
      const [i, q] = job;
      const text = rankText(index, q);
      const today = search(index, { query: q, filters: emptyFilters(), queryVector: text ? await embed(text) : null, limit: 8 }).hits.map((h) => line(h.entity));
      const plan = await post("plan", { question: q });
      if (plan.status !== 200 || !plan.body.on_topic) {
        results[i] = { q, today, plan: plan.body, seconds: [plan.s] };
        continue;
      }
      const ids = await gather(index, q, plan.body.searches, emptyFilters(), embed);
      const answer = await post("answer", { question: q, ids });
      // A number in the answer that none of its entries (nor the question) contains was made up.
      const seen = `${q} ${ids.map((id) => line(byId.get(id)!)).join(" ")}`;
      const said = answer.body.summary ? `${answer.body.summary} ${answer.body.picks.map((p: { why: string }) => p.why).join(" ")}` : "";
      const invented = [...new Set(said.match(/\d+(?:\.\d+)?/g) ?? [])].filter((n) => !seen.includes(n));
      if (!plan.body.saved && !answer.body.saved) seconds.push(plan.s + answer.s);
      results[i] = {
        q, today, searches: plan.body.searches, candidates: ids.length, seconds: [plan.s, answer.s], invented,
        ...(answer.body.error ? { error: answer.body.error } : { summary: answer.body.summary, picks: answer.body.picks.map((p: { id: string; why: string }) => ({ why: p.why, entry: line(byId.get(p.id)!) })) }),
      };
    }
  }),
);
writeFileSync(out, JSON.stringify(results, null, 1));
seconds.sort((a, b) => a - b);
const at = (p: number) => seconds[Math.floor((seconds.length - 1) * p)]?.toFixed(1);
console.log(`${results.length} questions, ${results.filter((r) => r.summary).length} answered, ${results.filter((r) => (r.plan as { on_topic?: boolean })?.on_topic === false).length} off topic, ${results.filter((r) => r.error || (r.plan as { error?: string })?.error).length} failed`);
console.log(`seconds for AI: median ${at(0.5)}, 90% within ${at(0.9)}, slowest ${at(1)}. Answers with a number not in the entries: ${results.filter((r) => (r.invented as string[])?.length).length}`);
