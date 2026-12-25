import fs from "node:fs";
import path from "node:path";
import { appPath } from "./paths.mjs";

export const WIDTH = 1080;
export const HEIGHT = 1920;
export const FPS = 30;
export const AUDIO_LEAD = 0.18;
export const AUDIO_TAIL = 0.45;
export const MIN_BEAT = 3.6;

const LAYOUTS = ["hero", "statement", "stamp", "quote", "list", "outro"];
const MIDDLE_LAYOUTS = ["statement", "stamp", "quote", "list"];
const THEMES = {
  hero: { theme: "dark", bg: "#14110F", fg: "#FBF1DC", accent: "#FFD42A", accent2: "#F0502D" },
  statement: { theme: "light", bg: "#F2E5CB", fg: "#17130F", accent: "#F0502D", accent2: "#2545E8" },
  stamp: { theme: "dark", bg: "#2545E8", fg: "#FFF8EA", accent: "#FFD42A", accent2: "#FF8FB1" },
  quote: { theme: "dark", bg: "#F0502D", fg: "#FFF8EA", accent: "#FFD42A", accent2: "#17130F" },
  list: { theme: "light", bg: "#FFD42A", fg: "#17130F", accent: "#F0502D", accent2: "#2545E8" },
  outro: { theme: "dark", bg: "#17130F", fg: "#FBF1DC", accent: "#FFD42A", accent2: "#F0502D" },
};
const DEFAULT_KICKERS = {
  hero: "先别划走",
  statement: "划重点",
  stamp: "拆开来看",
  quote: "记住这句话",
  list: "马上能用",
  outro: "轮到你了",
};

const pad2 = (n) => String(n).padStart(2, "0");
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Approximate rendered text width in em units (CJK = 1, Latin = 0.56). */
export function textUnits(text) {
  let units = 0;
  for (const ch of String(text ?? "")) {
    if (/\s/.test(ch)) units += 0.3;
    else if (/[A-Za-z0-9]/.test(ch)) units += 0.56;
    else if (/[.,:;'`\-]/.test(ch)) units += 0.32;
    else units += 1;
  }
  return units;
}

/** Greedy title wrapping at punctuation and spaces, with per-character hard splits. */
export function wrapTitle(text, maxUnits) {
  const raw = String(text ?? "").replace(/\r/g, "").trim();
  if (!raw) return [""];
  const lines = [];
  const paragraphs = raw.split(/\n+/);
  for (const para of paragraphs) {
    const atoms = [];
    let buf = "";
    for (const ch of para) {
      buf += ch;
      if (/[，。！？；：、,.!?;:—…]/.test(ch)) {
        atoms.push(buf);
        buf = "";
      } else if (/\s/.test(ch)) {
        atoms.push(buf);
        buf = "";
      }
    }
    if (buf.trim()) atoms.push(buf);
    let cur = "";
    const pushLine = () => {
      if (cur.trim()) lines.push(cur.trim());
      cur = "";
    };
    for (const atom of atoms) {
      if (textUnits(atom) > maxUnits) {
        if (cur.trim()) pushLine();
        let chunk = "";
        for (const ch of atom) {
          if (chunk && textUnits(chunk + ch) > maxUnits) {
            lines.push(chunk.trim());
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        cur = chunk;
        continue;
      }
      if (cur && textUnits(cur + atom) > maxUnits) pushLine();
      cur += atom;
    }
    pushLine();
  }
  return lines.length ? lines : [raw];
}

export function chooseLayout(index, count) {
  if (index === 0) return "hero";
  if (index === count - 1) return "outro";
  return MIDDLE_LAYOUTS[(index - 1) % MIDDLE_LAYOUTS.length];
}

/** Pick a font size that keeps all title lines inside the available width. */
export function fitTitle(title, { maxUnits, baseSize, width, maxLines, minSize = 42 }) {
  let units = maxUnits;
  let lines = wrapTitle(title, units);
  let guard = 0;
  while (lines.length > maxLines && units < 30 && guard < 24) {
    units += 1;
    lines = wrapTitle(title, units);
    guard += 1;
  }
  const widest = Math.max(...lines.map(textUnits), 1);
  const size = Math.max(minSize, Math.min(baseSize, Math.floor((width / widest) * 0.93)));
  return { lines, size, units, widest };
}

function renderTitle(className, fit, { highlight = "" } = {}) {
  const inner = fit.lines
    .map((line) => {
      let html = escapeHtml(line);
      if (highlight && line.includes(highlight)) {
        html = html.replace(escapeHtml(highlight), `<span class="hl">${escapeHtml(highlight)}</span>`);
      }
      return `<span class="tl">${html}</span>`;
    })
    .join("");
  return `<div class="${className}" style="font-size:${fit.size}px">${inner}</div>`;
}

/** Split narration into readable caption chunks (at punctuation, hard limit by chars). */
export function splitCaptions(text, maxChars = 28) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const clauses = clean.match(/[^。！？；，、,.!?;:\n]+[。！？；，、,.!?;:]*/g) || [clean];
  const chunks = [];
  let cur = "";
  for (const rawClause of clauses) {
    let clause = rawClause.trim();
    if (!clause) continue;
    while (clause.length > maxChars) {
      if (cur.trim()) {
        chunks.push(cur.trim());
        cur = "";
      }
      let cut = maxChars;
      for (let i = Math.floor(maxChars * 0.75); i < maxChars; i += 1) {
        if (/[，。！？；、,.!?;:\s]/.test(clause[i])) {
          cut = i + 1;
          break;
        }
      }
      chunks.push(clause.slice(0, cut).trim());
      clause = clause.slice(cut).trim();
    }
    if (!clause) continue;
    if (cur.trim() && (cur.length + clause.length) > maxChars) {
      chunks.push(cur.trim());
      cur = "";
    }
    cur += clause;
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.filter(Boolean);
}

function starburstPoints({ points = 24, outer = 244, inner = 176, cx = 250, cy = 250 } = {}) {
  const pts = [];
  for (let i = 0; i < points * 2; i += 1) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI * i) / points - Math.PI / 2;
    pts.push(`${(cx + radius * Math.cos(angle)).toFixed(1)},${(cy + radius * Math.sin(angle)).toFixed(1)}`);
  }
  return pts.join(" ");
}

function starSvg({ id, className, fill, stroke = "#17130F", strokeWidth = 7, points = 24, outer = 244, inner = 176 }) {
  return `<svg class="starburst ${className}" id="${id}" viewBox="0 0 500 500" aria-hidden="true"><polygon points="${starburstPoints({ points, outer, inner })}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round"/></svg>`;
}

export function getKeywords(storyboard) {
  const raw = Array.isArray(storyboard.keywords) ? storyboard.keywords : [];
  const keywords = raw
    .map((value) => String(value ?? "").trim().replace(/[，,、]+$/g, ""))
    .filter(Boolean)
    .slice(0, 3);
  const fallback = ["好懂", "好记", "好分享"];
  while (keywords.length < 3) keywords.push(fallback[keywords.length]);
  return keywords;
}

function renderChips(keywords) {
  return keywords
    .slice(0, 3)
    .map((word, i) => `<span class="chip-wrap"><span class="chip chip-${"abc"[i]}">${escapeHtml(word)}</span></span>`)
    .join("");
}

function chrome(storyboard) {
  return `<div class="chrome"><div class="brand">${escapeHtml(storyboard.series || "一分钟讲明白")}</div><div class="ep">${escapeHtml(
    storyboard.episode || "EP.01",
  )}</div></div>`;
}

function pager(scene, count) {
  const bars = scene._allScenes
    .map((item, idx) => {
      const cls = idx === scene.index - 1 ? "on" : idx < scene.index - 1 ? "done" : "";
      return `<i class="${cls}" style="flex:${Math.max(1, Math.round(item.duration * 10))}"></i>`;
    })
    .join("");
  return `<div class="pager"><span class="count"><b>${pad2(scene.index)}</b> / ${pad2(count)}</span><span class="bars">${bars}</span><span class="foot">${escapeHtml(
    scene._storyboard.episode || "EP.01",
  )}</span></div>`;
}

function captionBlock(scene) {
  const caps = scene.captions
    .map((cap) => `<div class="cap" data-cap="${cap.index}">${escapeHtml(cap.text)}</div>`)
    .join("");
  return `<div class="caption"><div class="caption-tag">口播 / ${pad2(scene.index)}</div><div class="caption-box">${caps}</div></div>`;
}

function sceneFrame(scene, content) {
  const chromeHtml = chrome(scene._storyboard);
  const pagerHtml = pager(scene, scene._allScenes.length);
  const capHtml = captionBlock(scene);
  return `<section class="scene clip theme-${scene.theme}" id="${scene.id}" data-start="${scene.start}" data-duration="${scene.duration}" data-track-index="1" data-layout="${scene.layout}" style="--bg:${scene.palette.bg};--fg:${scene.palette.fg};--accent:${scene.palette.accent};--accent2:${scene.palette.accent2}">
${content}
${chromeHtml}
${capHtml}
${pagerHtml}
<div class="grain"></div>
<div class="wipe" data-layout-allow-occlusion></div>
</section>`;
}

function heroHtml(ctx) {
  const { storyboard, beat, scene, keywords } = ctx;
  const mark = String(storyboard.heroMark || "？").trim() || "？";
  const markChars = [...mark].length;
  const markSize = markChars <= 2 ? 430 : markChars === 3 ? 318 : 244;
  const label = String(storyboard.heroLabel || "ONE MINUTE EXPLAINER").trim();
  const fit = fitTitle(beat.title, { maxUnits: 11, baseSize: 92, width: 848, maxLines: 3 });
  const ticker = `${label} / ${mark} / ${label} / ${mark}`;
  return `
${starSvg({ id: "hero-star", className: "hero-star", fill: "var(--red)", points: 26, outer: 246, inner: 176 })}
<div class="hero-dots dots"></div>
<div class="hero-ring"></div>
<div class="hero-num qi" id="hero-num" style="font-size:${markSize}px">${escapeHtml(mark)}</div>
<div class="hero-bar" id="hero-bar"></div>
<div class="hero-label" id="hero-label">${escapeHtml(label)}</div>
<div class="hero-note" id="hero-note">
  <div class="note-top"><span class="note-tag">${escapeHtml(beat.kicker || DEFAULT_KICKERS.hero)}</span><span class="note-small">ONE MINUTE EXPLAINER</span></div>
  ${renderTitle("hero-title", fit)}
</div>
<div class="tape hero-tape" id="hero-tape"></div>
<div class="hero-sticker" id="hero-sticker">一分钟<br>搞懂</div>
<div class="hero-chips" id="hero-chips">${renderChips(keywords)}</div>
<div class="hero-foot" id="hero-foot">
  <div class="hero-ticker">${escapeHtml(ticker)}</div>
  <div class="hero-mini">${escapeHtml(storyboard.series || "一分钟讲明白")} · ${escapeHtml(scene.episode || "EP.01")}</div>
</div>
<div class="hero-scribble" id="hero-scribble">先笑为敬</div>`;
}

function statementHtml(ctx) {
  const { storyboard, beat, scene, keywords } = ctx;
  const fit = fitTitle(beat.title, { maxUnits: 8, baseSize: 106, width: 846, maxLines: 4 });
  return `
<div class="statement-dots dots"></div>
<div class="statement-disc" id="statement-disc"></div>
<div class="statement-disc2" id="statement-disc2"></div>
<div class="statement-index qi" id="statement-index" data-layout-ignore aria-hidden="true">${pad2(scene.index)}</div>
<div class="pill statement-kicker" id="statement-kicker">${escapeHtml(beat.kicker || DEFAULT_KICKERS.statement)}</div>
<div class="statement-paper" id="statement-paper"><div class="paper-sheet">
  <div class="paper-mark">NOTE ${pad2(scene.index)} / ${escapeHtml(storyboard.episode || "EP.01")}</div>
  ${renderTitle("statement-title", fit)}
  <div class="paper-foot"><span>KEEP IT SIMPLE</span><span class="stars">✦ ✦ ✦</span></div>
</div></div>
<div class="statement-sticker" id="statement-sticker">记住<br>这点</div>
<div class="statement-tags" id="statement-tags">${renderChips(keywords)}</div>
<div class="statement-burst" id="statement-burst">!</div>
<svg class="statement-arrow" id="statement-arrow" viewBox="0 0 184 148" fill="none" aria-hidden="true">
  <path d="M10 20 C 82 2, 148 26, 126 72 C 110 104, 58 94, 76 62 C 94 36, 136 78, 158 128" stroke="#17130F" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 14"/>
  <path d="M130 108 L159 133 L166 95" stroke="#17130F" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
<div class="statement-note" id="statement-note"><div class="note-en qi">REMEMBER THIS</div><div class="note-cn">先记住，<br>再转发。</div></div>`;
}

function stampHtml(ctx) {
  const { beat, keywords } = ctx;
  const fit = fitTitle(beat.title, { maxUnits: 9, baseSize: 102, width: 944, maxLines: 2 });
  const tickerRaw = keywords.join(" ✦ ");
  const ticker = tickerRaw.length > 20 ? "SIMPLE ✦ STICKY ✦ SHAREABLE" : tickerRaw;
  return `
<div class="stamp-dots dots"></div>
${starSvg({ id: "stamp-star", className: "stamp-star", fill: "var(--yellow)", points: 22, outer: 246, inner: 170 })}
<div class="stamp-ring" id="stamp-ring"></div>
<div class="pill stamp-kicker" id="stamp-kicker">${escapeHtml(beat.kicker || DEFAULT_KICKERS.stamp)}</div>
${renderTitle("stamp-title", fit)}
<div class="stamp-rule" id="stamp-rule"></div>
<div class="stamp-strips" id="stamp-strips">
  <div class="stamp-strip stamp-strip-1" id="stamp-strip-1"><span class="strip-num">01</span><span class="strip-word">${escapeHtml(keywords[0])}</span><span class="strip-plus">+1</span></div>
  <div class="stamp-strip stamp-strip-2" id="stamp-strip-2"><span class="strip-num">02</span><span class="strip-word">${escapeHtml(keywords[1])}</span><span class="strip-plus">+1</span></div>
  <div class="stamp-strip stamp-strip-3" id="stamp-strip-3"><span class="strip-num">03</span><span class="strip-word">${escapeHtml(keywords[2])}</span><span class="strip-plus">+1</span></div>
</div>
<div class="tape stamp-tape" id="stamp-tape"></div>
<div class="stamp-stamp" id="stamp-stamp">拆开<br>看</div>
<div class="stamp-foot" id="stamp-foot">
  <div class="stamp-ticker">${escapeHtml(ticker)}</div>
  <div class="stamp-note">${keywords.length} 个关键词，先把它们记住。</div>
</div>`;
}

function quoteHtml(ctx) {
  const { beat, keywords } = ctx;
  const fit = fitTitle(beat.title, { maxUnits: 6, baseSize: 114, width: 828, maxLines: 2 });
  return `
<div class="quote-dots dots"></div>
<div class="quote-disc" id="quote-disc"></div>
<div class="quote-disc2" id="quote-disc2"></div>
<div class="pill quote-kicker" id="quote-kicker">${escapeHtml(beat.kicker || DEFAULT_KICKERS.quote)}</div>
<div class="quote-card" id="quote-card">
  <div class="quote-mark" id="quote-mark" data-layout-ignore aria-hidden="true">“</div>
  ${renderTitle("quote-title", fit)}
  <div class="quote-line" id="quote-line"></div>
  <div class="quote-foot"><span>WORDS TO REMEMBER</span><span class="disc">✦</span></div>
</div>
<div class="quote-badge" id="quote-badge">记住<br>这句</div>
<div class="quote-tags" id="quote-tags">${renderChips(keywords)}</div>
<div class="quote-deco" id="quote-deco"><span class="en">DON'T OVERTHINK IT</span></div>
<div class="quote-spark qi s1" id="quote-spark1" data-layout-ignore aria-hidden="true">✦</div>
<div class="quote-spark qi s2" id="quote-spark2" data-layout-ignore aria-hidden="true">✦</div>`;
}

function listHtml(ctx) {
  const { storyboard, beat, keywords } = ctx;
  const fit = fitTitle(beat.title, { maxUnits: 8, baseSize: 112, width: 944, maxLines: 2 });
  const rows = keywords
    .slice(0, 3)
    .map(
      (word, i) =>
        `<div class="list-row row-${"abc"[i]}" id="list-row-${i + 1}"><div class="list-idx">${pad2(i + 1)}</div><div class="list-word">${escapeHtml(
          word,
        )}</div><div class="list-arrow">→</div></div>`,
    )
    .join("");
  return `
<div class="list-dots dots"></div>
<div class="list-disc" id="list-disc"></div>
<div class="list-ring" id="list-ring"></div>
<div class="pill list-kicker" id="list-kicker">${escapeHtml(beat.kicker || DEFAULT_KICKERS.list)}</div>
${renderTitle("list-title", fit)}
<div class="list-rows" id="list-rows">${rows}</div>
<div class="tape list-tape" id="list-tape"></div>
<div class="list-note" id="list-note"><span class="en">JUST DO IT</span><b>下次就这么接</b></div>
<div class="list-go qi" id="list-go">GO!</div>`;
}

function outroHtml(ctx) {
  const { storyboard, beat, keywords } = ctx;
  const fit = fitTitle(beat.title, { maxUnits: 8, baseSize: 112, width: 944, maxLines: 3 });
  const highlight = keywords.find((word) =>
    fit.lines.some((line) => line.toUpperCase().includes(word.toUpperCase())),
  );
  return `
<div class="outro-dots dots"></div>
${starSvg({ id: "outro-star", className: "outro-star", fill: "var(--red)", points: 24, outer: 246, inner: 174 })}
<div class="pill outro-kicker" id="outro-kicker">${escapeHtml(beat.kicker || DEFAULT_KICKERS.outro)}</div>
${renderTitle("outro-title", fit, { highlight: highlight || "" })}
<div class="outro-question" id="outro-question" data-layout-ignore aria-hidden="true">?</div>
<div class="outro-chips" id="outro-chips">${renderChips(keywords)}</div>
<div class="outro-ribbon" id="outro-ribbon">SAVE · SHARE · REPEAT</div>
<div class="outro-badge" id="outro-badge">评论区<br>见</div>
<div class="outro-follow" id="outro-follow"><span class="dot"></span>关注不迷路，下期接着聊</div>
<div class="outro-mini" id="outro-mini">SEE YOU IN THE COMMENTS</div>`;
}

const RENDERERS = {
  hero: heroHtml,
  statement: statementHtml,
  stamp: stampHtml,
  quote: quoteHtml,
  list: listHtml,
  outro: outroHtml,
};

/** Build the timeline data and final HTML for a rendered project. */
export function buildComposition({ storyboard, tts, audioLead = AUDIO_LEAD, audioTail = AUDIO_TAIL, minBeat = MIN_BEAT }) {
  const beats = storyboard.beats;
  if (!Array.isArray(beats) || beats.length === 0) throw new Error("Storyboard has no beats");
  if (!tts || !Array.isArray(tts.segments) || tts.segments.length !== beats.length) {
    throw new Error(`TTS returned ${tts?.segments?.length ?? 0} segments for ${beats.length} beats`);
  }
  const keywords = getKeywords(storyboard);
  const count = beats.length;
  const scenes = [];
  let cursor = 0;

  for (let i = 0; i < count; i += 1) {
    const beat = beats[i];
    const audio = tts.segments[i];
    const audioDuration = Number(audio.durationSeconds) || (Number(audio.samples) / Number(audio.sampleRate)) || 0;
    if (!audioDuration || audioDuration <= 0) throw new Error(`Audio segment ${i + 1} has no measurable duration`);
    const layout = chooseLayout(i, count);
    const palette = THEMES[layout];
    const start = round3(cursor);
    const duration = round3(Math.max(minBeat, audioLead + audioDuration + audioTail));
    const end = round3(start + duration);
    const audioStart = round3(start + audioLead);
    const chunks = splitCaptions(beat.narration || beat.title);
    const totalWeight = chunks.reduce((sum, chunk) => sum + Math.max(1, chunk.replace(/\s/g, "").length), 0);
    const speechEnd = Math.min(end - 0.22, audioStart + audioDuration);
    let t = audioStart;
    const captions = chunks.map((text, index) => {
      const weight = Math.max(1, text.replace(/\s/g, "").length);
      const cStart = round3(t);
      t += ((speechEnd - audioStart) * weight) / totalWeight;
      return { index, text, start: cStart, end: round3(t), duration: round3(t - cStart) };
    });
    if (captions.length) captions[captions.length - 1].end = round3(speechEnd);
    const scene = {
      index: i + 1,
      id: `sc-${i + 1}`,
      layout,
      theme: palette.theme,
      palette,
      title: beat.title,
      kicker: beat.kicker || DEFAULT_KICKERS[layout],
      start,
      duration,
      end,
      audioStart,
      audioDuration: round3(audioDuration),
      audioFile: audio.file,
      audioProvider: tts.provider || "kokoro",
      voice: audio.voice || tts.voice || "",
      captions,
      _allScenes: scenes,
      _storyboard: storyboard,
    };
    scenes.push(scene);
    cursor = end;
  }
  const total = round3(cursor);

  // Add the storyboard now that adjacent scenes are known for proportional pager bars.
  const ctxBase = { storyboard, keywords, scenes, total };
  const sectionsHtml = scenes
    .map((scene) => {
      const ctx = { ...ctxBase, beat: beats[scene.index - 1], scene };
      return sceneFrame(scene, RENDERERS[scene.layout](ctx));
    })
    .join("\n");

  const audioHtml = scenes
    .map(
      (scene) =>
        `<audio id="vo-${scene.index}" class="clip" data-start="${scene.audioStart}" data-duration="${scene.audioDuration}" data-track-index="90" src="assets/audio/${escapeHtml(
          scene.audioFile,
        )}" data-volume="1"></audio>`,
    )
    .join("\n");

  const css = fs.readFileSync(appPath("templates", "composition.css"), "utf8");
  const timelineData = {
    total,
    scenes: scenes.map((scene) => ({
      index: scene.index,
      start: scene.start,
      duration: scene.duration,
      end: scene.end,
      layout: scene.layout,
      captions: scene.captions,
    })),
  };
  const script = `<script src="assets/vendor/gsap.min.js"></script>
<script>
(function(){
  var DATA = ${JSON.stringify(timelineData).replace(/</g, "\\u003c")};
  window.__timelines = window.__timelines || {};
  var tl = gsap.timeline({paused:true});
  var S = DATA.scenes;

  function addCaptions(R, s, at) {
    s.captions.forEach(function(c, j){
      var sel = R + ' .cap[data-cap="' + j + '"]';
      tl.fromTo(sel, {autoAlpha:0, y:16}, {autoAlpha:1, y:0, duration:0.16, ease:'power2.out'}, c.start);
      tl.set(sel, {autoAlpha:0}, Math.max(c.start + 0.17, c.end - 0.03));
    });
  }

  S.forEach(function(s, idx){
    var R = '#sc-' + s.index;
    var T = s.start;
    function at(t){ return T + t; }
    function until(t){ return Math.max(0.25, s.end - T - 0.08 - t); }
    tl.set(R, {autoAlpha:1}, T);
    tl.fromTo(R + ' .wipe', {xPercent:0}, {xPercent:125, duration:0.34, ease:'power3.in'}, T);
    addCaptions(R, s, at);
    var L = s.layout;

    if (L === 'hero') {
      var star = R + ' .hero-star', num = R + ' .hero-num', note = R + ' .hero-note', tape = R + ' .hero-tape';
      tl.fromTo(star, {scale:0.25, rotation:-50, autoAlpha:0}, {scale:1, rotation:0, autoAlpha:1, duration:0.62, ease:'back.out(1.8)'}, at(0.05));
      tl.to(star, {rotation:9, duration:until(0.8), ease:'none'}, at(0.8));
      tl.fromTo(num, {y:-120, scale:0.55, autoAlpha:0}, {y:0, scale:1, autoAlpha:1, duration:0.70, ease:'back.out(1.7)'}, at(0.12));
      tl.to(num, {y:16, duration:until(0.95), ease:'sine.inOut'}, at(0.95));
      tl.fromTo(R + ' .hero-bar', {scaleX:0, autoAlpha:0}, {scaleX:1, autoAlpha:1, duration:0.30, ease:'power2.out', transformOrigin:'left center'}, at(0.35));
      tl.fromTo(R + ' .hero-label', {autoAlpha:0, x:-40}, {autoAlpha:1, x:0, duration:0.36, ease:'power2.out'}, at(0.5));
      tl.fromTo(note, {x:-1080, rotation:-9, autoAlpha:0}, {x:0, rotation:-2.2, autoAlpha:1, duration:0.66, ease:'power4.out'}, at(0.46));
      tl.fromTo(R + ' .note-tag', {scale:0.6, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.30, ease:'back.out(2)'}, at(0.9));
      tl.fromTo(R + ' .hero-title .tl', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'power3.out', stagger:0.12}, at(1.02));
      tl.fromTo(tape, {scale:0.4, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.26, ease:'back.out(2)'}, at(1.0));
      tl.fromTo(R + ' .hero-sticker', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.42, ease:'back.out(2.1)'}, at(0.78));
      tl.fromTo(R + ' .hero-chips .chip', {y:46, scale:0.7, autoAlpha:0}, {y:0, scale:1, autoAlpha:1, duration:0.36, ease:'back.out(1.8)', stagger:0.13}, at(1.62));
      tl.fromTo(R + ' .hero-foot', {x:150, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.5, ease:'power3.out'}, at(2.0));
      tl.fromTo(R + ' .hero-scribble', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.34, ease:'back.out(2)'}, at(2.22));
      tl.to(note, {y:-8, duration:until(2.25), ease:'sine.inOut'}, at(2.25));
    } else if (L === 'statement') {
      var paper = R + ' .statement-paper', sNote = R + ' .statement-note';
      tl.fromTo(R + ' .statement-index', {x:-120, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.5, ease:'power3.out'}, at(0.08));
      tl.fromTo(R + ' .statement-disc', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.65, ease:'power3.out'}, at(0.05));
      tl.fromTo(R + ' .statement-disc2', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.5, ease:'back.out(2)'}, at(0.3));
      tl.fromTo(R + ' .statement-kicker', {x:-140, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.42, ease:'power3.out'}, at(0.22));
      tl.fromTo(paper, {y:-130, rotation:-7, autoAlpha:0}, {y:0, rotation:-1.4, autoAlpha:1, duration:0.66, ease:'power4.out'}, at(0.18));
      tl.fromTo(R + ' .paper-mark', {autoAlpha:0, x:-30}, {autoAlpha:1, x:0, duration:0.3, ease:'power2.out'}, at(0.72));
      tl.fromTo(R + ' .statement-title .tl', {y:44, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.4, ease:'power3.out', stagger:0.12}, at(0.82));
      tl.fromTo(R + ' .paper-foot', {autoAlpha:0}, {autoAlpha:1, duration:0.3, ease:'power2.out'}, at(1.25));
      tl.fromTo(R + ' .statement-sticker', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.4, ease:'back.out(2.1)'}, at(0.72));
      tl.fromTo(R + ' .statement-tags .chip', {y:40, autoAlpha:0, scale:0.72}, {y:0, autoAlpha:1, scale:1, duration:0.34, ease:'back.out(1.8)', stagger:0.12}, at(1.35));
      tl.fromTo(R + ' .statement-burst', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.42, ease:'back.out(2)'}, at(1.02));
      tl.fromTo(R + ' .statement-arrow', {autoAlpha:0, x:-20}, {autoAlpha:1, x:0, duration:0.35, ease:'power2.out'}, at(1.45));
      tl.fromTo(sNote, {x:360, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.48, ease:'power4.out'}, at(1.48));
      tl.to(paper, {y:-8, duration:until(1.95), ease:'sine.inOut'}, at(1.95));
    } else if (L === 'stamp') {
      var sStar = R + ' .stamp-star', sRing = R + ' .stamp-ring';
      tl.fromTo(sStar, {scale:0.2, rotation:-70, autoAlpha:0}, {scale:1, rotation:0, autoAlpha:1, duration:0.7, ease:'back.out(1.8)'}, at(0.04));
      tl.to(sStar, {rotation:12, duration:until(0.8), ease:'none'}, at(0.8));
      tl.fromTo(sRing, {scale:0.4, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.6, ease:'power3.out'}, at(0.1));
      tl.to(sRing, {rotation:60, duration:until(0.5), ease:'none'}, at(0.5));
      tl.fromTo(R + ' .stamp-kicker', {x:-150, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.4, ease:'power3.out'}, at(0.22));
      tl.fromTo(R + ' .stamp-title .tl', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'power3.out', stagger:0.11}, at(0.4));
      tl.fromTo(R + ' .stamp-rule', {scaleX:0, autoAlpha:0}, {scaleX:1, autoAlpha:1, duration:0.32, ease:'power3.out'}, at(0.78));
      var bases = [-2.2, 1.5, -1.1], dirs = [-1, 1, -1];
      bases.forEach(function(base, k){
        var sel = R + ' .stamp-strip-' + (k + 1);
        tl.fromTo(sel, {x:dirs[k] * 1100, rotation:base + dirs[k] * 7, autoAlpha:0}, {x:0, rotation:base, autoAlpha:1, duration:0.56, ease:'power4.out'}, at(0.88 + k * 0.14));
      });
      tl.fromTo(R + ' .stamp-tape', {scale:0.4, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.26, ease:'back.out(2)'}, at(1.1));
      tl.fromTo(R + ' .stamp-stamp', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.42, ease:'back.out(2.1)'}, at(1.62));
      tl.fromTo(R + ' .stamp-foot', {x:160, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.48, ease:'power3.out'}, at(1.78));
    } else if (L === 'quote') {
      var qCard = R + ' .quote-card', qDeco = R + ' .quote-deco';
      tl.fromTo(R + ' .quote-disc', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.62, ease:'power3.out'}, at(0.05));
      tl.fromTo(R + ' .quote-disc2', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.55, ease:'back.out(1.8)'}, at(0.25));
      tl.fromTo(R + ' .quote-kicker', {x:-150, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.42, ease:'power3.out'}, at(0.2));
      tl.fromTo(qCard, {y:120, rotation:7, autoAlpha:0}, {y:0, rotation:1.3, autoAlpha:1, duration:0.68, ease:'power4.out'}, at(0.2));
      tl.fromTo(R + ' .quote-mark', {scale:0.2, rotation:-18, autoAlpha:0}, {scale:1, rotation:0, autoAlpha:1, duration:0.46, ease:'back.out(2)'}, at(0.62));
      tl.fromTo(R + ' .quote-title .tl', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'power3.out', stagger:0.12}, at(0.85));
      tl.fromTo(R + ' .quote-line', {scaleX:0, autoAlpha:0}, {scaleX:1, autoAlpha:1, duration:0.36, ease:'power3.out', transformOrigin:'left center'}, at(1.42));
      tl.fromTo(R + ' .quote-foot', {autoAlpha:0}, {autoAlpha:1, duration:0.3, ease:'power2.out'}, at(1.35));
      tl.fromTo(R + ' .quote-badge', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.42, ease:'back.out(2.1)'}, at(1.18));
      tl.fromTo(R + ' .quote-tags .chip', {y:40, scale:0.7, autoAlpha:0}, {y:0, scale:1, autoAlpha:1, duration:0.34, ease:'back.out(1.8)', stagger:0.12}, at(1.55));
      tl.fromTo(qDeco, {x:-900, rotation:-8, autoAlpha:0}, {x:0, rotation:-2, autoAlpha:1, duration:0.52, ease:'power4.out'}, at(1.78));
      tl.fromTo(R + ' .quote-spark.s1', {scale:0, rotation:-60, autoAlpha:0}, {scale:1, rotation:12, autoAlpha:1, duration:0.42, ease:'back.out(2)'}, at(1.95));
      tl.fromTo(R + ' .quote-spark.s2', {scale:0, rotation:60, autoAlpha:0}, {scale:1, rotation:20, autoAlpha:1, duration:0.36, ease:'back.out(2)'}, at(2.08));
      tl.to(qCard, {y:-8, duration:until(2.25), ease:'sine.inOut'}, at(2.25));
    } else if (L === 'list') {
      var lDisc = R + ' .list-disc';
      tl.fromTo(lDisc, {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.62, ease:'power3.out'}, at(0.05));
      tl.fromTo(R + ' .list-ring', {scale:0.4, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.5, ease:'back.out(1.6)'}, at(0.25));
      tl.fromTo(R + ' .list-kicker', {x:-140, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.42, ease:'power3.out'}, at(0.22));
      tl.fromTo(R + ' .list-title .tl', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'power3.out', stagger:0.11}, at(0.36));
      var lDirs = [-1, 1, -1], lRots = [-1.5, 1.2, -1.0];
      lDirs.forEach(function(dir, k){
        var sel = R + ' #list-row-' + (k + 1);
        tl.fromTo(sel, {x:dir * 1100, rotation:lRots[k] + dir * 5, autoAlpha:0}, {x:0, rotation:lRots[k], autoAlpha:1, duration:0.52, ease:'power4.out'}, at(0.92 + k * 0.14));
      });
      tl.fromTo(R + ' .list-tape', {scale:0.4, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.26, ease:'back.out(2)'}, at(1.25));
      tl.fromTo(R + ' .list-note', {y:50, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'back.out(1.7)'}, at(1.72));
      tl.fromTo(R + ' .list-go', {scale:0, rotation:24, autoAlpha:0}, {scale:1, rotation:7, autoAlpha:1, duration:0.42, ease:'back.out(2.2)'}, at(1.86));
      tl.to(lDisc, {scale:1.06, duration:until(1.9), ease:'sine.inOut'}, at(1.9));
    } else if (L === 'outro') {
      var oStar = R + ' .outro-star', oQ = R + ' .outro-question';
      tl.fromTo(oStar, {scale:0.2, rotation:-60, autoAlpha:0}, {scale:1, rotation:0, autoAlpha:1, duration:0.68, ease:'back.out(1.8)'}, at(0.04));
      tl.to(oStar, {rotation:12, duration:until(0.8), ease:'none'}, at(0.8));
      tl.fromTo(R + ' .outro-kicker', {x:-150, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.42, ease:'power3.out'}, at(0.22));
      tl.fromTo(R + ' .outro-title .tl', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.42, ease:'power3.out', stagger:0.11}, at(0.36));
      tl.fromTo(oQ, {scale:0.3, rotation:40, autoAlpha:0}, {scale:1, rotation:0, autoAlpha:1, duration:0.72, ease:'back.out(1.7)'}, at(0.92));
      tl.to(oQ, {rotation:7, duration:until(1.75), ease:'sine.inOut'}, at(1.75));
      tl.fromTo(R + ' .outro-chips .chip', {y:40, scale:0.7, autoAlpha:0}, {y:0, scale:1, autoAlpha:1, duration:0.34, ease:'back.out(1.8)', stagger:0.12}, at(1.35));
      tl.fromTo(R + ' .outro-badge', {scale:0, autoAlpha:0}, {scale:1, autoAlpha:1, duration:0.5, ease:'back.out(2)'}, at(1.56));
      tl.fromTo(R + ' .outro-ribbon', {x:500, autoAlpha:0}, {x:0, autoAlpha:1, duration:0.5, ease:'power3.out'}, at(1.6));
      tl.fromTo(R + ' .outro-follow', {y:46, autoAlpha:0}, {y:0, autoAlpha:1, duration:0.4, ease:'back.out(1.7)'}, at(1.94));
      tl.fromTo(R + ' .outro-mini', {autoAlpha:0}, {autoAlpha:1, duration:0.3, ease:'power2.out'}, at(2.08));
    }

    if (idx < S.length - 1) tl.set(R, {autoAlpha:0}, s.end);
  });

  tl.to({pad:0}, {pad:1, duration:0.01, ease:'none'}, Math.max(0, DATA.total - 0.01));
  window.__timelines['main'] = tl;
  var mainEl = document.querySelector('#main');
  if (mainEl) mainEl.__timelines = window.__timelines;
})();
</script>`;

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1080, initial-scale=1">
<title>${escapeHtml(storyboard.title || "auto-video")}</title>
<style>
${css}
</style>
</head>
<body>
<div id="main" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${WIDTH}" data-height="${HEIGHT}" data-fps="${FPS}">
${sectionsHtml}
${audioHtml}
</div>
${script}
</body>
</html>
`;

  const project = {
    schemaVersion: 1,
    title: storyboard.title || "",
    style: "collage",
    width: WIDTH,
    height: HEIGHT,
    fps: FPS,
    totalDuration: total,
    generatedAt: new Date().toISOString(),
    audio: {
      provider: tts.provider || "kokoro",
      voice: tts.voice || "",
      leadSeconds: audioLead,
      tailSeconds: audioTail,
      segments: scenes.map((scene) => ({
        scene: scene.index,
        file: `assets/audio/${scene.audioFile}`,
        start: scene.audioStart,
        duration: scene.audioDuration,
        provider: scene.audioProvider,
        voice: scene.voice,
      })),
    },
    scenes: scenes.map((scene) => ({
      index: scene.index,
      id: scene.id,
      layout: scene.layout,
      theme: scene.theme,
      kicker: scene.kicker,
      title: scene.title,
      start: scene.start,
      duration: scene.duration,
      end: scene.end,
      audioStart: scene.audioStart,
      audioDuration: scene.audioDuration,
      audioFile: `assets/audio/${scene.audioFile}`,
      captions: scene.captions.map(({ index, text, start, end }) => ({ index, text, start, end })),
    })),
  };

  return { html, project };
}
