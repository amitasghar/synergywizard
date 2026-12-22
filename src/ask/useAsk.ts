import { useCallback, useRef, useState } from "react";
import { track } from "../api/analytics.ts";
import type { Filters, SearchIndex } from "../search/search.ts";
import { gather } from "./gather.ts";

/** Only builds made with VITE_ASK=1 show the button. */
export const ASK_BUILT = import.meta.env.VITE_ASK === "1";
export const MAX_QUESTION = 200;

export interface AskAnswer {
  summary: string;
  picks: { id: string; why: string }[];
}
export type AskState =
  | { status: "idle" }
  | { status: "planning" | "searching" | "answering"; question: string }
  | { status: "done"; question: string; answer: AskAnswer }
  | { status: "failed"; question: string; message: string };

const MESSAGES: Record<string, string> = {
  slow_down: "That was quick! Wait a minute, then ask again.",
  visitor_day: "You've used today's questions. They come back tomorrow. The normal search below still works.",
  budget: "The Wizard has answered all the questions we can pay for today. The normal search below still works.",
  too_long: `Keep the question under ${MAX_QUESTION} letters.`,
  off: "The Wizard is resting. The normal search below still works.",
  off_topic: "The Wizard only answers questions about Path of Exile 2 builds.",
};
const DOWN = "The Wizard couldn't answer that one. The normal search below still works.";

class AskError extends Error {}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(35_000) });
  const data = (await res.json().catch(() => ({ error: "down" }))) as T & { error?: string };
  if (!res.ok || data.error) throw new AskError(data.error ?? "down");
  return data;
}

export function useAsk(index: SearchIndex | null, embed: (text: string) => Promise<number[]>) {
  const [state, setState] = useState<AskState>({ status: "idle" });
  const turn = useRef(0);
  const ask = useCallback(
    async (raw: string, filters: Filters) => {
      const question = raw.trim();
      if (!index || question.length < 3) return;
      const mine = ++turn.current;
      const show = (s: AskState) => mine === turn.current && setState(s);
      const started = performance.now();
      const done = (outcome: string) => track("ask", { search_term: question, outcome, seconds: Math.round((performance.now() - started) / 100) / 10 });
      show({ status: "planning", question });
      try {
        if (question.length > MAX_QUESTION) throw new AskError("too_long");
        const plan = await post<{ on_topic: boolean; searches: string[] }>("/api/ask/plan", { question });
        if (!plan.on_topic) throw new AskError("off_topic");
        show({ status: "searching", question });
        const ids = await gather(index, question, plan.searches, filters, embed);
        if (mine !== turn.current) return; // asked something else meanwhile: don't pay for this answer
        show({ status: "answering", question });
        const answer = await post<AskAnswer>("/api/ask/answer", { question, ids });
        show({ status: "done", question, answer });
        done("ok");
      } catch (err) {
        const code = err instanceof AskError ? err.message : "down";
        show({ status: "failed", question, message: MESSAGES[code] ?? DOWN });
        done(code);
      }
    },
    [index, embed],
  );
  const reset = useCallback(() => {
    turn.current++;
    setState({ status: "idle" });
  }, []);
  return { state, ask, reset };
}
