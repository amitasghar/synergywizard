/**
 * The "What's new" list on the site, newest first. Add a line whenever a change ships that players would notice.
 * feedback: true marks changes that came from player feedback, so the person who asked can see it landed.
 * Game data updates are not listed here; they happen automatically and show as the PATCH tag in the header.
 */
export interface NewsItem {
  date: string; // YYYY-MM-DD
  text: string;
  feedback?: boolean;
}

export const WHATS_NEW: NewsItem[] = [
  { date: "2026-12-23", text: "Ask the Wizard: type a build question in your own words (\"how do I keep my minions alive on a witch\") and press Enter. An AI reads the current patch's gems, passives and uniques and picks up to 8 that fit best. It only picks cards, so what you read is the game's own text. It takes a few seconds, it can miss, and there is a daily limit. The normal search works as before." },
  { date: "2026-12-23", text: "The weapon filter and the weapon shown on skill cards now use the game's own list. 123 skills had no weapon or the wrong one, like Lightning Arrow (bow), Boneshatter (mace), Ice Strike (quarterstaff) and Tornado Shot (bow)." },
  { date: "2026-12-22", text: "Skills with everyday names are understood when you say whose they are: \"more damage for druid arc\", \"more damage for my parry\" or \"more damage for ranger fulmination\" now leave out supports that can't go with that skill, instead of just looking for the word." },
  { date: "2026-12-17", text: "Ask for supports for a skill and you get the supports that can actually go in its sockets: \"supports for charged slash\", \"best support gems for lightning arrow\", \"what should I link with fireball\". Bow-only supports no longer show up for a sword skill. Add what you are after and they are ranked by it: \"support gems for more single target damage for charged slash\". Asking for a kind (\"supports that …\", \"… uniques\", \"passives with …\") now lists only that kind, with a link to show everything, and naming your class or ascendancy hides the other classes' ascendancy nodes.", feedback: true },
  { date: "2026-12-16", text: "Search follows more of the ways players ask what does something: \"skills giving frenzy charges\", \"what uses power charges\", \"how to stack rage\", \"regain mana\", \"get mana back\", \"strip curses\", \"proc shock\" and \"put shock on enemies\" now list the skills and passives that do it. An ascendancy name in a search (\"frenzy charge generation witchhunter\", \"... blood mage\") no longer throws the results off, and \"stunning\", \"dazing\" and \"raging\" find Stun, Daze and Rage.", feedback: true },
  { date: "2026-12-16", text: "Searching for what gives you charges works however you word it: \"skills that give frenzied charge\", \"frenzy charge generation\", \"build up power charges\" or \"gain endurance charges on kill\" now list the skills and passives that grant them, not the ones that spend them. Class names like \"duelist\" in a search no longer throw the results off.", feedback: true },
  { date: "2026-12-13", text: "Smarter search: every skill, support, unique, notable, keystone and ascendancy node now also matches the way players ask for it (\"how do i get away from enemies fast\", \"boots that make me faster\", \"passives for a tanky minion build\"). In our tests the right answer comes first far more often." },
  { date: "2026-12-13", text: "\"Skills for my squire\" now lists the skill gems your Squire can actually use (melee attacks, warcries and marks, as Summon Squire says) instead of the Squire itself. Add words to narrow it: \"fire skills for my squire\"." },
  { date: "2026-12-12", text: "Filters: the four passive tree types (small passives, notables, keystones, ascendancy) now sit together under \"Passive tree\", apart from gems and uniques." },
  { date: "2026-12-12", text: "Search is ready for 1.0 wording: \"enemies\" also finds \"targets\", \"bosses\" finds Unique enemies, thrown/broken/struck forms match, and new terms like stealth, ambush, shade and killstreak understand player phrasing (invisible, sneak attack, clone, kill streak)." },
  { date: "2026-12-09", text: "Search understands mechanics better: \"consume ignite\", \"consume frenzy charges\" or \"explode corpses\" now find the skills and supports that actually do it. Search also understands player wording and abbreviations (es, cdr, aoe, use up, immune to), small typos, and \"without X\" to leave things out. Asking what something does (\"apply poison\", \"inflict shock\", \"gain frenzy charges\") now puts the skills that do it ahead of passives that only boost it.", feedback: true },
  { date: "2026-12-09", text: "⚔️ Daily Boss: a new boss every day. Search for 4 skills that counter its traits, fight it, and share your kill time." },
  { date: "2026-11-18", text: "A ✕ in the search box clears your search in one tap (Esc works too). Your filters stay put.", feedback: true },
  { date: "2026-11-14", text: "Fixed: some Path of Exile 1 uniques had slipped into the search. Uniques are PoE2-only again.", feedback: true },
  { date: "2026-11-14", text: "Better feedback form: pick an idea or a problem, say where you saw it, and leave an email if you'd like to hear when it's done.", feedback: true },
  { date: "2026-11-14", text: "Synergy Wizard has its own address: synergywizard.com. Old links still work." },
  { date: "2026-11-07", text: "Uniques now come from Path of Building's data: more complete, and updated quickly after patches.", feedback: true },
  { date: "2026-11-06", text: "My list: tap ☆ on any result to save it, then share your list with a link." },
  { date: "2026-11-06", text: "Unique items are searchable, and NEW / CHANGED tags show what changed since the last patch." },
  { date: "2026-10-27", text: "Hide results that mention a word (like \"energy shield\"), or type -word in the search.", feedback: true },
  { date: "2026-10-27", text: "Each result shows the weapon it needs.", feedback: true },
  { date: "2026-10-24", text: "Search understands more player slang, like \"keep dying\" and \"clear packs\"." },
  { date: "2026-10-21", text: "Synergy Wizard launched." },
];

export const LATEST_NEWS = WHATS_NEW[0]?.date ?? "";
