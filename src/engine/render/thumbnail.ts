import { createRng } from "../rng";
import { fontStack } from "../theme";
import type { QuizQuestion, QuizSpec } from "../types";
import { ensureFont } from "./assets";
import { drawBackground, type Ctx } from "./background";
import { cardRect, drawFlagCard, drawPrompt, lookOf, roundRect, type FrameInput } from "./index";
import type { Rect } from "./layout";
import { fitText } from "./text";

/**
 * Upload thumbnails, after the biggest quiz channels (Quiz Blitz, Quiz Monster, Quiz Kingdom, QuizKing):
 * a red banner with the count in yellow ("GUESS 100 FLAGS"), the quiz itself shown big (a grid of flags, or one
 * question with A/B/C answers), a yellow "?" and a challenge line. Never the answer.
 */
export const THUMB_SIZE = { short: { w: 1080, h: 1920 }, long: { w: 1280, h: 720 } } as const;
/** Heavy, rounded and readable at phone size; the theme's own fonts are often too thin or too quirky (pixel, script). */
export const THUMB_FONT = "Lilita One";
/** YouTube refuses thumbnails over 2 MB. */
export const THUMB_MAX_BYTES = 2 * 1024 * 1024;

const RED = "#E8202A", RED_DARK = "#A50E16", YELLOW = "#FFD400", INK = "#111111";
const LETTER_COLORS = ["#E8202A", "#1E6FFF", "#12A150"];

const HEADLINE: Record<string, { verb: string; noun: string }> = {
  flags: { verb: "GUESS", noun: "FLAGS" },
  capitals: { verb: "NAME", noun: "CAPITALS" },
  "country-shape": { verb: "GUESS", noun: "COUNTRIES" },
  landmarks: { verb: "GUESS", noun: "LANDMARKS" },
  math: { verb: "SOLVE", noun: "PROBLEMS" },
  "missing-letters": { verb: "GUESS", noun: "WORDS" },
  "what-is-it": { verb: "GUESS", noun: "PICTURES" },
  "real-vs-fake-flag": { verb: "REAL OR FAKE?", noun: "FLAGS" },
};

/** "GUESS" + "10" + "FLAGS" (+ "OF ASIA" for a region quiz). */
export function thumbnailHeadline(spec: Pick<QuizSpec, "quiz" | "questions" | "twistRegion">): { verb: string; count: string; noun: string; region?: string } {
  const h = HEADLINE[spec.quiz ?? "flags"] ?? HEADLINE.flags;
  return { ...h, count: String(spec.questions.length), ...(spec.twistRegion ? { region: `OF ${spec.twistRegion.toUpperCase()}` } : {}) };
}

/** The question shown big on a Shorts thumbnail: a medium one (recognisable but not trivial); a fake flag for real-or-fake. */
export function pickHero(spec: Pick<QuizSpec, "questions" | "quiz">): QuizQuestion {
  const qs = spec.questions;
  if (spec.quiz === "real-vs-fake-flag") return qs.find((q) => q.fakeHue && q.band !== "easy") ?? qs.find((q) => q.fakeHue) ?? qs[0];
  return qs.find((q) => q.band === "medium") ?? qs[Math.min(qs.length - 1, 3)];
}

/** Three answers for the hero, the right one among them, never marked: the quiz's own options, else two other answers of this quiz. */
export function heroOptions(spec: Pick<QuizSpec, "questions" | "quiz" | "seed">, q: QuizQuestion): string[] {
  if (spec.quiz === "real-vs-fake-flag") return ["REAL", "FAKE"];
  const rng = createRng(`${spec.seed}|thumb-options`);
  if (q.options) {
    const wrong = q.options.names.filter((_, i) => i !== q.options!.correct);
    const keep = rng.shuffle(wrong).slice(0, 2);
    return q.options.names.filter((n, i) => i === q.options!.correct || keep.includes(n));
  }
  const others = [...new Set(spec.questions.filter((x) => x.name !== q.name).map((x) => x.name))];
  const picked = rng.shuffle(others).slice(0, 2);
  const at = rng.int(picked.length + 1);
  return [...picked.slice(0, at), q.name, ...picked.slice(at)];
}

/** The challenge line at the bottom of a Shorts thumbnail. */
export function challengeLine(spec: Pick<QuizSpec, "seed" | "questions">): string {
  const n = spec.questions.length;
  return createRng(`${spec.seed}|thumb-line`).pick([`CAN YOU GET ${n}/${n}?`, `ONLY 1% GET ${n}/${n}!`, `HOW MANY CAN YOU GET?`]);
}

/** Questions spread across the quiz (easy to impossible) for the long-video grid. */
export function gridQuestions(spec: Pick<QuizSpec, "questions">, count: number): QuizQuestion[] {
  const qs = spec.questions;
  if (qs.length <= count) return qs;
  return Array.from({ length: count }, (_, i) => qs[Math.floor((i * qs.length) / count)]);
}

const font = (px: number) => `400 ${px}px ${fontStack(THUMB_FONT)}`;

/** Thick black outline and a soft drop shadow, so text reads on any background. */
function bold(ctx: Ctx, text: string, x: number, y: number, fill: string, px: number) {
  ctx.save();
  ctx.font = font(px); ctx.lineJoin = "round"; ctx.miterLimit = 2;
  ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowOffsetY = Math.round(px / 14); ctx.shadowBlur = Math.round(px / 10);
  ctx.lineWidth = Math.max(6, Math.round(px / 7)); ctx.strokeStyle = INK; ctx.strokeText(text, x, y);
  ctx.shadowColor = "transparent";
  ctx.fillStyle = fill; ctx.fillText(text, x, y);
  ctx.restore();
}

/** One centered line made of coloured parts ("10" yellow, "FLAGS" white), shrunk to fit `maxW`. */
function richLine(ctx: Ctx, parts: { t: string; c: string }[], cx: number, cy: number, maxW: number, maxPx: number, minPx = 30) {
  const text = parts.map((p) => p.t).join("");
  const px = fitText((s) => { ctx.font = font(s); return ctx.measureText(text).width; }, maxW, maxPx, minPx);
  ctx.font = font(px);
  let x = cx - ctx.measureText(text).width / 2;
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const p of parts) { bold(ctx, p.t, x, cy, p.c, px); ctx.font = font(px); x += ctx.measureText(p.t).width; }
  return px;
}

function banner(ctx: Ctx, r: Rect) {
  const g = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
  g.addColorStop(0, RED); g.addColorStop(1, RED_DARK);
  ctx.fillStyle = g; ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = YELLOW; ctx.fillRect(r.x, r.y + r.h - 12, r.w, 12);
}

function questionBadge(ctx: Ctx, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = r / 3; ctx.shadowOffsetY = r / 10;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = YELLOW; ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.round(r / 9); ctx.strokeStyle = INK; ctx.stroke();
  ctx.font = font(Math.round(r * 1.45)); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = INK;
  ctx.fillText("?", cx, cy + r * 0.08);
  ctx.restore();
}

/** The card with a shadow under it; capitals also show the country name on it. */
function card(ctx: Ctx, f: FrameInput, q: QuizQuestion, slot: Rect) {
  const c = cardRect(slot, lookOf(f.theme).flagShape);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
  roundRect(ctx, c, 28); ctx.fillStyle = "#000000"; ctx.fill();
  ctx.restore();
  drawFlagCard(ctx, f, q, true, undefined, slot, 0, 1);
  if (q.prompt) drawPrompt(ctx, f.theme, q, slot);
  return c;
}

function vignette(ctx: Ctx, w: number, h: number) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.35)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

function optionRows(ctx: Ctx, names: string[], area: Rect) {
  if (names.length === 2) { // real or fake: two big buttons side by side
    const gap = 40, w = (area.w - gap) / 2, h = 150;
    names.forEach((n, i) => {
      const r: Rect = { x: area.x + i * (w + gap), y: area.y + 40, w, h };
      roundRect(ctx, r, 40); ctx.fillStyle = i === 0 ? "#12A150" : RED; ctx.fill();
      ctx.lineWidth = 10; ctx.strokeStyle = "#FFFFFF"; ctx.stroke();
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      bold(ctx, n, r.x + r.w / 2, r.y + r.h / 2 + 4, "#FFFFFF", 96);
    });
    return;
  }
  const h = 108, gap = 24;
  names.forEach((n, i) => {
    const r: Rect = { x: area.x, y: area.y + i * (h + gap), w: area.w, h };
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8;
    roundRect(ctx, r, h / 2); ctx.fillStyle = "#FFFFFF"; ctx.fill(); ctx.restore();
    ctx.lineWidth = 6; ctx.strokeStyle = INK; roundRect(ctx, r, h / 2); ctx.stroke();
    const cx = r.x + h / 2, cy = r.y + h / 2;
    ctx.beginPath(); ctx.arc(cx, cy, h / 2 - 12, 0, Math.PI * 2); ctx.fillStyle = LETTER_COLORS[i % 3]; ctx.fill();
    ctx.font = font(64); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#FFFFFF";
    ctx.fillText("ABC"[i], cx, cy + 3);
    const text = n.toUpperCase(), maxW = r.w - h - 60;
    const px = fitText((s) => { ctx.font = font(s); return ctx.measureText(text).width; }, maxW, 68, 30);
    ctx.font = font(px); ctx.textAlign = "left"; ctx.fillStyle = INK;
    ctx.fillText(text, r.x + h + 24, cy + 3);
  });
}

function drawShort(ctx: Ctx, f: FrameInput) {
  const { w, h } = THUMB_SIZE.short, spec = f.timeline.spec, head = thumbnailHeadline(spec);
  drawBackground(ctx, f.theme, 0, f.assets.background, w, h);
  vignette(ctx, w, h);
  banner(ctx, { x: 0, y: 150, w, h: 360 });
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  richLine(ctx, [{ t: head.verb, c: "#FFFFFF" }], w / 2, 255, w - 120, 140);
  richLine(ctx, [{ t: `${head.count} `, c: YELLOW }, { t: head.noun, c: "#FFFFFF" }], w / 2, 410, w - 100, 190);
  let top = 590;
  if (head.region) {
    ctx.font = font(70);
    const tw = ctx.measureText(head.region).width + 80, r: Rect = { x: (w - tw) / 2, y: 545, w: tw, h: 100 };
    roundRect(ctx, r, 50); ctx.fillStyle = YELLOW; ctx.fill(); ctx.lineWidth = 8; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(head.region, w / 2, r.y + r.h / 2 + 3);
    top = 690;
  }
  const hero = pickHero(spec), names = heroOptions(spec, hero);
  const slot: Rect = { x: 110, y: top, w: 860, h: head.region ? 520 : 580 };
  const c = card(ctx, f, hero, slot);
  questionBadge(ctx, c.x + c.w - 20, c.y + 10, 100);
  const optTop = slot.y + slot.h + 60;
  optionRows(ctx, names, { x: 150, y: optTop, w: 780, h: 400 });
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  richLine(ctx, [{ t: challengeLine(spec), c: YELLOW }], w / 2, 1745, w - 120, 120);
}

function drawLong(ctx: Ctx, f: FrameInput) {
  const { w, h } = THUMB_SIZE.long, spec = f.timeline.spec, head = thumbnailHeadline(spec);
  drawBackground(ctx, f.theme, 0, f.assets.background, w, h);
  vignette(ctx, w, h);
  banner(ctx, { x: 0, y: 0, w, h: 150 });
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const verb = `${head.verb} `;
  richLine(ctx, [{ t: verb, c: "#FFFFFF" }, { t: `${head.count} `, c: YELLOW }, { t: head.noun, c: "#FFFFFF" }, ...(head.region ? [{ t: ` ${head.region}`, c: "#FFFFFF" }] : [])], w / 2, 72, w - 80, 118);
  const cols = 4, rows = 2, gap = 24, cw = (w - 80 - gap * (cols - 1)) / cols, ch = cw * (2 / 3);
  const gridH = rows * ch + (rows - 1) * gap, y0 = 150 + (h - 150 - gridH) / 2 + 4;
  const at = (i: number): Rect => ({ x: 40 + (i % cols) * (cw + gap), y: y0 + Math.floor(i / cols) * (ch + gap), w: cw, h: ch });
  gridQuestions(spec, cols * rows - 1).forEach((q, i) => card(ctx, f, q, at(i)));
  const last = at(cols * rows - 1); // the last tile is a big "?": the rest are still to come
  ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
  roundRect(ctx, last, 28); ctx.fillStyle = YELLOW; ctx.fill(); ctx.restore();
  ctx.lineWidth = 8; ctx.strokeStyle = INK; roundRect(ctx, last, 28); ctx.stroke();
  ctx.font = font(Math.round(last.h * 0.85)); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = INK;
  ctx.fillText("?", last.x + last.w / 2, last.y + last.h / 2 + last.h * 0.05);
}

/** Draws the thumbnail at its full size (1080x1920 for Shorts, 1280x720 for long videos) on `ctx`. Load THUMB_FONT first. */
export function drawThumbnail(ctx: Ctx, f: FrameInput): void {
  ctx.save();
  if (f.timeline.spec.profile === "long") drawLong(ctx, f); else drawShort(ctx, f);
  ctx.restore();
}

export const thumbSize = (spec: Pick<QuizSpec, "profile">) => (spec.profile === "long" ? THUMB_SIZE.long : THUMB_SIZE.short);

/** The thumbnail as a JPEG under YouTube's 2 MB limit. */
export async function renderThumbnail(f: FrameInput): Promise<Blob> {
  await ensureFont(THUMB_FONT);
  const { w, h } = thumbSize(f.timeline.spec), c = new OffscreenCanvas(w, h);
  drawThumbnail(c.getContext("2d")!, f);
  for (const quality of [0.92, 0.85, 0.75, 0.6]) {
    const blob = await c.convertToBlob({ type: "image/jpeg", quality });
    if (blob.size <= THUMB_MAX_BYTES) return blob;
  }
  return c.convertToBlob({ type: "image/jpeg", quality: 0.45 });
}
