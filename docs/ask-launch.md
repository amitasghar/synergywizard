# Launching "Ask the Wizard" on synergywizard.com

It is off there until every step below is done. Each step needs the owner's yes.

1. **Results looked at.** 50-question run on the preview (`npm run ask:eval`): quality, speed, cost per question.
2. **Privacy page** (90sgamer.com/privacy, separate repo) has the text below. Publish it first.
3. **Database:** `npx wrangler d1 create synergywizard-ask`, then
   `npx wrangler d1 execute synergywizard-ask --remote --file server/schema.sql`, then add to `wrangler.toml`:

   ```toml
   [[env.production.d1_databases]]
   binding = "ASK_DB"
   database_name = "synergywizard-ask"
   database_id = "<id>"
   ```
4. **Key:** the owner adds `ANTHROPIC_API_KEY` as a secret for the **Production** environment in Cloudflare.
5. **Switch on:** `ASK_ON = "1"` under `[env.production.vars]`, and `ASK_LIVE = true` in `scripts/build-site.mjs`.
6. **What's new** entry below, with the date of the day.
7. Merge, push, `npm run deploy`. Ask one question on the live site and check the `calls` table.

**Turning it off:** set both switches in step 5 back and deploy. Deleting the key in the Claude Console stops all spending at once.

## Privacy page text

> **Ask the Wizard**
> When you press "Ask the Wizard" on Synergy Wizard, or press Enter on a longer question, your question is sent to
> Anthropic, the company behind the Claude AI, which writes the answer. We don't send your name, email or internet
> address with it, but please don't type anything private. We save the AI's answer for up to 30 days so the same question
> doesn't cost us twice, without your question or who asked. To limit how many questions one visitor can ask, we count them
> under a scrambled (hashed) version of your internet address that changes every day. If analytics is on, Google Analytics
> also counts the question, the same as a normal search. Normal searches are not sent to the AI.

## What's new text

> 🧙 New: Ask the Wizard. Type a build question in your own words ("how do I keep my minions alive on a witch?") and press
> Ask the Wizard. An AI searches the current patch's gems, passives and uniques, picks the ones that fit and says why. It
> can be wrong, so check the card. There is a daily limit; the normal search works as before.
