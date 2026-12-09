// Encodes the Daily Boss sound effects from the owner's local sample library (not in the repo; licences allow use
// in the product, not redistributing the source WAVs). Several picks per sound: the game plays one at random.
// Change a pick here and re-run: node scripts/boss-sfx.mjs  (then update COUNTS in src/boss/sfx.ts if counts change)
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
const ffmpeg = createRequire(import.meta.url)("ffmpeg-static");
const LIB = "F:/Files/Music/Samples/bt25_ultimatesfxforgames_softwarebundle";
const OUT = "public/sfx/boss";
const UI = "Ui Clicks/FL_GFX_UI_Click_";
const SW = "Medieval Fighting/FL_GFX_Medieval_Fighting_";
const MON = "Monsters, Boss & Zombies/FL_GFX_Voice_Monster_";
const BIT = "8-Bit SFX/FL_GFX_8Bit_Sfx_";
// group: [max seconds, volume dB tweak, sources]
const PICKS = {
  pick: [0.5, 2, ["02", "05", "06", "07"].map((n) => `${UI}${n}.wav`)],
  start: [2.2, -2, ["Orchestral Braams/FL_GFX_Orchestral_Braams_01_Cm.wav", "Orchestral Braams/FL_GFX_Orchestral_Braams_01_D#m.wav",
    "1984 Retro Music Production Bundle/Function Loops - Retrowave/One_Shots/Fx/FL_SKY_100_Fx_Riser_Start_C.wav"]],
  hit: [0.6, 0, ["01", "02", "03", "04", "05", "06", "07", "08"].map((n) => `${SW}Sword_${n}.wav`)],
  club: [0.8, 0, ["01", "02", "04", "05", "06"].map((n) => `${SW}War_Club_${n}.wav`)],
  bossdie: [3, 0, [`${MON}Boss_Aaargh_My_blood.wav`, `${MON}Zombie_Roar_08.wav`]],
  youdie: [2.5, -3, [`${BIT}Gameover_03.wav`, `${BIT}Gameover_05.wav`, `${MON}Boss_You're_finished.wav`]],
  coin: [1.5, -4, [`${BIT}Coin_01.wav`, `${BIT}Coin_02.wav`]],
  crown: [2, -3, [`${BIT}Goal_01.wav`]],
};
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [name, [max, db, srcs]] of Object.entries(PICKS)) {
  srcs.forEach((src, i) => {
    const fadeAt = Math.max(0, max - 0.25);
    execFileSync(ffmpeg, ["-y", "-loglevel", "error", "-i", `${LIB}/${src}`,
      "-af", `silenceremove=start_periods=1:start_threshold=-50dB,atrim=0:${max},afade=t=out:st=${fadeAt}:d=0.25,loudnorm=I=-16:TP=-1.5,volume=${db}dB`,
      "-ac", "1", "-ar", "44100", "-c:a", "libmp3lame", "-b:a", "96k", `${OUT}/${name}${i + 1}.mp3`]);
  });
  console.log(name, srcs.length);
}
