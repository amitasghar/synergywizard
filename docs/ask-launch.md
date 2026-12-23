# "Ask the Wizard" on synergywizard.com

Live since 2026-12-23. The AI only picks entries; it writes no advice. In the last 50-question test its picks beat the
normal search on 45 of 48 questions, but 19 of 48 answers had a wrong statement in the AI's own words, so those were
dropped (the last version with words is commit ff8bba1 and its follow-up).

**Turning it off:** set `ASK_ON = "0"` under `[env.production.vars]` in `wrangler.toml` and `ASK_LIVE = false` in
`scripts/build-site.mjs`, then push and deploy. Deleting the key in the Claude Console stops all spending at once.

**Spending:** limits are in `wrangler.toml`. What was spent and how the calls went:
`npx wrangler d1 execute synergywizard-ask --remote --command "SELECT * FROM spend"` (nano-dollars), and the `calls` table.

**Testing changes:** `npm run deploy:ask-preview`, wait a minute, `npm run ask:eval`. The preview has its own database and cap.

## Privacy page text (90sgamer.com/privacy, separate repo; the same facts are under the button on the site)

> **Ask the Wizard**
> When you press "Ask the Wizard" on Synergy Wizard, or press Enter on a search of three words or more, your question is
> sent to Anthropic, the company behind the Claude AI, which picks the results. We don't send your name, email or internet
> address with it, but please don't type anything private. We save the picks for up to 30 days so the same question
> doesn't cost us twice, without your question or who asked. To limit how many questions one visitor can ask, we count them
> under a scrambled (hashed) version of your internet address that changes every day. If analytics is on, Google Analytics
> also counts the question, the same as a normal search. Normal searches are not sent to the AI.
