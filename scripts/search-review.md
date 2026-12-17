# Weekly search review

Players' own searches decide what gets fixed. Nothing here claims what the meta is: LLM knowledge of PoE2 is out of date, and
poe.ninja's builds data is not open to third parties (only its economy API is; checked 2026-12-13).

## Every week (a Claude Code session, Sonnet-tier is enough)

1. `GA_KEY_FILE=... GA_PROPERTY_ID=... node scripts/weak-searches.mjs` → `F:/tmp/claude/weak-searches.json`
   (the 50 weakest: no entry has all the words first, then lowest top score; only terms searched 3+ times). Never commit this file.
   Most listed searches will be fine; about 1 in 5 is a real miss.
2. For each weak search: run it on the local site and decide what it should find. First ask whether the query has
   structure the search did not read (a kind, a named skill, a class, a weapon: see `docs/search-design.md`). If so the fix
   is a slot in `src/search/intent.ts` with a generated template in the probe, not a special case. Otherwise fix it the
   narrowest way: a player word in `PLAYER_WORDS` (search.ts), a rule like users.ts, or better questions for the right entry in `datagen/enrich.json`.
   Questions must come from the entry's own game text: no meta claims ("strong", "league starter").
3. Top up questions for new or changed entries: `node datagen/enrich-cli.ts todo F:/tmp/claude/enrich-todo`, Haiku agents with
   `datagen/enrich-prompt.md`, then `merge` and `embed`.
4. Add each fixed search to the tests, run `npm test`, `npm run probe` and the scoring harness (`F:/tmp/claude/search-fix/enrich/score.ts`); nothing may drop.
   If the miss is a wording rather than one term ("X spender", "... for my titan"), add it as a template in `scripts/search-probe.ts`
   so it is checked for every mechanic from then on, and `npm run probe:update` once it passes.
5. Open a PR (or push a branch). Deploy only when the owner says so.

## Before players find it

- `npm run probe` (under a minute): every mechanic the tagger reads from the data, asked for in every wording in
  `scripts/search-probe.ts`, with class / ascendancy names and kind words added; and every slot the search reads a
  query into (supports for every skill gem, every class and ascendancy, every kind word). Fails when a wording gets worse than
  `scripts/search-probe.baseline.json`, or a must-pass wording fails more than 10%. The data cron runs it on new data
  before publishing.
- `src/search/lint.test.ts` (part of `npm test`): word forms that do not find their base word, player verbs the query side
  does not read, and words the game uses as verbs that the tagger does not know.
- All verbs live in one table, `VERBS` in `src/search/mechanics.ts`. Add a word there, not in several lists.

## One-time setup (owner)

- GA4 Admin → Custom definitions → Create custom dimension (scope Event) for each of `search_term`, `literal_hits`, `top_score`,
  `rule`. They only collect from the day they are registered.
- Google Cloud: create a service account, enable the "Google Analytics Data API", download its JSON key to a folder outside the
  repo, and add the service account's email as a Viewer in GA4 Admin → Property access management.
- Note the numeric property id (GA4 Admin → Property details).
