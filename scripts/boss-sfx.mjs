// Encodes the Daily Boss sound effects from the owner's local sample library (not in the repo; licences allow use
// in the product, not redistributing the source WAVs). Change a pick here and re-run: node scripts/boss-sfx.mjs
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
const ffmpeg = createRequire(import.meta.url)("ffmpeg-static");
const LIB = "F:/Files/Music/Samples/bt25_ultimatesfxforgames_softwarebundle";
const OUT = "public/sfx/boss";
// name: [source, max seconds, volume dB tweak]
const PICKS = {
  pick: ["Ui Clicks/FL_GFX_UI_Click_01.wav", 0.5, 0],
  start: ["Orchestral Braams/FL_GFX_Orchestral_Braams_01_Cm.wav", 2.2, -2],
  hit1: ["Medieval Fighting/FL_GFX_Medieval_Fighting_Sword_01.wav", 0.6, 0],
  hit2: ["Medieval Fighting/FL_GFX_Medieval_Fighting_Sword_05.wav", 0.6, 0],
  hit3: ["Medieval Fighting/FL_GFX_Medieval_Fighting_War_Club_01.wav", 0.8, 0],
  bossdie: ["Monsters, Boss & Zombies/FL_GFX_Voice_Monster_Boss_Nooooo.wav", 3, 0],
  youdie: ["8-Bit SFX/FL_GFX_8Bit_Sfx_Gameover_01.wav", 2, -3],
  crown: ["8-Bit SFX/FL_GFX_8Bit_Sfx_Goal_01.wav", 2, -3],
};
for (const [name, [src, max, db]] of Object.entries(PICKS)) {
  const fadeAt = Math.max(0, max - 0.25);
  execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-i", `${LIB}/${src}`,
    "-af", `silenceremove=start_periods=1:start_threshold=-50dB,atrim=0:${max},afade=t=out:st=${fadeAt}:d=0.25,loudnorm=I=-16:TP=-1.5,volume=${db}dB`,
    "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", `${OUT}/${name}.mp3`]);
  console.log("ok", name);
}
