import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { buildQuiz } from "../../src/engine/quizBuilder";
import { buildMetadata, fillTemplate, usableTemplate } from "../../src/engine/metadata";
import { clipMsRealistic, countries, themes, voice } from "./helpers";

const titles = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../data/titles.json"), "utf8")).find((f: any) => f.format === "flags");
const spec = (seed: string, part = 1, useRegionTwist = false) =>
  buildQuiz({ countries, themes, voice, clipMs: clipMsRealistic, seed, part, useRegionTwist });
const len = (s: string) => [...s].length;

describe("buildMetadata", () => {
  test("300 seeds: title <= 70, pinned <= 120, no placeholders left, no {theme} template", () => {
    for (let i = 0; i < 300; i++) {
      const s = spec("m" + i, 1 + (i % 7), i % 3 === 0);
      const m = buildMetadata(s, titles);
      for (const f of [m.title, m.description, m.pinnedComment, ...m.hashtags]) expect(f).not.toMatch(/\{\w+\}/);
      expect(len(m.title)).toBeLessThanOrEqual(70);
      expect(len(m.pinnedComment)).toBeLessThanOrEqual(120);
      expect(m.hashtags).toContain("#shorts");
    }
  });
  test("part 1 uses titles, part 5 uses titlesSeries", () => {
    const one = new Set(titles.titles.filter(usableTemplate).map((t: string) => fillTemplate(t, spec("a", 1))));
    const series = new Set(titles.titlesSeries.filter(usableTemplate).map((t: string) => fillTemplate(t, spec("a", 5))));
    expect(one.has(buildMetadata(spec("a", 1), titles).title)).toBe(true);
    expect(series.has(buildMetadata(spec("a", 5), titles).title)).toBe(true);
  });
  test("titles never promise 5 seconds per flag (the timer is 3 s)", () => {
    for (let i = 0; i < 300; i++) expect(buildMetadata(spec("sec" + i, 1 + (i % 3)), titles).title).not.toMatch(/5 seconds/i);
  });
  test("200 seeds: question titles with a number, score and subscribe calls to action, 8-10 unique hashtags", () => {
    for (let i = 0; i < 200; i++) {
      const m = buildMetadata(spec("cta" + i, 1), titles);
      expect(m.title).toMatch(/\?/);
      expect(m.title).toMatch(/\d/);
      expect(m.description).toMatch(/score/i);
      expect(m.description).toMatch(/Subscribe for a new quiz every day/);
      expect(m.description.match(/score/gi)!.length).toBe(1); // a body that already asks for the score gets no second ask
      expect(m.hashtags.length).toBeGreaterThanOrEqual(8);
      expect(m.hashtags.length).toBeLessThanOrEqual(10);
      expect(new Set(m.hashtags.map((h) => h.toLowerCase())).size).toBe(m.hashtags.length);
    }
  });
  test("same spec gives identical output", () => {
    expect(buildMetadata(spec("same"), titles)).toEqual(buildMetadata(spec("same"), titles));
  });
  test("fillTemplate fills values and capitalizes at the start", () => {
    const s = spec("f", 3, true);
    expect(fillTemplate("Part {part}: {n} flags", s)).toBe("Part 3: 10 flags");
    expect(fillTemplate("{level} flag quiz", s)).toBe("Impossible flag quiz");
    expect(fillTemplate("a {level} quiz", s)).toBe("a impossible quiz");
  });
});

import { buildTimeline } from "../../src/engine/timeline";

describe("long-video metadata", () => {
  const long = buildQuiz({ countries, themes, voice, clipMs: clipMsRealistic, seed: "lv", profile: "long" });
  const tl = buildTimeline(long, { clipMs: clipMsRealistic, voice });
  const m = buildMetadata(long, titles, tl);
  test("no #shorts, the question count in the title, and chapters that start at 0:00", () => {
    expect(m.hashtags).not.toContain("#shorts");
    expect(m.hashtags).not.toContain("#youtubeshorts");
    expect(m.hashtags.length).toBeGreaterThan(0);
    expect(m.title).not.toMatch(/\b10\b/);
    expect(m.description).toMatch(/\nChapters:\n0:00 Easy\n/);
    const stamps = [...m.description.matchAll(/^(\d+):(\d\d) (\w+)$/gm)].map((x) => [Number(x[1]) * 60 + Number(x[2]), x[3]] as const);
    expect(stamps.map(([, l]) => l)).toEqual(["Easy", "Medium", "Hard", "Impossible", "Score"]);
    for (let i = 1; i < stamps.length; i++) expect(stamps[i][0]).toBeGreaterThan(stamps[i - 1][0] + 9); // YouTube wants chapters >= 10 s apart
  });
  test("Shorts metadata is unchanged (keeps #shorts, no chapters)", () => {
    const s = buildQuiz({ countries, themes, voice, clipMs: clipMsRealistic, seed: "lv" });
    const sm = buildMetadata(s, titles, buildTimeline(s, { clipMs: clipMsRealistic, voice }));
    expect(sm.hashtags).toContain("#shorts");
    expect(sm.description).not.toContain("Chapters:");
  });
});

describe("long-video wording", () => {
  test("200 seeds: no long title, description or pinned comment talks about Shorts or one minute", () => {
    for (let i = 0; i < 200; i++) {
      const s = buildQuiz({ countries, themes, voice, clipMs: clipMsRealistic, seed: "w" + i, part: 1 + (i % 5), profile: "long" });
      const m = buildMetadata(s, titles);
      for (const f of [m.title, m.description, m.pinnedComment]) expect(f, f).not.toMatch(/shorts|60 seconds|sixty seconds|under a minute|one minute|1 minute/i);
    }
  });
});
