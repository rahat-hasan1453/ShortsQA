import { AssetError } from "../errors";
import { createRng } from "../rng";
import { themeFont } from "../theme";
import type { AnswerStyle, QuizQuestion, Theme, Timeline } from "../types";
import type { Assets } from "./assets";
import { drawBackground, type Ctx } from "./background";
import { H, LAYOUT, SAFE, styleRects, W, type Rect } from "./layout";
import { DEFAULT_LOOK, type FlagShape, type Look } from "../look";
import { applyReveal, drawConfetti } from "./reveal";
import { fitText, layoutBlock, layoutText, type TextLayout } from "./text";
import { drawRingTimer, drawTimer } from "./timer";
import { CTA_BANNER, ctaAt } from "../timeline";
import { drawLandscapeFrame, scoreTiers } from "./landscape";

export interface FrameInput {
  timeline: Timeline;
  theme: Theme;
  assets: Assets;
  backgroundOnly?: boolean;
  /** Skip the background so only content pixels (alpha > 0) are drawn; used by the safe-zone test. */
  contentOnly?: boolean;
  safeOverlay?: boolean;
}

/** Tier colors are the same in every theme so viewers learn them (like the big quiz channels). */
export const TIER = {
  easy: { bg: "#2ECC71", fg: "#07301a" },
  medium: { bg: "#F5C518", fg: "#3a2c00" },
  hard: { bg: "#FF3B30", fg: "#ffffff" },
  impossible: { bg: "#8E44FF", fg: "#ffffff" },
} as const;

/** On-screen hooks per quiz: each says what the viewer has to do (a generic "the last one is impossible" did not). `{n}` is the question count. */
const HOOKS: Record<string, string[]> = {
  flags: ["NAME {n} FLAGS. CAN YOU GET {n}/{n}?", "GUESS THE FLAG: EASY TO IMPOSSIBLE", "HOW MANY OF THESE {n} FLAGS DO YOU KNOW?"],
  capitals: ["NAME THE CAPITAL OF {n} COUNTRIES", "KNOW YOUR CAPITALS? GET {n}/{n}", "GUESS THE CAPITAL: EASY TO IMPOSSIBLE"],
  "country-shape": ["NAME THE COUNTRY FROM ITS SHAPE", "{n} SHAPES. CAN YOU NAME THEM ALL?", "GUESS THE COUNTRY BY ITS OUTLINE"],
  math: ["SOLVE {n} PROBLEMS. 3 SECONDS EACH!", "QUICK MATH: CAN YOU GET {n}/{n}?"],
  "missing-letters": ["FILL IN THE MISSING LETTERS", "GUESS {n} WORDS WITH LETTERS MISSING"],
  "what-is-it": ["WHAT IS IT? GUESS ALL {n}", "{n} PICTURES. NAME THEM ALL?"],
  landmarks: ["WHICH COUNTRY IS THIS LANDMARK IN?", "NAME THE COUNTRY OF {n} LANDMARKS"],
  "real-vs-fake-flag": ["REAL OR FAKE? {n} FLAGS", "SPOT THE FAKE FLAG: CAN YOU GET {n}/{n}?"],
};
const WORDING: Record<string, { one: string; many: string; list: string }> = {
  flags: { one: "FLAG", many: "FLAGS", list: "GUESS THE FLAG" },
  capitals: { one: "CAPITAL", many: "CAPITALS", list: "NAME THE CAPITAL" },
  math: { one: "PROBLEM", many: "PROBLEMS", list: "SOLVE IT!" },
  "missing-letters": { one: "WORD", many: "WORDS", list: "GUESS THE WORD" },
  "country-shape": { one: "SHAPE", many: "SHAPES", list: "NAME THE COUNTRY" },
  "what-is-it": { one: "PICTURE", many: "PICTURES", list: "WHAT IS IT?" },
  landmarks: { one: "LANDMARK", many: "LANDMARKS", list: "WHICH COUNTRY?" },
  "real-vs-fake-flag": { one: "FLAG", many: "FLAGS", list: "REAL OR FAKE?" },
};
export const wording = (quiz?: string) => WORDING[quiz ?? "flags"] ?? WORDING.flags;

/** One accent per quiz format (the series pill at the top), so viewers can tell the formats apart at a glance: warm yellow flags, light blue capitals, dark purple shapes. */
export const FORMAT_ACCENT: Record<string, { bg: string; fg: string }> = {
  flags: { bg: "#FFC83D", fg: "#2a1d00" },
  capitals: { bg: "#7CC8FF", fg: "#06263d" },
  "country-shape": { bg: "#5B2A86", fg: "#FFFFFF" },
  landmarks: { bg: "#2ECC71", fg: "#07301a" },
  math: { bg: "#FF7A45", fg: "#2b0d00" },
  "missing-letters": { bg: "#FF5FA2", fg: "#33001a" },
  "what-is-it": { bg: "#3DDBD9", fg: "#00302f" },
  "real-vs-fake-flag": { bg: "#FF3B30", fg: "#FFFFFF" },
};
export const formatAccent = (quiz?: string) => FORMAT_ACCENT[quiz ?? "flags"] ?? FORMAT_ACCENT.flags;
const easeOut = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

/** `n` is the number of questions (10 in Shorts, about 30 in long videos). */
/** "  ·  PART 3" after a heading, or nothing when the part number is off. */
export const partTag = (spec: { part: number; noPart?: boolean }): string => (spec.noPart ? "" : `  ·  PART ${spec.part}`);
export const hookText = (spec: { seed: string; twistRegion?: string; quiz?: string; hookScreen?: string }, n = 10): string =>
  spec.hookScreen ? spec.hookScreen.toUpperCase() // says what the voice says
    : (spec.twistRegion ? `${wording(spec.quiz).many} OF ${spec.twistRegion.toUpperCase()}: CAN YOU GET {n}/{n}?` : createRng(`${spec.seed}|hook`).pick(HOOKS[spec.quiz ?? "flags"] ?? HOOKS.flags)).replaceAll("{n}", String(n));

export const BAND_LABEL = { easy: "EASY", medium: "MEDIUM", hard: "HARD", impossible: "IMPOSSIBLE" } as const;

export const lookOf = (theme: Theme): Look => ({ ...DEFAULT_LOOK, ...theme.look });
/** Whether text gets its dark outline; set from the look at the start of every frame (drawing is synchronous, so frames never mix). */
let outlineOn = true;

/** The flag card as drawn: circle and square shapes use the largest centered square of the slot. */
export function cardRect(c: Rect, shape: FlagShape): Rect {
  if (shape !== "circle" && shape !== "square") return c;
  const s = Math.min(c.w, c.h);
  return { x: c.x + (c.w - s) / 2, y: c.y + (c.h - s) / 2, w: s, h: s };
}
const inset = (r: Rect, d: number): Rect => ({ x: r.x + d, y: r.y + d, w: r.w - 2 * d, h: r.h - 2 * d });
/** Path of a card-like shape (sharp, rounded or circle); the corner radius is ignored for a circle. */
export function shapePath(ctx: Ctx, r: Rect, shape: FlagShape, rad: number) {
  if (shape === "circle") { ctx.beginPath(); ctx.arc(r.x + r.w / 2, r.y + r.h / 2, Math.min(r.w, r.h) / 2, 0, Math.PI * 2); ctx.closePath(); return; }
  roundRect(ctx, r, shape === "sharp" ? 0 : rad);
}

export function roundRect(ctx: Ctx, r: Rect, rad: number) {
  ctx.beginPath();
  ctx.moveTo(r.x + rad, r.y);
  ctx.arcTo(r.x + r.w, r.y, r.x + r.w, r.y + r.h, rad);
  ctx.arcTo(r.x + r.w, r.y + r.h, r.x, r.y + r.h, rad);
  ctx.arcTo(r.x, r.y + r.h, r.x, r.y, rad);
  ctx.arcTo(r.x, r.y, r.x + r.w, r.y, rad);
  ctx.closePath();
}

/** Fits `text` into `box` (up to two lines) using the theme's title font. */
export function layoutIn(ctx: Ctx, theme: Theme, text: string, box: Rect, maxPx: number, minPx: number, preferBigger = false): TextLayout {
  return layoutText(
    (s, px) => { ctx.font = themeFont(theme, "title", px); return ctx.measureText(s).width; },
    text, box.w - 60, maxPx, minPx, preferBigger, // 30 px inset each side: glyphs overhang their measured width
  );
}

/** Filled text, with the theme's outline (titleStyle) when it has one. */
function styledText(ctx: Ctx, theme: Theme, text: string, x: number, y: number, color: string, opts: { useFill?: boolean; haloColor?: string } = {}) {
  const ts = theme.titleStyle;
  if (ts && outlineOn) {
    ctx.save();
    ctx.lineJoin = "round"; ctx.miterLimit = 2;
    ctx.lineWidth = ts.strokeWidth * 1.5;
    ctx.strokeStyle = opts.haloColor ?? ts.stroke;
    ctx.strokeText(text, x, y);
    ctx.restore();
  }
  ctx.fillStyle = ts?.fill && opts.useFill ? ts.fill : color;
  ctx.fillText(text, x, y);
}

export function drawLines(ctx: Ctx, theme: Theme, lay: TextLayout, box: Rect, color: string, opts: { useFill?: boolean; haloColor?: string } = {}) {
  ctx.font = themeFont(theme, "title", lay.px);
  ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const lh = lay.px * 1.15, y0 = box.y + box.h / 2 - ((lay.lines.length - 1) * lh) / 2;
  lay.lines.forEach((l, i) => styledText(ctx, theme, l, box.x + box.w / 2, y0 + i * lh, color, opts));
}

/** Layout of the reveal text for a country name (exported so tests can check it fits the card). */
export function layoutReveal(ctx: Ctx, theme: Theme, name: string): TextLayout {
  return layoutIn(ctx, theme, name, LAYOUT.flagCard, 110, 44);
}

/** `fallback` is a shorter title used when `titleOverride` does not fit next to the badge even at the smallest size (wide fonts). */
export function drawHeader(ctx: Ctx, theme: Theme, q: QuizQuestion, titleOverride?: string, h: Rect = LAYOUT.header, fallback?: string) {
  const p = theme.palette;
  ctx.textBaseline = "middle"; ctx.textAlign = "left";
  const label = BAND_LABEL[q.band];
  ctx.font = themeFont(theme, "body", 40);
  const bw = ctx.measureText(label).width + 56;
  let title = titleOverride ?? `FLAG ${q.index + 1}/10`;
  if (fallback) { ctx.font = themeFont(theme, "title", 34); if (ctx.measureText(title).width > h.w - bw - 30) title = fallback; ctx.font = themeFont(theme, "body", 40); }
  // Shrink the title so wide fonts never run into the difficulty badge.
  const px = fitText((x) => { ctx.font = themeFont(theme, "title", x); return ctx.measureText(title).width; }, h.w - bw - 30, 72, 34);
  ctx.font = themeFont(theme, "title", px);
  styledText(ctx, theme, title, h.x, h.y + h.h / 2, p.text, { useFill: true });
  ctx.font = themeFont(theme, "body", 40);
  const badge: Rect = { x: h.x + h.w - bw, y: h.y + 35, w: bw, h: 60 };
  roundRect(ctx, badge, 30); ctx.fillStyle = TIER[q.band].bg; ctx.fill();
  ctx.fillStyle = TIER[q.band].fg; ctx.textAlign = "center"; ctx.fillText(label, badge.x + bw / 2, badge.y + 32);
}

/** Progress: 10 segments in the tier colors (the easy-to-impossible ladder), done ones solid, the current one bright and taller, plus "3/10". */
function drawProgress(ctx: Ctx, f: FrameInput, current: number, done: boolean) {
  const d = LAYOUT.dots, theme = f.theme, p = theme.palette, qs = f.timeline.spec.questions, n = qs.length || 10;
  const labelW = 160, gap = 10, barW = d.w - labelW, segW = (barW - gap * (n - 1)) / n, cy = d.y + d.h / 2;
  for (let i = 0; i < n; i++) {
    const tier = TIER[qs[i]?.band ?? "easy"], cur = i === current, h = cur ? 30 : 18;
    const r: Rect = { x: d.x + i * (segW + gap), y: cy - h / 2, w: segW, h };
    ctx.save();
    ctx.globalAlpha = i < current || (cur && done) ? 1 : cur ? 0.85 : 0.28;
    roundRect(ctx, r, h / 2); ctx.fillStyle = i > current ? p.text : tier.bg; ctx.fill();
    if (cur) { ctx.globalAlpha = 1; ctx.lineWidth = 4; ctx.strokeStyle = "#FFFFFF"; ctx.stroke(); }
    ctx.restore();
  }
  const label = `${current + 1}/${n}`;
  ctx.save(); ctx.textAlign = "right"; ctx.textBaseline = "middle";
  ctx.font = themeFont(theme, "numbers", fitText((x) => { ctx.font = themeFont(theme, "numbers", x); return ctx.measureText(label).width; }, labelW - 50, 52, 28));
  haloText(ctx, label, d.x + d.w - 16, cy + 2, "#FFFFFF", "#000000", 7); // inset: the outline and glyph overhang must stay left of the safe margin
  ctx.restore();
}

/** Capitals quiz: the country name on a dark band along the bottom of the flag card. */
export function drawPrompt(ctx: Ctx, theme: Theme, q: QuizQuestion, c: Rect) {
  if (!q.prompt) return;
  const look = lookOf(theme), shape = look.flagShape, pad = look.flagBorder ? 24 : 0;
  c = cardRect(c, shape);
  const text = q.prompt.toUpperCase(), h = Math.round(c.h * 0.22);
  const band: Rect = { x: c.x + pad, y: c.y + c.h - pad - h, w: c.w - 2 * pad, h };
  ctx.save();
  shapePath(ctx, inset(c, pad), shape, pad ? 20 : 28); ctx.clip();
  ctx.fillStyle = "rgba(0,0,0,0.78)"; ctx.fillRect(band.x, band.y, band.w, band.h);
  const px = fitText((x) => { ctx.font = themeFont(theme, "title", x); return ctx.measureText(text).width; }, band.w - 40, Math.round(h * 0.6), 20);
  ctx.font = themeFont(theme, "title", px); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#FFFFFF";
  ctx.fillText(text, band.x + band.w / 2, band.y + band.h / 2 + 2);
  ctx.restore();
}

export function drawFlagCard(ctx: Ctx, f: FrameInput, q: QuizQuestion, showFlag: boolean, borderColor?: string, slot: Rect = LAYOUT.flagCard, t = 0, clarity = 1) {
  const look = lookOf(f.theme), shape = look.flagShape, c = cardRect(slot, shape), cover = shape === "circle" || shape === "square";
  const frame = look.flagBorder || !!q.cardText, pad = frame ? 24 : 0, r2 = frame ? 20 : 28; // text cards always keep their frame; without it the flag fills the whole card
  if (frame) { shapePath(ctx, c, shape, 36); ctx.fillStyle = f.theme.palette.card; ctx.fill(); }
  if (borderColor) { // inset so the 10 px stroke stays inside the card (and the safe zone)
    shapePath(ctx, inset(c, frame ? 6 : 5), shape, frame ? 30 : 28);
    ctx.lineWidth = 10; ctx.strokeStyle = borderColor; ctx.stroke();
  }
  if (!showFlag) return;
  if (q.cardText) { // text-only quizzes: the sum or the masked word instead of a flag
    const text = borderColor && q.cardReveal ? q.cardReveal : q.cardText;
    const px = fitText((x) => { ctx.font = themeFont(f.theme, "title", x); return ctx.measureText(text).width; }, c.w - 90, Math.round(c.h * 0.4), 24);
    ctx.save(); ctx.font = themeFont(f.theme, "title", px); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    haloText(ctx, text, c.x + c.w / 2, c.y + c.h / 2, borderColor ? "#FFD400" : "#FFFFFF", "#000000", Math.max(6, Math.round(px / 9)));
    ctx.restore();
    return;
  }
  if (q.shape) { // country outline; the reveal fills it with the flag
    const sh = f.assets.shapes.get(q.iso2 ?? "");
    if (!sh) throw new AssetError(`outline missing for ${q.iso2}`);
    const box: Rect = inset(c, pad);
    const k = Math.min((box.w - 28) / sh.w, (box.h - 28) / sh.h); // the outline fills the card: small margins, so the shape reads on a phone
    ctx.save(); shapePath(ctx, box, shape, r2); ctx.clip();
    ctx.translate(box.x + (box.w - sh.w * k) / 2, box.y + (box.h - sh.h * k) / 2); ctx.scale(k, k);
    ctx.lineJoin = "round";
    if (borderColor) {
      const flag = f.assets.flags.get(q.iso2 ?? "");
      if (!flag) throw new AssetError(`flag bitmap missing for ${q.iso2}`);
      ctx.save(); ctx.clip(sh.path); ctx.drawImage(flag, 0, 0, sh.w, sh.h); ctx.restore();
      ctx.lineWidth = 6 / k; ctx.strokeStyle = "#FFFFFF"; ctx.stroke(sh.path);
    } else {
      ctx.fillStyle = f.theme.palette.text; ctx.fill(sh.path);
      ctx.lineWidth = 7 / k; ctx.strokeStyle = f.theme.palette.bgFrom; ctx.stroke(sh.path); // a clear edge around islands and thin coastlines
    }
    ctx.restore();
    return;
  }
  if (q.image) { // landmark photo, cover-fitted with a slow zoom
    const photo = f.assets.images.get(q.image);
    if (!photo) throw new AssetError(`landmark photo missing for ${q.image}`);
    const box: Rect = inset(c, pad);
    const cover = Math.max(box.w / photo.width, box.h / photo.height);
    const hidden = q.effect && clarity < 1;
    ctx.save(); shapePath(ctx, box, shape, r2); ctx.clip();
    if (hidden && q.effect === "zoom") { // start zoomed in on one spot, zoom out over the timer
      const k = cover * (1 + (1 - clarity) * 7), [fx, fy] = q.focus ?? [0.5, 0.5];
      const w = photo.width * k, h = photo.height * k;
      const x = Math.min(box.x, Math.max(box.x + box.w - w, box.x + box.w / 2 - fx * w)), y = Math.min(box.y, Math.max(box.y + box.h - h, box.y + box.h / 2 - fy * h));
      ctx.drawImage(photo, x, y, w, h);
    } else if (hidden && q.effect === "pixel") { // coarse pixels that sharpen
      const n = Math.max(5, Math.round(5 + clarity * clarity * 70)), sw = n, sh = Math.max(1, Math.round((n * box.h) / box.w));
      const tiny = new OffscreenCanvas(sw, sh), g = tiny.getContext("2d")!;
      g.drawImage(photo, (photo.width - box.w / cover) / 2, (photo.height - box.h / cover) / 2, box.w / cover, box.h / cover, 0, 0, sw, sh);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tiny, box.x, box.y, box.w, box.h);
      ctx.imageSmoothingEnabled = true;
    } else {
      const blur = hidden && q.effect === "blur";
      const k = cover * (blur ? 1.15 : 1.05 + 0.03 * Math.sin(t * 0.8));
      const w = photo.width * k, h = photo.height * k;
      if (blur) ctx.filter = `blur(${Math.round((1 - clarity) * 40)}px)`;
      ctx.drawImage(photo, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h);
      ctx.filter = "none";
    }
    ctx.restore();
    return;
  }
  const img = f.assets.flags.get(q.fakeHue && !borderColor ? `${q.iso2}|fake` : q.iso2 ?? ""); // the reveal (bordered) shows the real flag
  if (!img) throw new AssetError(`flag bitmap missing for ${q.iso2}`);
  const inner: Rect = inset(c, pad);
  ctx.save(); shapePath(ctx, inner, shape, r2); ctx.clip();
  // Waving flag: thin vertical strips shifted by a travelling sine (pure function of t).
  // Circle and square cards show the middle of the flag (cover) instead of squashing it.
  const srcW = cover ? Math.min(img.width, (img.height * inner.w) / inner.h) : img.width, srcX = (img.width - srcW) / 2;
  const step = 6, n = Math.ceil(inner.w / step);
  for (let i = 0; i < n; i++) {
    const dy = Math.sin(t * 3 + i * 0.3) * 4;
    ctx.drawImage(img, srcX + (srcW * i) / n, 0, srcW / n, img.height, inner.x + i * step, inner.y - 6 + dy, step + 0.6, inner.h + 12);
  }
  ctx.restore();
}

export function haloText(ctx: Ctx, text: string, x: number, y: number, fill: string, halo = "#000000", width = 8) {
  if (outlineOn) { ctx.save(); ctx.lineJoin = "round"; ctx.lineWidth = width; ctx.strokeStyle = halo; ctx.strokeText(text, x, y); ctx.restore(); }
  ctx.fillStyle = fill; ctx.fillText(text, x, y);
}

export function drawThinBar(ctx: Ctx, theme: Theme, r: Rect, progress: number) {
  const p = theme.palette;
  roundRect(ctx, r, r.h / 2); ctx.fillStyle = p.card; ctx.fill();
  const w = Math.max(r.h, r.w * (1 - progress));
  ctx.save(); roundRect(ctx, r, r.h / 2); ctx.clip();
  ctx.fillStyle = (1 - progress) * 3 <= 1 ? p.wrong : p.accent; ctx.fillRect(r.x, r.y, w, r.h);
  ctx.restore();
}

/** `r` = seconds since the reveal started (the correct row flashes white for 0.4 s). */
export function drawOptions(ctx: Ctx, theme: Theme, q: QuizQuestion, reveal: boolean, rows: { x: number; y: number; w: number; h: number; gap: number } = styleRects("options", "medium").rows!, r = 1) {
  const { x, y, w, h, gap } = rows, p = theme.palette, o = q.options!, revealT = r;
  o.names.forEach((name, i) => {
    const r: Rect = { x, y: y + i * (h + gap), w, h };
    const isRight = i === o.correct;
    ctx.save();
    if (reveal && !isRight) ctx.globalAlpha = 0.4;
    roundRect(ctx, r, 30); ctx.fillStyle = reveal && isRight ? p.correct : p.card; ctx.fill();
    const cr = h / 2 - 14, cx = r.x + 20 + cr + 4, cy = r.y + h / 2;
    ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2); ctx.fillStyle = reveal && isRight ? "#FFFFFF" : p.accent; ctx.fill();
    ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.fillStyle = reveal && isRight ? p.correct : "#FFFFFF";
    ctx.font = themeFont(theme, "title", 52); ctx.fillText("ABCD"[i], cx, cy + 2);
    const px = fitText((s) => { ctx.font = themeFont(theme, "body", s); return ctx.measureText(name).width; }, w - 2 * cr - 150, 54, 28);
    ctx.font = themeFont(theme, "body", px); ctx.textAlign = "left"; ctx.fillStyle = reveal && isRight ? "#FFFFFF" : p.text;
    ctx.fillText(name, cx + cr + 24, cy + 2);
    if (reveal && isRight) { ctx.textAlign = "right"; ctx.font = themeFont(theme, "title", 64); ctx.fillText("\u2713", r.x + w - 28, cy + 2); }
    if (reveal && isRight && revealT < 0.4) { roundRect(ctx, inset(r, 4), 26); ctx.globalAlpha = 1 - revealT / 0.4; ctx.lineWidth = 8; ctx.strokeStyle = "#FFFFFF"; ctx.stroke(); }
    ctx.restore();
  });
}

function drawList(ctx: Ctx, f: FrameInput, q: QuizQuestion, reveal: boolean, revealT = 1) {
  const { x, y, rowH, count } = styleRects("list", lookOf(f.theme).flagSize).list!, specQs = f.timeline.spec.questions, theme = f.theme;
  ctx.save(); ctx.textBaseline = "middle"; ctx.textAlign = "left";
  for (let i = 0; i < count; i++) {
    const cy = y + i * rowH + rowH / 2, done = i < q.index || (i === q.index && reveal);
    const tier = TIER[specQs[i].band];
    if (i === q.index) {
      roundRect(ctx, { x, y: y + i * rowH + 3, w: 760, h: rowH - 6 }, 22); ctx.fillStyle = tier.bg; ctx.globalAlpha = 0.28; ctx.fill();
      if (reveal && revealT < 0.4) { ctx.globalAlpha = 0.6 * (1 - revealT / 0.4); ctx.fillStyle = "#FFFFFF"; ctx.fill(); } // flash on the answer
      ctx.globalAlpha = 1;
    }
    // Tier-colored number badge: viewers see the easy-to-impossible ladder before it happens.
    const r = rowH / 2 - 8, bx = x + 8 + r;
    ctx.globalAlpha = done || i === q.index ? 1 : 0.55;
    ctx.beginPath(); ctx.arc(bx, cy, r, 0, Math.PI * 2); ctx.fillStyle = tier.bg; ctx.fill();
    ctx.globalAlpha = 1;
    const k = rowH / 79; // fonts follow the row height (the extra large card leaves 60 px rows)
    ctx.fillStyle = tier.fg; ctx.textAlign = "center"; ctx.font = themeFont(theme, "numbers", Math.round(46 * k));
    ctx.fillText(String(i + 1), bx, cy + 3);
    const label = done ? specQs[i].name : i === count - 1 ? "IMPOSSIBLE" : "";
    if (label) {
      ctx.textAlign = "left";
      const px = fitText((s) => { ctx.font = themeFont(theme, "title", s); return ctx.measureText(label).width; }, 760 - 2 * r - 50, Math.round(68 * k), 24);
      ctx.font = themeFont(theme, "title", px);
      haloText(ctx, label, x + 2 * r + 36, cy + 3, done ? "#FFFFFF" : TIER.impossible.bg, "#000000", 9);
    }
  }
  ctx.restore();
}

export function drawBigText(ctx: Ctx, theme: Theme, lines: string[], box: Rect, alpha: number) {
  ctx.save(); ctx.globalAlpha = alpha;
  const lay = layoutIn(ctx, theme, lines.join(" "), box, 120, 56, true);
  drawLines(ctx, theme, lay.lines.length > 1 || lines.length === 1 ? lay : { ...lay, lines }, box, theme.palette.text, { useFill: true });
  ctx.restore();
}

function drawHook(ctx: Ctx, f: FrameInput, alpha: number, pop = 1) {
  const spec = f.timeline.spec;
  ctx.save(); ctx.globalAlpha = alpha;
  const box = LAYOUT.hook, cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  ctx.translate(cx, cy); ctx.scale(pop, pop); ctx.translate(-cx, -cy);
  // The hook is the first thing a scroller sees, so it fills its box: up to four lines as big as they fit, not two small ones.
  const lay = layoutBlock((s, px) => { ctx.font = themeFont(f.theme, "title", px); return ctx.measureText(s).width; }, hookText(spec), box.w - 60, box.h - 80, 170, 40);
  drawLines(ctx, f.theme, lay, box, f.theme.palette.text, { useFill: true });
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = f.theme.palette.accent;
  ctx.font = themeFont(f.theme, "body", 64); ctx.fillText(`10 ${wording(spec.quiz).many}${partTag(spec)}`, cx, box.y + box.h + 50);
  ctx.restore();
}

/** Persistent series line shown above every question (like "ASIA: EASY TO IMPOSSIBLE #38"). */
function drawTopline(ctx: Ctx, theme: Theme, spec: { part: number; noPart?: boolean; quiz?: string }) {
  const r = LAYOUT.topline, text = `EASY TO IMPOSSIBLE${partTag(spec)}`, acc = formatAccent(spec.quiz);
  const px = fitText((x) => { ctx.font = themeFont(theme, "body", x); return ctx.measureText(text).width; }, r.w - 80, 32, 20);
  ctx.save(); ctx.font = themeFont(theme, "body", px);
  const pw = Math.min(r.w, ctx.measureText(text).width + 56), pill: Rect = { x: r.x + (r.w - pw) / 2, y: r.y + 4, w: pw, h: r.h - 8 };
  roundRect(ctx, pill, pill.h / 2); ctx.fillStyle = acc.bg; ctx.fill();
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = acc.fg;
  ctx.fillText(text, r.x + r.w / 2, r.y + r.h / 2 + 1);
  ctx.restore();
}

/** "DID YOU KNOW?" panel that covers the answer area while the fun fact is read out. */
export function drawFactPanel(ctx: Ctx, f: FrameInput, fact: string, style: AnswerStyle, alpha: number, at?: Rect) {
  const theme = f.theme, p = theme.palette;
  const sr = style === "open" ? undefined : styleRects(style, lookOf(theme).flagSize);
  const panel: Rect = at ?? (style === "list" ? { x: 160, y: sr!.list!.y, w: 760, h: 1660 - sr!.list!.y } : style === "options" ? { x: 160, y: sr!.bar.y, w: 760, h: 486 } : { x: 160, y: 1070, w: 760, h: 430 });
  ctx.save(); ctx.globalAlpha = alpha;
  roundRect(ctx, panel, 40); ctx.fillStyle = p.bgFrom; ctx.fill(); // opaque, so the list underneath does not show through
  ctx.fillStyle = p.card; ctx.fill();
  roundRect(ctx, { x: panel.x + 4, y: panel.y + 4, w: panel.w - 8, h: panel.h - 8 }, 36); ctx.lineWidth = 8; ctx.strokeStyle = p.accent; ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const headPx = Math.min(72, Math.round(panel.h * 0.14));
  ctx.font = themeFont(theme, "title", headPx);
  haloText(ctx, "DID YOU KNOW?", panel.x + panel.w / 2, panel.y + 24 + headPx * 0.7, "#FFD400", "#000000", 8);
  const box: Rect = { x: panel.x + 24, y: panel.y + headPx + 60, w: panel.w - 48, h: panel.h - headPx - 100 };
  // Greedy word wrap at the largest size that fits the panel (the title layout helper only does two lines).
  const wrap = (px: number): string[] => {
    ctx.font = themeFont(theme, "body", px);
    const lines: string[] = []; let cur = "";
    for (const w of fact.split(" ")) { const next = cur ? `${cur} ${w}` : w; if (cur && ctx.measureText(next).width > box.w - 40) { lines.push(cur); cur = w; } else cur = next; }
    return cur ? [...lines, cur] : lines;
  };
  let px = 72, lines = wrap(px);
  while (px > 34 && lines.length * px * 1.25 > box.h) { px -= 4; lines = wrap(px); }
  ctx.font = themeFont(theme, "body", px);
  const lh = px * 1.25, y0 = box.y + box.h / 2 - ((lines.length - 1) * lh) / 2;
  lines.forEach((l, i) => haloText(ctx, l, box.x + box.w / 2, y0 + i * lh, "#FFFFFF", "#000000", Math.max(5, Math.round(px / 10))));
  ctx.restore();
}

function drawLevelUp(ctx: Ctx, f: FrameInput, q: QuizQuestion, k: number, tt: number) {
  const card = LAYOUT.flagCard, tier = TIER[q.band];
  ctx.save();
  ctx.translate(0, Math.sin(tt * 70) * 12 * (1 - k)); // vertical shake that settles (horizontal would leave the safe zone)
  drawFlagCard(ctx, { ...f, theme: { ...f.theme, look: { ...lookOf(f.theme), flagShape: "rounded", flagBorder: true } } }, q, false); // the level-up panel is always the framed rounded card
  drawBigText(ctx, f.theme, ["LEVEL UP!"], { x: card.x, y: card.y + 40, w: card.w, h: 200 }, 1);
  const pill: Rect = { x: card.x + 80, y: card.y + 290, w: card.w - 160, h: 150 };
  roundRect(ctx, pill, 40); ctx.fillStyle = tier.bg; ctx.fill();
  ctx.fillStyle = tier.fg; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const label = BAND_LABEL[q.band]; // wide fonts (retro-arcade) push "IMPOSSIBLE" past the pill and the safe zone at 96 px
  const labelPx = fitText((x) => { ctx.font = themeFont(f.theme, "title", x); return ctx.measureText(label).width; }, pill.w - 40, 96, 40);
  ctx.font = themeFont(f.theme, "title", labelPx); ctx.fillText(label, pill.x + pill.w / 2, pill.y + pill.h / 2 + 4);
  ctx.save(); roundRect(ctx, card, 36); ctx.clip(); // flash stays inside the card (keeps the safe zone clean)
  ctx.globalAlpha = Math.max(0, 0.6 - k * 1.2); ctx.fillStyle = "#FFFFFF"; ctx.fillRect(card.x, card.y, card.w, card.h);
  ctx.restore();
  ctx.restore();
}

/** Shorts outro: the four score tiers as small pills that pop in one after another (the long video has a full score screen instead). */
function drawScoreRows(ctx: Ctx, f: FrameInput, into: number) {
  const n = f.timeline.spec.questions.length || 10, tiers = scoreTiers(n), colors = [TIER.easy, TIER.medium, TIER.hard, TIER.impossible];
  const x0 = 160, w = 760, gap = 12, cols = 2, pw = (w - gap) / cols, ph = 66, y0 = 1430;
  tiers.slice().reverse().forEach((t, j) => {
    const i = tiers.length - 1 - j, show = easeOut(into * 4 - j * 0.5);
    if (show <= 0) return;
    const box: Rect = { x: x0 + (j % cols) * (pw + gap), y: y0 + Math.floor(j / cols) * (ph + gap) + (1 - show) * 20, w: pw, h: ph };
    ctx.save(); ctx.globalAlpha = show;
    roundRect(ctx, box, ph / 2); ctx.fillStyle = colors[i].bg; ctx.fill();
    const text = `${t.from === t.to ? t.to : `${t.from}-${t.to}`}: ${t.label}`;
    ctx.fillStyle = colors[i].fg; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = themeFont(f.theme, "title", fitText((x) => { ctx.font = themeFont(f.theme, "title", x); return ctx.measureText(text).width; }, pw - 40, 38, 20));
    ctx.fillText(text, box.x + pw / 2, box.y + ph / 2 + 2);
    ctx.restore();
  });
}

export const renderStats = { frames: 0 };

export function drawFrame(ctx: Ctx, f: FrameInput, t: number): void {
  renderStats.frames++;
  outlineOn = lookOf(f.theme).textOutline;
  if (f.timeline.spec.profile === "long") { drawLandscapeFrame(ctx, f, t); return; }
  const { timeline, theme } = f;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  if (!f.contentOnly) drawBackground(ctx, theme, t, f.assets.background);
  if (f.backgroundOnly) { ctx.restore(); return; }
  const tt = Math.min(Math.max(t, 0), timeline.duration - 1e-6);
  const scene = timeline.scenes.find((s) => tt >= s.start && tt < s.end) ?? timeline.scenes[timeline.scenes.length - 1];
  const q = scene.q !== undefined ? timeline.spec.questions[scene.q] : undefined;
  const p = theme.palette;

  if (scene.kind === "hook") drawHook(ctx, f, 1, 0.85 + 0.15 * Math.min(1, (tt - scene.start) / 0.25));
  else if (scene.kind === "outro") {
    const into = tt - scene.start, len = scene.end - scene.start;
    drawBigText(ctx, theme, ["HOW MANY DID YOU GET?"], LAYOUT.hook, 1);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const fitLine = (text: string, role: "title" | "body", max: number) =>
      fitText((x) => { ctx.font = themeFont(theme, role, x); return ctx.measureText(text).width; }, LAYOUT.hook.w - 80, max, 24);
    const cta = "COMMENT YOUR SCORE!", follow = timeline.spec.noPart ? "SUBSCRIBE for more!" : `SUBSCRIBE for part ${timeline.spec.part + 1}`;
    ctx.font = themeFont(theme, "title", fitLine(cta, "title", 60)); haloText(ctx, cta, LAYOUT.hook.x + LAYOUT.hook.w / 2, LAYOUT.hook.y + LAYOUT.hook.h + 20, "#FFD400");
    ctx.fillStyle = p.accent; ctx.font = themeFont(theme, "body", fitLine(follow, "body", 48));
    ctx.fillText(follow, LAYOUT.hook.x + LAYOUT.hook.w / 2, LAYOUT.hook.y + LAYOUT.hook.h + 100);
    drawScoreRows(ctx, f, into);
    const fade = (into - (len - 0.5)) / 0.5; // loop-friendly: fade into the hook frame
    if (fade > 0) drawHook(ctx, f, Math.min(1, fade));
  } else if (q) {
    drawTopline(ctx, theme, timeline.spec);
    const style = timeline.spec.answerStyle;
    drawHeader(ctx, theme, q, style === "list" ? `${wording(timeline.spec.quiz).list}  ${q.index + 1}/10` : `${wording(timeline.spec.quiz).one} ${q.index + 1}/10`, LAYOUT.header, style === "list" ? wording(timeline.spec.quiz).list : undefined); // the list style has no progress bar, so its heading carries the count
    const look = lookOf(theme), lay = styleRects(style, look.flagSize), card = lay.flagCard;
    if (scene.kind === "diffUp") {
      drawLevelUp(ctx, f, q, (tt - scene.start) / (scene.end - scene.start), tt);
      const cta = ctaAt(timeline.spec, q.index);
      if (cta) {
        const box = LAYOUT.reveal;
        roundRect(ctx, { x: box.x, y: box.y + 10, w: box.w, h: box.h - 20 }, 40); ctx.fillStyle = p.accent; ctx.fill();
        const lay = layoutIn(ctx, theme, CTA_BANNER[cta], { ...box, y: box.y + 10, h: box.h - 20 }, 72, 36, true);
        ctx.font = themeFont(theme, "title", lay.px); ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const lh = lay.px * 1.15, y0 = box.y + box.h / 2 - ((lay.lines.length - 1) * lh) / 2;
        lay.lines.forEach((l, i) => haloText(ctx, l, box.x + box.w / 2, y0 + i * lh, "#FFFFFF", "#000000", 8));
      }
    } else if (scene.kind === "timer") {
      const zs = 0.86 + 0.14 * easeOut((tt - scene.start) / 0.3), zx = card.x + card.w / 2, zy = card.y + card.h / 2; // the picture zooms in as it appears (only ever smaller than the card, so it stays in the safe zone)
      ctx.save(); ctx.translate(zx, zy); ctx.scale(zs, zs); ctx.translate(-zx, -zy);
      drawFlagCard(ctx, f, q, true, undefined, card, tt, 0.1 + 0.75 * Math.min(1, (tt - scene.start) / (scene.end - scene.start)));
      drawPrompt(ctx, theme, q, card);
      if (q.band === "impossible") { // the last question looks different: a pulsing purple frame
        const shape = look.flagShape, c = cardRect(card, shape);
        shapePath(ctx, inset(c, 6), shape, 30); ctx.lineWidth = 12; ctx.strokeStyle = TIER.impossible.bg;
        ctx.globalAlpha = 0.75 + 0.25 * Math.sin(tt * 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
      ctx.restore();
      const dur = scene.end - scene.start, prog = (tt - scene.start) / dur;
      if (style === "open") drawTimer(ctx, look.timer === "auto" ? theme : { ...theme, timer: { ...theme.timer, style: look.timer } }, prog, dur, tt);
      else {
        if (look.timer === "bar") drawThinBar(ctx, theme, lay.bar, prog); else drawRingTimer(ctx, theme, card, prog, dur);
        if (style === "options") drawOptions(ctx, theme, q, false, lay.rows); else drawList(ctx, f, q, false);
      }
    } else {
      drawFlagCard(ctx, f, q, true, p.correct, card, tt);
      drawPrompt(ctx, theme, q, card);
      const r = tt - scene.start;
      if (style === "open") {
        ctx.save();
        const box = LAYOUT.reveal;
        const { alpha, clipFrac } = applyReveal(ctx, theme.reveal.style, r, box.x + box.w / 2, box.y + box.h / 2);
        const bump = r < 0.5 ? 1 + 0.05 * Math.sin((r / 0.5) * Math.PI) : 1, bx = box.x + box.w / 2, by = box.y + box.h / 2; // a small pop after the theme's own entrance (5 %, so it stays in the safe zone)
        ctx.translate(bx, by); ctx.scale(bump, bump); ctx.translate(-bx, -by);
        ctx.globalAlpha = alpha;
        if (clipFrac < 1) { ctx.beginPath(); ctx.rect(box.x, box.y, box.w * clipFrac, box.h); ctx.clip(); }
        let nameBox = box;
        if (q.prompt) { // capitals: the country and its capital together, the capital biggest
          const label = `CAPITAL OF ${q.prompt.toUpperCase()}`;
          ctx.font = themeFont(theme, "body", fitText((x) => { ctx.font = themeFont(theme, "body", x); return ctx.measureText(label).width; }, box.w - 60, 40, 22));
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          haloText(ctx, label, bx, box.y + 22, formatAccent(timeline.spec.quiz).bg, "#000000", 7);
          nameBox = { ...box, y: box.y + 46, h: box.h - 46 };
        }
        const lay = layoutIn(ctx, theme, q.name, nameBox, 120, 40);
        drawLines(ctx, theme, lay, nameBox, p.correct, { haloColor: p.bgFrom });
        ctx.restore();
        drawConfetti(ctx, theme, q.index, r);
      } else {
        if (look.timer === "bar") drawThinBar(ctx, theme, lay.bar, 1);
        if (style === "options") drawOptions(ctx, theme, q, true, lay.rows, r); else drawList(ctx, f, q, true, r);
        drawConfetti(ctx, theme, q.index, r);
      }
      if (q.fact && scene.factAt !== undefined && tt >= scene.factAt) drawFactPanel(ctx, f, q.fact, style, Math.min(1, (tt - scene.factAt) / 0.2));
    }
    if (style !== "list") drawProgress(ctx, f, q.index, scene.kind === "reveal");
  }
  if (f.safeOverlay) {
    ctx.fillStyle = "rgba(255,0,0,0.25)";
    ctx.fillRect(0, 0, W, SAFE.top); ctx.fillRect(0, H - SAFE.bottom, W, SAFE.bottom); ctx.fillRect(W - SAFE.right, 0, SAFE.right, H);
  }
  ctx.restore();
}
