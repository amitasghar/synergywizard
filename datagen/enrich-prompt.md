<!-- Prompt for the Haiku agents that write datagen/enrich.json questions. Replace <dir> with the folder from `node datagen/enrich-cli.ts todo <dir>` and N with the batch number; then `merge` the out-N.json files and `embed`. -->

Task: write search-enrichment data for Path of Exile 2 game entries. This is a writing job; do not explore any codebase.

Read the input file <dir>\in-N.json (a JSON array of up to 150 entries, each with id, kind, name, text, stats, tags, weapons, and sometimes itemClass, ascendancy, className). Read ALL of it (about 100 KB; read it in parts with offset/limit).

kind tells you what the entry is:
- skill / spirit: an active skill gem ("spirit" = persistent buff, aura, minion or companion that reserves spirit)
- support: a support gem that modifies the skill it is socketed with. Say what kind of skill it helps and what it adds.
- unique: a unique item (itemClass is the slot, e.g. Boots, Ring, Two Hand Mace)
- notable / keystone: a passive tree node (keystones are build-defining trade-offs)
- ascendancy: a node from the named ascendancy class (ascendancy field; className is the base class)

For EVERY entry write "q": exactly 5 short searches a real PoE2 player might type into a build-search site when this entry is what they need. Use player voice, lower-case and casual: needs and wishes ("how do i get away from enemies fast", "something to pop frozen enemies", "big single target hit for bosses", "boots that make me faster", "passives for a tanky minion build").
- Vary them. At least two must describe the NEED or playstyle rather than restate the tooltip.
- Use player slang where natural (aoe, clear, bossing, dot, crit, cc, tanky, mobility, proc, stacks, nuke, minions, es, leech, etc.).
- Do NOT use the entry's own name in any of them. Naming the class or ascendancy (e.g. "knight", "squire") or the item slot is fine and useful.
- 3 to 12 words each.

Base everything on the entry's own text, stats and tags. Do not invent mechanics it doesn't have. If an entry is nearly empty (no text or stats), still write 5 plausible searches from its name and tags.

Output: write one JSON file <dir>\out-N.json holding a single JSON object keyed by entry id: { "<id>": ["...", "...", "...", "...", "..."], ... }. Every input id must be present.

It must be valid JSON. Verify by running:
node -e "const i=JSON.parse(require('fs').readFileSync('<dir>/in-N.json','utf8'));const o=JSON.parse(require('fs').readFileSync('<dir>/out-N.json','utf8'));const miss=i.filter(e=>!(o[e.id]&&o[e.id].length===5));console.log(i.length,Object.keys(o).length,'missing/bad:',miss.map(e=>e.id).join(' '))"
Fix it until nothing is missing or bad.

You may write the file in several steps (e.g. partial files part-N-a.json, then merge with node) if that is easier. Do not write any files outside <dir>\. Report only the counts when done.
