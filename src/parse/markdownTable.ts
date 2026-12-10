/**
 * Parsers for the markdown Firecrawl returns. Record sites render results as
 * HTML tables, which Firecrawl turns into GitHub-style pipe tables.
 */

export interface ParsedTable {
  headers: string[];
  rows: string[][];
  /** Raw cell text per row (before cleanup), used to pull links out of cells. */
  rawRows: string[][];
}

/** Split one markdown table line into cells, honoring escaped pipes (\|). */
export function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

/** Remove markdown decoration Firecrawl leaves in cells (headings, emphasis, images, links). */
export function cleanCell(cell: string): string {
  return cell
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links -> text
    .replace(/^\s*#{1,6}\s*/, "") // "###### 322" heading cells
    .replace(/(^|[\s,+])_([^_]+)_(?=$|[\s,+])/g, "$1$2") // _HIGHLIGHT_ search hits
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Find the first table whose header row contains every `requiredHeaders`
 * entry (case-insensitive) and return it with cleaned cells.
 */
export function findTable(markdown: string, requiredHeaders: string[]): ParsedTable | null {
  const lines = markdown.split(/\r?\n/);
  const want = requiredHeaders.map((h) => h.toLowerCase());
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i]!;
    const next = lines[i + 1]!;
    if (!line.trim().startsWith("|") || !/^\s*\|?\s*:?-{3,}/.test(next)) continue;
    const headers = splitRow(line).map(cleanCell);
    const lower = headers.map((h) => h.toLowerCase());
    if (!want.every((w) => lower.includes(w))) continue;

    const rows: string[][] = [];
    const rawRows: string[][] = [];
    for (let j = i + 2; j < lines.length; j++) {
      const rowLine = lines[j]!;
      if (!rowLine.trim().startsWith("|")) break;
      const raw = splitRow(rowLine);
      rawRows.push(raw);
      rows.push(raw.map(cleanCell));
    }
    return { headers, rows, rawRows };
  }
  return null;
}

/** Return a cell by header name (case-insensitive), or null when blank/missing. */
export function cell(table: ParsedTable, row: string[], header: string): string | null {
  const idx = table.headers.findIndex((h) => h.toLowerCase() === header.toLowerCase());
  if (idx < 0) return null;
  const value = row[idx]?.trim();
  return value ? value : null;
}

/** "1,234.50" -> 1234.5; returns null for blanks or non-numbers. */
export function toNumber(value: string | null): number | null {
  if (!value) return null;
  const n = Number(value.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "5/30/1990" -> "1990-05-30"; passes through other strings. */
export function toIsoDate(value: string | null): string | null {
  if (!value) return null;
  const m = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return value;
  return `${m[3]}-${m[1]!.padStart(2, "0")}-${m[2]!.padStart(2, "0")}`;
}

/**
 * PublicSearch shows multi-party names as "SMITH JOHN+3, and 3 more".
 * Returns the visible names and whether more parties exist on the instrument.
 */
export function splitParties(value: string | null): { names: string[]; truncated: boolean } {
  if (!value) return { names: [], truncated: false };
  const truncated = /\+\d+,\s*and \d+ more/i.test(value);
  const visible = value.replace(/\+\d+,\s*and \d+ more/i, "").trim();
  return { names: visible ? [visible] : [], truncated };
}

/** Pull the first link target out of a raw markdown cell. */
export function firstLink(rawCell: string | undefined, contains?: string): string | null {
  if (!rawCell) return null;
  for (const m of rawCell.matchAll(/\]\((https?:[^)\s]+)\)/g)) {
    if (!contains || m[1]!.includes(contains)) return m[1]!;
  }
  return null;
}

/** "1-50 of 201 results" -> 201 */
export function totalResults(markdown: string): number | null {
  const m = markdown.match(/\d[\d,]*\s*-\s*\d[\d,]*\s+of\s+([\d,]+)\s+results/i);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}
