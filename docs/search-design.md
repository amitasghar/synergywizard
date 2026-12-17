# How the search understands a query

A query is read in two steps. The first is structure, the second is ranking; a miss is fixed in the step it belongs to.

## 1. Slots (`src/search/intent.ts`)

`parseIntent` reads the query into slots. Each slot is recognised from the data, and each one is a **filter**: an entry a
slot rules out is not listed, however well its words match.

| Slot | Read from | Filter |
| --- | --- | --- |
| kind | words for a kind, as the head of the request: "supports that …", "… uniques", "passive nodes with …", "skill gems" | only that kind (`SearchResult.kinds`; the page offers "show every kind") |
| scope: supports for a skill | a skill gem's name tied to the request: "supports for X", "X supports", "what should I link with X" | supports the game lets you socket with X (`canSupport`) |
| scope: target | "… for X" / "… with X" with no kind, or another kind | supports that can't go with X and skills that do their own damage are out |
| scope: skills for a user | "skills for my squire" (`users.ts`, the entry's own "Can only use …" line) | skills that entry can use |
| class | class and ascendancy names in the data | other classes' ascendancy nodes are out; an ascendancy name leaves only its own |
| rest | what the slots did not use | ranked by, step 2. `rankText()` is the text to embed |

What makes a slot sound:

- **The rule comes from the game files.** `canSupport` evaluates the support's `supportRule` (RePoE `support_gem.allowed_types`
  / `excluded_types`, a postfix expression) against the skill's `skillTypes` (`active_skill.types`), plus the weapon the
  support's own first sentence names. No list of supports or skills is kept in the code.
- **Names come from the data.** A skill added by a patch is recognised the day its data lands.
- **Ambiguity is measured, not listed.** A skill name that is also an everyday game word ("Detonate", "Wither": used in several other entries)
  only counts when tied to the request ("for detonate", "detonate supports"). A kind word in front of another word
  ("skill speed", "item rarity") is half of a term, not a kind.
- **"skills" alone is not a filter.** Players call anything you can pick a skill ("skills that give frenzy charges" is
  rightly answered by a support or a notable). It stays a boost in step 2. "skill gems" is a filter.

## 2. Ranking (`src/search/search.ts`)

What the slots leave is ranked by the rest of the query: keyword hits, what the entry does (`mechanics.ts`: "gain:frenzy
charge" tags read from the text, matched against the query's verb), effect ids, and embedding similarity (the entry's own
text or the questions written for it in `datagen/enrich.json`).

## The gate (`npm run probe`)

`scripts/search-probe.ts` generates its questions from the data and ratchets against `search-probe.baseline.json`; the data
cron runs it before publishing. Besides every mechanic in every wording, it asks every slot:

- every skill gem × 8 wordings of "supports for X" (with a goal, with a class): only supports that can go with X;
- every class and ascendancy × 7 goals × 4 wordings: no other class's ascendancy nodes;
- every kind word × 7 goals × 5 wordings: only that kind; and kind words inside game terms ask for no kind.

**A new slot is not done until it has a generated template here.**

## What is not understood structurally yet (the plan)

In rough order of how often players are likely to hit it:

1. **What applies to a skill, beyond supports.** "passives for charged slash" still matches words. Needs: passive stats
   read into conditions ("with Swords", "Melee", "Lightning", "Attack") and tested against the skill's types, the way
   `canSupport` does for supports. Then "target" scope can filter passives and ascendancy nodes too.
2. **Goals.** "single target", "bossing", "clear", "tanky", "league start" are read by the meaning model only. Needs a small
   goal vocabulary mapped to things the data has (no AoE/chain for single target, "against Unique" for bossing).
3. **Weapon as a slot.** "… with a bow", "sword skills" is a boost on gem tags and text. The game files give each skill gem
   a weapon category (`crafting_types`) that datagen does not keep yet; with it the weapon can filter like the class does.
4. **Mechanic and direction as a filter.** "what gives frenzy charges" boosts entries tagged `gain:frenzy charge`; entries
   that only mention the words still follow. Once the tagger's recall is measured per mechanic it can filter.
5. **Numbers and comparisons.** "30% more damage", "at least 2 projectiles", "cheapest", "highest".
6. **Two things at once.** "supports that work with both fireball and spark", "skill that freezes and shocks".
7. **Skill names with a typo or a nickname** ("charge slash", "LA", "HotG"): names are matched exactly.
8. **Minion gems.** Supports for a minion gem apply to the minion's attacks, whose types the gem does not carry: there the
   game's own recommended list stands in for the rule, so the list is short.
9. **Uniques and class.** Gems and uniques are open to every class, so the class slot does nothing for them; attribute
   or weapon fit per class is not modelled.
10. **Negated and conditional slots.** "supports for X that are not lineage", "non-duelist".
