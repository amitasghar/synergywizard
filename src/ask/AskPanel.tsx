import React, { useState } from "react";
import { track } from "../api/analytics.ts";
import type { AskState } from "./useAsk.ts";
import type { Entity } from "../data/types.ts";

const STEP = { planning: "Reading your question…", searching: "Looking through the game data…", answering: "Choosing the best picks…" };

interface Props {
  state: AskState;
  byId: Map<string, Entity>;
  card: (entity: Entity, why: string) => React.ReactNode;
  onClose: () => void;
}

/** The AI's answer, above the normal results. */
export function AskPanel({ state, byId, card, onClose }: Props): React.ReactElement | null {
  const [rated, setRated] = useState("");
  if (state.status === "idle") return null;
  const rate = (good: boolean) => {
    track("ask_rate", { search_term: state.question, good });
    setRated(state.question);
  };
  return (
    <section className="ask-panel" aria-label="The Wizard's answer" aria-live="polite">
      <div className="flex items-start gap-2 px-3 sm:px-4 py-2.5">
        <span aria-hidden="true" className="text-[22px] leading-none">🧙</span>
        <p className="m-0 flex-1 min-w-0 font-prose text-[15px] leading-[1.55]">
          {state.status === "done" ? state.answer.summary || "These fit your question best:" : state.status === "failed" ? state.message : <span className="ask-busy">{STEP[state.status]}</span>}
        </p>
        <button type="button" className="link-btn !min-w-0" onClick={onClose} aria-label="Close the answer">✕</button>
      </div>
      {state.status === "done" && (
        <>
          {state.answer.picks.length > 0 && (
            <div className="bg-white border-y border-[#b8860b]">
              {state.answer.picks.map((p) => {
                const e = byId.get(p.id);
                return e ? card(e, p.why) : null;
              })}
            </div>
          )}
          <p className="m-0 px-3 sm:px-4 py-1.5 text-[12px] font-ui text-[#444] flex flex-wrap items-center gap-x-2">
            <span>AI answer from the game data. It can be wrong, so check the entry text.</span>
            {rated === state.question ? (
              <span>Thanks!</span>
            ) : (
              <span>
                Good answer?
                <button type="button" className="link-btn" onClick={() => rate(true)}>👍 Yes</button>
                <button type="button" className="link-btn" onClick={() => rate(false)}>👎 No</button>
              </span>
            )}
          </p>
        </>
      )}
    </section>
  );
}
