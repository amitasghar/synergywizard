// Puts "Ask the Wizard" on its own preview address. Never touches synergywizard.com.
import { exec, execSync } from "node:child_process";
import { promisify } from "node:util";
const run = (cmd, env = {}) => promisify(exec)(cmd, { env: { ...process.env, ...env }, maxBuffer: 1e8 }).catch((e) => {
  console.error(e.stdout, e.stderr);
  throw new Error(`${cmd} failed`);
});
await run("node scripts/ask-lines.ts");
// No commit SHA: the preview loads its game data from its own files, not from a pushed commit.
await Promise.all([run("npm test"), run("npx tsc --noEmit"), run("npx vite build", { VITE_ASK: "1", CF_PAGES_COMMIT_SHA: "", COMMIT_REF: "" })]);
execSync('npx wrangler pages deploy dist --project-name synergywizard --branch ask-wizard --commit-message "Ask the Wizard preview" --commit-dirty=true', { stdio: "inherit" });
