/** Reading an uploaded proposal/report: DOCX → text, and splitting text into the outline's sections. */
import { SECTIONS } from "./outline.js";

// ───────────── DOCX (a zip of XML) ─────────────
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(bytes) {
  const ds = new DecompressionStream("deflate-raw");
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** Returns the bytes of one file inside a zip, or null. */
export async function zipEntry(buf, wanted) {
  const b = new Uint8Array(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a valid .docx file");
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10), csize = u32(b, p + 20), nameLen = u16(b, p + 28), extraLen = u16(b, p + 30), commLen = u16(b, p + 32), lho = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      const dataStart = lho + 30 + u16(b, lho + 26) + u16(b, lho + 28);
      const raw = b.subarray(dataStart, dataStart + csize);
      return method === 0 ? raw : method === 8 ? inflateRaw(raw) : null;
    }
    p += 46 + nameLen + extraLen + commLen;
  }
  return null;
}

const decodeEntities = (s) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

export async function docxToText(buf) {
  const xml = await zipEntry(buf, "word/document.xml");
  if (!xml) throw new Error("This .docx has no readable text");
  const s = new TextDecoder().decode(xml)
    .replace(/<w:tab\s*\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n").replace(/<\/w:p>/g, "\n").replace(/<\/w:tc>/g, "\t")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(s).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ───────────── splitting into sections ─────────────
const H = {
  declaration: /^declaration/i, dedication: /^dedication/i, acknowledgement: /^acknowledge?ments?\b/i, abstract: /^abstract\b/i,
  toc: /^(table of )?contents$/i, list_tables: /^list of tables/i, list_figures: /^list of figures/i, abbreviations: /^(list of )?(abbreviations|acronyms)/i,
  ch1_intro: /^introduction/i, ch1_background: /^background/i, ch1_problem: /^(statement of the )?problem( statement)?/i, ch1_objectives: /^((research|study|specific|general|main|broad) )?(aims? and )?objectives/i,
  ch1_questions: /^(research )?(questions|hypothes)/i, ch1_significance: /^(significance|justification)/i, ch1_scope: /^(scope|delimitations?|limitations?)/i,
  ch2_intro: /^(introduction|overview)/i, ch2_theory: /^(theoretical|theory)/i, ch2_empirical: /^(empirical|review of (related|the) literature|literature review)/i, ch2_framework: /^(conceptual framework|research gap|gap in)/i,
  ch3_design: /^(research|study) design/i, ch3_area: /^(study (area|site|setting)|area of (the )?study|research setting)/i, ch3_population: /^(target|study) population/i,
  ch3_sampling: /^sampl/i, ch3_tools: /^(data collection|research instruments?|instruments?|data collection (tools|instruments|methods))/i, ch3_analysis: /^data (analysis|processing)/i, ch3_ethics: /^ethic/i,
  references: /^(references?|bibliography)\s*$/i,
};
const CH_WORDS = { one: 1, "1": 1, i: 1, two: 2, "2": 2, ii: 2, three: 3, "3": 3, iii: 3, four: 4, "4": 4, iv: 4, five: 5, "5": 5, v: 5 };
const PAGE_NO = /(\.{2,}|\s)\s*(\d+|[ivxlcdm]{1,6})\s*$/i;

function chapterOf(line) {
  const m = line.match(/^chapter\s+(one|two|three|four|five|1|2|3|4|5|i{1,3}|iv|v)\b/i);
  return m ? CH_WORDS[m[1].toLowerCase()] : 0;
}
const stripNumber = (l) => l.replace(/^\s*(\d+(\.\d+)*\.?\)?|[ivx]+\.)\s+/i, "").replace(/[:.]\s*$/, "").trim();

/** @returns {{ sections: Record<string,string>, detected: string[] }} */
export function splitIntoSections(text) {
  const lines = String(text || "").split(/\r?\n/);
  const sections = {};
  let chapter = 0, current = null, seenAny = false;
  const buf = {};
  const push = (id, line) => { (buf[id] ||= []).push(line); };
  const start = (id) => { current = id; seenAny = true; buf[id] ||= []; };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { if (current) push(current, ""); continue; }
    const ch = line.length < 70 ? chapterOf(line) : 0;
    if (ch) { chapter = ch; const id = ["ch1_intro", "ch2_intro"][ch - 1]; if (id) start(id); else current = null; continue; }
    if (line.length <= 90 && !/[.;,]$/.test(line.replace(/[:]$/, "")) ) {
      const title = stripNumber(line);
      if (title && !PAGE_NO.test(line)) {
        const candidates = SECTIONS.filter((s) => H[s.id] && (chapter === 0 ? s.stage === "Preliminary" || s.id === "references" : s.id === "references" || s.stage === ["", "Chapter One", "Chapter Two", "Chapter Three"][chapter]));
        const hit = candidates.find((s) => H[s.id].test(title));
        if (hit) { if (hit.id !== current) start(hit.id); continue; }
      }
    }
    if (!seenAny && chapter === 0) { start("title_page"); }
    if (current) push(current, line);
  }
  for (const [id, arr] of Object.entries(buf)) {
    const t = arr.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (t.length >= 15) sections[id] = t;
  }
  return { sections, detected: Object.keys(sections) };
}
