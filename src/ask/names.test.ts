import { expect, it } from "vitest";
import { namedIn, type Names } from "./names.ts";

const names: Names = [["lightning arrow", "la"], ["fireball", "fb"], ["arrow", "ar"], ["spark", "s1"], ["spark", "s2"], ["arc", "arc"]];
it("finds the entries a question names", () => {
  expect(namedIn("Supports for Lightning Arrow?", names)).toEqual(["la"]);
  expect(namedIn("both fireball and spark", names)).toEqual(["fb", "s1", "s2"]);
  expect(namedIn("arcane sparks", names)).toEqual([]);
  expect(namedIn("arc fireball spark", names, 2)).toEqual(["fb", "s1", "s2"]);
});
