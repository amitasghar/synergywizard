# Weekly search review

Players' own searches decide what gets fixed. Nothing here claims what the meta is: LLM knowledge of PoE2 is out of date, and
poe.ninja's builds data is not open to third parties (only its economy API is; checked 2026-12-13).

## Every week (a Claude Code session, Sonnet-tier is enough)

1. `GA_KEY_FILE=... GA_PROPERTY_ID=... node scripts/weak-searches.mjs` → `F:/tmp/claude/weak-searches.json`
   (the 50 weakest: no entry has all the words first, then lowest top score; only terms searched 3+ times). Never commit this file.
   Most listed searches will be fine; about 1 in 5 is a real miss.
2. For each weak search: run it on the local site, decide what it should find, then fix it the narrowest way:
   a player word in `PLAYER_WORDS` (search.ts), a rule like users.ts, or better questions for the right entry in `datagen/enrich.json`.
   Questions must come from the entry's own game text: no meta claims ("strong", "league starter").
3. Top up questions for new or changed entries: `node datagen/enrich-cli.ts todo F:/tmp/claude/enrich-todo`, Haiku agents with
   `datagen/enrich-prompt.md`, then `merge` and `embed`.
4. Add each fixed search to the tests, run `npm test` and the scoring harness (`F:/tmp/claude/search-fix/enrich/score.ts`); nothing may drop.
5. Open a PR (or push a branch). Deploy only when the owner says so.

## One-time setup (owner)

- GA4 Admin → Custom definitions → Create custom dimension (scope Event) for each of `search_term`, `literal_hits`, `top_score`,
  `rule`. They only collect from the day they are registered.
- Google Cloud: create a service account, enable the "Google Analytics Data API", download its JSON key to a folder outside the
  repo, and add the service account's email as a Viewer in GA4 Admin → Property access management.
- Note the numeric property id (GA4 Admin → Property details).
