import { PNG } from "pngjs";
import type { ClerkSource } from "../counties.js";
import { firecrawl, scrapeMarkdown } from "../firecrawl.js";
import { toIsoDate } from "../parse/markdownTable.js";
import type { DocumentSummary } from "../types.js";

type PublicSearchSource = Extract<ClerkSource, { kind: "publicsearch" }>;

/* ------------------------------------------------------------------ */
/* Summary panel                                                       */
/* ------------------------------------------------------------------ */

/** Lines of a "## Heading" section, up to the next "## " heading. */
function section(lines: string[], heading: string): string[] {
  const start = lines.findIndex((l) => l.trim().toLowerCase() === `## ${heading.toLowerCase()}`);
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < lines.length && !lines[i]!.startsWith("## ") && !lines[i]!.startsWith("# "); i++) {
    if (lines[i]!.trim()) out.push(lines[i]!.trim());
  }
  return out;
}

/** Text of markdown links, preferring the full title text the site puts on truncated ones. */
function linkTexts(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/\[([^\]]*)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"([^"]*)")?\)/g)) {
    out.push((m[2] ?? m[1] ?? "").trim());
  }
  return out.filter(Boolean);
}

/**
 * Parse the PublicSearch document summary panel (doc type, page count,
 * dates, full party list with roles, every legal description line,
 * marginal references and remarks).
 */
export function parseDocumentSummary(markdown: string): DocumentSummary {
  const lines = markdown.split("\n");
  const field = (label: string): string | null => {
    const l = lines.find((x) => x.replace(/^[-*]\s*/, "").startsWith(`${label}:`));
    const v = l?.replace(/^[-*]\s*/, "").slice(label.length + 1).trim();
    return v && /[A-Z0-9]/i.test(v) ? v : null;
  };
  const docNoLine = lines.findIndex((l) => /Document Number:/.test(l));
  let docType: string | null = null;
  for (let i = docNoLine; i >= 0; i--) {
    if (lines[i]!.startsWith("# ")) {
      docType = lines[i]!.slice(2).trim();
      break;
    }
  }

  const parties: Array<{ name: string; role: string }> = [];
  for (const l of section(lines, "Parties")) {
    for (const m of l.matchAll(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*\)\s*([A-Z][A-Z /&-]*[A-Z])/g)) {
      parties.push({ name: m[1]!.trim(), role: m[2]!.trim() });
    }
  }

  const listOrEmpty = (heading: string): string[] =>
    section(lines, heading)
      .filter((l) => !/^No .* found\.?$/i.test(l))
      .flatMap((l) => {
        const links = linkTexts(l);
        return links.length ? links : [l];
      });

  const pages = field("Number of Pages");
  return {
    docType,
    pages: pages ? Number(pages) || null : null,
    recordedDate: toIsoDate(field("Recorded Date")?.split(" ")[0] ?? null),
    instrumentDate: toIsoDate(field("Instrument Date")),
    consideration: field("Consideration"),
    bookVolumePage: field("Book/Volume/Page")?.replace(/^-+\/-+\/-+$/, "") || null,
    parties,
    legalDescriptions: section(lines, "Legal Description").flatMap(linkTexts),
    marginalReferences: listOrEmpty("Marginal References"),
    remarks: listOrEmpty("Document Remarks"),
  };
}

export async function fetchDocumentSummary(documentUrl: string): Promise<DocumentSummary> {
  return parseDocumentSummary(await scrapeMarkdown(documentUrl, 7000));
}

/* ------------------------------------------------------------------ */
/* Page images                                                         */
/* ------------------------------------------------------------------ */

/**
 * Runs in the document page: pins the image viewer over the whole window so
 * "Fit Height" draws each page as large as the window allows. Only the
 * page's own layout changes; nothing is requested from the site.
 */
const EXPAND_VIEWER = `(() => {
  const btn = document.querySelector("button[aria-label='Fit Height']");
  if (!btn) return JSON.stringify({ error: 'viewer toolbar not found' });
  let el = btn;
  while (el.parentElement && el.parentElement !== document.body) { el = el.parentElement; if (el.clientHeight > 500) break; }
  el.style.cssText += ';position:fixed;inset:0;height:100vh;z-index:99999;background:#fff;margin:0;';
  window.dispatchEvent(new Event('resize'));
  return JSON.stringify({ ok: true });
})()`;

/** Reports where the viewer sits so the capture can be cropped to it. */
const VIEWER_RECT = `(() => {
  const btn = document.querySelector("button[aria-label='Fit Height']");
  let el = btn;
  while (el && el.parentElement && el.parentElement !== document.body) { el = el.parentElement; if (el.clientHeight > 500) break; }
  const r = el ? el.getBoundingClientRect() : null;
  return JSON.stringify({ rect: r && { x: r.x, y: r.y, width: r.width, height: r.height }, innerWidth: window.innerWidth });
})()`;

export interface PageImage {
  page: number;
  /** Base64 PNG, cropped to the document viewer. */
  data: string;
  mediaType: "image/png";
}

/** Crop a PNG to a rectangle given in CSS pixels; returns the original on any problem. */
export function cropPng(png: Buffer, rect: { x: number; y: number; width: number; height: number } | null, scale = 1): Buffer {
  if (!rect) return png;
  try {
    const src = PNG.sync.read(png);
    const x = Math.max(0, Math.floor(rect.x * scale));
    const y = Math.max(0, Math.floor(rect.y * scale));
    const w = Math.min(src.width - x, Math.ceil(rect.width * scale));
    const h = Math.min(src.height - y, Math.ceil(rect.height * scale));
    if (w < 200 || h < 200) return png;
    const dst = new PNG({ width: w, height: h });
    PNG.bitblt(src, dst, x, y, w, h, 0, 0);
    return PNG.sync.write(dst);
  } catch {
    return png;
  }
}

async function download(urlOrData: string): Promise<Buffer> {
  if (!urlOrData.startsWith("http")) return Buffer.from(urlOrData.split(",").pop()!, "base64");
  const res = await fetch(urlOrData);
  if (!res.ok) throw new Error(`screenshot download failed: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Capture pages 1..pages of an instrument as the site's free preview viewer
 * shows them (watermarked). One Firecrawl scrape per call.
 */
export async function captureDocumentPages(documentUrl: string, pages: number): Promise<PageImage[]> {
  type Action = { type: "wait"; milliseconds: number } | { type: "click"; selector: string } | { type: "screenshot" } | { type: "executeJavascript"; script: string };
  const actions: Action[] = [
    { type: "wait", milliseconds: 8000 },
    { type: "executeJavascript", script: EXPAND_VIEWER },
    { type: "wait", milliseconds: 1500 },
    { type: "click", selector: "button[aria-label='Fit Height']" },
    { type: "wait", milliseconds: 2500 },
    { type: "executeJavascript", script: VIEWER_RECT },
    { type: "screenshot" },
  ];
  for (let p = 2; p <= pages; p++) {
    actions.push(
      { type: "click", selector: "button[aria-label='Go To Next Page']" },
      { type: "wait", milliseconds: 3000 },
      { type: "screenshot" },
    );
  }
  const doc = await firecrawl().scrape(documentUrl, {
    formats: ["markdown"],
    onlyMainContent: false,
    maxAge: 0,
    timeout: 150_000,
    actions,
  });
  const result = doc.actions as { screenshots?: string[]; javascriptReturns?: Array<{ value?: unknown }> } | undefined;
  const expand = JSON.parse(String(result?.javascriptReturns?.[0]?.value ?? "{}")) as { error?: string };
  if (expand.error) throw new Error(expand.error);
  const layout = JSON.parse(String(result?.javascriptReturns?.[1]?.value ?? "{}")) as {
    rect?: { x: number; y: number; width: number; height: number } | null;
    innerWidth?: number;
  };

  const out: PageImage[] = [];
  const shots = result?.screenshots ?? [];
  for (const [i, shot] of shots.entries()) {
    const raw = await download(shot);
    const scale = layout.innerWidth ? PNG.sync.read(raw).width / layout.innerWidth : 1;
    out.push({ page: i + 1, data: cropPng(raw, layout.rect ?? null, scale).toString("base64"), mediaType: "image/png" });
  }
  return out;
}

export function isPublicSearchSource(source: ClerkSource): source is PublicSearchSource {
  return source.kind === "publicsearch";
}
