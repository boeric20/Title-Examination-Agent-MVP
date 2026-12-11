import type { CountyId } from "./types.js";

/**
 * Source registry. Each county lists its appraisal district (CAD), county
 * clerk official public records index, and court/probate access.
 *
 * `verified` notes what was checked against the live site on 2026-12-10.
 * Vendors change software (Midland CAD moved to True Prodigy in 2026), so
 * re-check a source when its adapter starts returning empty results.
 */

export type CadSource =
  | {
      kind: "pandai"; // Pritchard & Abbott "Home/Search" sites (GET, results rendered client-side)
      name: string;
      baseUrl: string;
      verified: string;
    }
  | {
      kind: "browser-agent"; // JavaScript apps with no stable URL search: driven by Firecrawl agent
      name: string;
      searchUrl: string;
      hint: string;
      verified: string;
      /**
       * Account detail pages with a stable URL. When set, accounts the agent
       * returned with blank fields are re-read from their detail page.
       * `{id}` and `{year}` are filled in.
       */
      detailPage?: { kind: "true-prodigy"; urlTemplate: string };
    };

export type ClerkSource =
  | {
      kind: "publicsearch"; // Kofile / GovOS PublicSearch (*.tx.publicsearch.us)
      name: string;
      baseUrl: string;
      verified: string;
    }
  | {
      kind: "browser-agent";
      name: string;
      searchUrl: string;
      hint: string;
      verified: string;
    };

export interface CourtSource {
  name: string;
  url: string;
  /** Court dockets need a login on every portal found, so they are listed for manual search. */
  access: "login-required" | "manual";
  note: string;
}

export interface CountyConfig {
  id: CountyId;
  displayName: string;
  cad: CadSource;
  clerk: ClerkSource;
  courts: CourtSource[];
}

const RE_SEARCH_TX: CourtSource = {
  name: "re:SearchTX (statewide court records)",
  url: "https://research.txcourts.gov/CourtRecordsSearch/Home#!/home",
  access: "login-required",
  note: "Free account required. Search the decedent's name for probate, heirship and guardianship cases.",
};

export const COUNTIES: Record<CountyId, CountyConfig> = {
  midland: {
    id: "midland",
    displayName: "Midland County, Texas",
    cad: {
      kind: "browser-agent",
      name: "Midland Central Appraisal District",
      searchUrl: "https://midlandcad.propertytaxpayments.net/search",
      hint:
        "Use the 'Search By' selector (Owner Name, Account Number, Appraisal District Number or Legal Description), " +
        "Account Type ALL, Include Inactive Accounts No. Owner names are entered LASTNAME FIRSTNAME.",
      verified: "Search page loads (True Prodigy tax portal); results require browser interaction.",
    },
    clerk: {
      kind: "publicsearch",
      name: "Midland County Clerk Official Public Records",
      baseUrl: "https://midland.tx.publicsearch.us",
      verified: "Quick search results and limit/offset paging confirmed.",
    },
    courts: [
      {
        name: "Midland County Clerk court records search",
        url: "https://www.co.midland.tx.us/175/County-Clerk",
        access: "manual",
        note: "County Clerk page links the court records search for county-court probate files.",
      },
      RE_SEARCH_TX,
    ],
  },
  reeves: {
    id: "reeves",
    displayName: "Reeves County, Texas",
    cad: {
      kind: "browser-agent",
      name: "Reeves County Appraisal District",
      searchUrl: "https://www.reeves-cad.org/property-search",
      hint:
        "Type the owner name, property ID or legal description into the 'Compound Text Search' box and run the search. " +
        "Results appear in a grid with PropID, GEO ID, Owner Name, Mailing Address and Legal Description.",
      verified: "Search grid loads (True Prodigy); results require browser interaction.",
      detailPage: { kind: "true-prodigy", urlTemplate: "https://www.reeves-cad.org/property-detail/{id}/{year}" },
    },
    clerk: {
      kind: "publicsearch",
      name: "Reeves County Clerk Official Public Records",
      baseUrl: "https://reeves.tx.publicsearch.us",
      verified: "Quick search results confirmed (201 rows for a test surname).",
    },
    courts: [
      {
        name: "Reeves County court records (LGS Online Records Search)",
        url: "https://public.lgsonlinesolutions.com/ors.html",
        access: "login-required",
        note: "Account login required. Covers civil and probate records.",
      },
      RE_SEARCH_TX,
    ],
  },
  loving: {
    id: "loving",
    displayName: "Loving County, Texas",
    cad: {
      kind: "pandai",
      name: "Loving County Appraisal District",
      baseUrl: "http://www.lovingcad.org",
      verified: "Keyword search results table confirmed (parcel, account, owner, legal, abstract, acres).",
    },
    clerk: {
      kind: "browser-agent",
      name: "Loving County & District Clerk (Tyler EagleWeb)",
      searchUrl: "https://lovingtx.countygovernmentrecords.com/LovingTXRecorder/web/",
      hint:
        "Accept the disclaimer, open the document search, and search grantor/grantee by name. " +
        "Collect every index row: grantor, grantee, document type, recording date, document number, book/volume/page, legal description.",
      verified: "Disclaimer page loads; index search sits behind the disclaimer and a cookie session.",
    },
    courts: [
      {
        name: "Loving County & District Clerk",
        url: "https://lovingcountyanddistrictclerk.com/",
        access: "manual",
        note: "Combined county and district clerk. Probate files are not online; request by phone (432) 309-9500 x6.",
      },
      RE_SEARCH_TX,
    ],
  },
};

/** Instrument types that bear on heirship and probate in Texas surface title. */
export const PROBATE_DOC_PATTERNS: RegExp[] = [
  /HEIR/i,
  /PROBATE/i,
  /\bWILL\b/i,
  /TESTAMENT/i,
  /MUNIMENT/i,
  /LETTERS/i,
  // "Estate of", "X Estate", but not "Real Estate" or a trust named "... Estate Trust".
  /(?<!REAL\s)\bESTATE\b(?!\s+(?:OF\s+THE\s+)?TRUST)/i,
  /EXECUT(OR|RIX)/i,
  /ADMINISTRAT/i,
  /DEATH/i,
  /DECEASED|DECEDENT/i,
  /SMALL EST/i,
  /\bAFF\b.*(HEIR|DEATH)/i,
  /GUARDIAN/i,
];

export function isProbateRelated(docType: string | null, parties: string[]): boolean {
  const haystack = [docType ?? "", ...parties].join(" | ");
  return PROBATE_DOC_PATTERNS.some((re) => re.test(haystack));
}

/**
 * Whether every word of the searched name appears among the parties. Quick
 * searches also match legal descriptions, so "BURCHARD" can hit an instrument
 * on the "A B Burchard Survey" that no Burchard signed.
 */
export function nameMatchesParties(searched: string, parties: string[]): "party" | "legal-only" {
  const text = ` ${expandNameAbbreviations(parties.join(" "))} `;
  const words = expandNameAbbreviations(searched).split(" ").filter(Boolean);
  return words.every((w) => text.includes(` ${w} `)) ? "party" : "legal-only";
}

/**
 * Abbreviations common in CAD owner names and clerk indexes. CAD rolls truncate
 * names ("BRACKENRIDGE GEO W FND") while the clerk often indexes them in full
 * ("BRACKENRIDGE GEORGE W FOUNDATION"), so a search on the CAD form finds nothing.
 * Only unambiguous expansions are listed: TR (trust or trustee) and CO (company
 * or county) are left alone.
 */
const NAME_ABBREVIATIONS: Record<string, string> = {
  GEO: "GEORGE",
  WM: "WILLIAM",
  CHAS: "CHARLES",
  JAS: "JAMES",
  JNO: "JOHN",
  THOS: "THOMAS",
  ROBT: "ROBERT",
  BENJ: "BENJAMIN",
  SAML: "SAMUEL",
  EDW: "EDWARD",
  FND: "FOUNDATION",
  FDN: "FOUNDATION",
  FDTN: "FOUNDATION",
  FOUND: "FOUNDATION",
  ASSN: "ASSOCIATION",
  CORP: "CORPORATION",
  MGMT: "MANAGEMENT",
  PTNRS: "PARTNERS",
  PRTNRS: "PARTNERS",
  PTNSHP: "PARTNERSHIP",
  DECD: "DECEASED",
};

/** Upper-case a name, strip punctuation and spell out known abbreviations. */
export function expandNameAbbreviations(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((w) => NAME_ABBREVIATIONS[w] ?? w)
    .join(" ");
}

/** The name as given plus its spelled-out form, when that differs. */
export function nameSearchVariants(name: string): string[] {
  const given = name.trim();
  const expanded = expandNameAbbreviations(given);
  const givenNorm = given.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  return expanded && expanded !== givenNorm ? [given, expanded] : [given];
}
