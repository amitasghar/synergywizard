// Builds the site into dist/. The one build used by `npm run deploy`, the data workflow and the AI preview.
//   node scripts/build-site.mjs          as synergywizard.com
//   node scripts/build-site.mjs --ask    with "Ask the Wizard" whatever ASK_LIVE says (the preview)
import { execSync } from "node:child_process";

/** "Ask the Wizard" on synergywizard.com. Before setting this to true, work through docs/ask-launch.md. */
const ASK_LIVE = false;

const ask = ASK_LIVE || process.argv.includes("--ask");
const sh = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });
// The AI endpoints are bundled with every upload, on or off, so they always need this file.
sh("node scripts/ask-lines.ts");
sh("npx vite build", { VITE_ASK: ask ? "1" : "" });
console.log(`Ask the Wizard: ${ask ? "ON" : "off"} in this build`);
