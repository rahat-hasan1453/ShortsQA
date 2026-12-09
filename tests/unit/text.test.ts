import { describe, expect, test } from "vitest";
import { fitText, layoutBlock, layoutText } from "../../src/engine/render/text";

const measure = (text: string, px: number) => text.length * px * 0.5;

describe("fitText", () => {
  test("shrinks long text below the size that fits short text and never goes under minPx", () => {
    const long = fitText((px) => measure("Saint Vincent and the Grenadines", px), 840, 120, 48);
    const short = fitText((px) => measure("Chad", px), 840, 120, 48);
    expect(long).toBeLessThan(short);
    expect(long).toBeGreaterThanOrEqual(48);
    expect(fitText((px) => measure("x".repeat(500), px), 840, 120, 48)).toBe(48);
  });
});

describe("layoutText preferBigger", () => {
  test("wraps to two lines when that allows a clearly larger font", () => {
    const text = "Can you name all 10 flags?";
    const one = layoutText(measure, text, 700, 110, 40);
    const wrapped = layoutText(measure, text, 700, 110, 40, true);
    expect(one.lines).toHaveLength(1);
    expect(wrapped.lines).toHaveLength(2);
    expect(wrapped.px).toBeGreaterThanOrEqual(one.px * 1.25);
    expect(wrapped.width).toBeLessThanOrEqual(700);
  });
  test("keeps one line when wrapping would not help", () => {
    expect(layoutText(measure, "Hi!", 700, 110, 40, true).lines).toEqual(["Hi!"]);
  });
});

describe("layoutText", () => {
  test("short text stays on one line at max size", () => {
    const l = layoutText(measure, "Chad", 840, 120, 48);
    expect(l.lines).toEqual(["Chad"]);
    expect(l.px).toBe(120);
  });
  test("a long name wraps to two lines to fit at a larger size", () => {
    const l = layoutText(measure, "Saint Vincent and the Grenadines", 840, 120, 80);
    expect(l.lines.length).toBe(2);
    expect(l.width).toBeLessThanOrEqual(840);
    expect(l.px).toBeGreaterThanOrEqual(80);
  });
});

describe("layoutBlock", () => {
  const hook = "NAME 10 FLAGS. CAN YOU GET 10/10?";
  test("fills a tall box with more, bigger lines than the two-line layout", () => {
    const block = layoutBlock(measure, hook, 700, 480, 170, 56);
    const two = layoutText(measure, hook, 700, 170, 56, true);
    expect(block.px).toBeGreaterThan(two.px);
    expect(block.lines.length).toBeGreaterThan(2);
    expect(block.lines.join(" ")).toBe(hook);
    for (const l of block.lines) expect(measure(l, block.px)).toBeLessThanOrEqual(700);
    expect(block.lines.length * block.px * 1.15).toBeLessThanOrEqual(480);
  });
  test("never uses more than maxLines and keeps short text on one line", () => {
    expect(layoutBlock(measure, hook, 700, 2000, 400, 20, 3).lines.length).toBeLessThanOrEqual(3);
    expect(layoutBlock(measure, "GO!", 700, 480, 170, 56).lines).toEqual(["GO!"]);
  });
});
