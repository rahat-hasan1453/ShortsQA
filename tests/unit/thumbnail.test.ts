import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { buildQuiz } from "../../src/engine/quizBuilder";
import { challengeLine, gridQuestions, heroOptions, pickHero, thumbnailHeadline } from "../../src/engine/render/thumbnail";
import { voiceFor, words, landmarks, pictures } from "../../src/data";
import { clipMsRealistic, countries, themes } from "./helpers";

const shapes = JSON.parse(fs.readFileSync(path.join(process.cwd(), "public/shapes.json"), "utf8")) as Record<string, { ok?: boolean }>;
const shapeIso2 = new Set(Object.keys(shapes).filter((k) => shapes[k].ok !== false));

const QUIZZES = ["flags", "capitals", "country-shape", "landmarks", "math", "missing-letters", "what-is-it", "real-vs-fake-flag"] as const;
const build = (quiz: (typeof QUIZZES)[number], seed: string, extra: object = {}) =>
  buildQuiz({ quiz, seed, countries, themes, voice: voiceFor(quiz), words, landmarks, pictures, clipMs: clipMsRealistic, shapeIso2: quiz === "country-shape" ? shapeIso2 : undefined, ...extra } as Parameters<typeof buildQuiz>[0]);

describe("upload thumbnail content", () => {
  test("headline: verb, the question count and the noun", () => {
    expect(thumbnailHeadline(build("flags", "a"))).toEqual({ verb: "GUESS", count: "10", noun: "FLAGS" });
    expect(thumbnailHeadline(build("capitals", "a")).verb).toBe("NAME");
    expect(thumbnailHeadline(build("real-vs-fake-flag", "a")).verb).toBe("REAL OR FAKE?");
  });

  test("every quiz, 50 seeds: three different answers (two for real or fake), the right one among them", () => {
    for (const quiz of QUIZZES) for (let i = 0; i < 50; i++) {
      const spec = build(quiz, `th${i}`), hero = pickHero(spec), names = heroOptions(spec, hero);
      if (quiz === "real-vs-fake-flag") { expect(names).toEqual(["REAL", "FAKE"]); expect(hero.fakeHue).toBeTruthy(); continue; }
      expect(names).toHaveLength(3);
      expect(new Set(names).size).toBe(3);
      expect(names).toContain(hero.name);
    }
  });

  test("the right answer is not always in the same place", () => {
    const places = new Set<number>();
    for (let i = 0; i < 40; i++) { const spec = build("flags", `pos${i}`), hero = pickHero(spec); places.add(heroOptions(spec, hero).indexOf(hero.name)); }
    expect(places.size).toBe(3);
  });

  test("same seed, same thumbnail content", () => {
    const a = build("flags", "same"), b = build("flags", "same");
    expect(heroOptions(a, pickHero(a))).toEqual(heroOptions(b, pickHero(b)));
    expect(challengeLine(a)).toBe(challengeLine(b));
  });

  test("long grid spreads across the quiz, easy to hard", () => {
    const spec = build("flags", "long", { profile: "long" }), g = gridQuestions(spec, 7);
    expect(g).toHaveLength(7);
    expect(g[0].index).toBe(0);
    expect(g[6].index).toBeGreaterThan(spec.questions.length / 2);
  });
});
