import { z } from "zod";

/** Counties the MVP supports. Add a county by adding an entry in counties.ts. */
export const CountyId = z.enum(["midland", "reeves", "loving"]);
export type CountyId = z.infer<typeof CountyId>;

/**
 * What the landman asks for. At least one of ownerNames, cadPropertyIds or
 * abstractNumber must be given so the agent has something to search on.
 */
export const TitleExamRequest = z
  .object({
    county: CountyId,
    /** Owner or grantor/grantee names, "LASTNAME FIRSTNAME" works best on Texas indexes. */
    ownerNames: z.array(z.string().min(2)).max(10).default([]),
    /** Appraisal district property / account IDs (e.g. Loving parcel 322, Reeves PropID). */
    cadPropertyIds: z.array(z.string().min(1)).max(10).default([]),
    /** Texas GLO abstract number, digits only (e.g. "1371"). */
    abstractNumber: z.string().regex(/^\d+$/).optional(),
    /** Free-text legal description of the subject tract, as the landman knows it. */
    legalDescription: z.string().max(2000).optional(),
    survey: z.string().max(200).optional(),
    block: z.string().max(50).optional(),
    section: z.string().max(50).optional(),
    grossAcres: z.number().positive().optional(),
    /** Purpose shown in the report header, e.g. "pipeline ROW", "pad site", "SWD facility". */
    projectPurpose: z.string().max(200).optional(),
    /** Upper bound on clerk index rows pulled per searched name (default 1000). */
    maxInstrumentsPerName: z.number().int().min(50).max(3000).default(1000),
    /** Also search the clerk index by the subject tract's legal description (section/block, abstract). */
    tractSearch: z.boolean().default(true),
    /** Skip the Firecrawl agent runs (browser-driven sources). Cheaper, but less coverage. */
    skipBrowserSources: z.boolean().default(false),
    /** Open and read recorded instruments (summary panel + page images). PublicSearch counties only. */
    readDocuments: z.boolean().default(true),
    /** Most instruments to read page by page; the rest are reviewed from the index only. */
    maxDocumentsToRead: z.number().int().min(0).max(200).default(40),
    /** Pages read per instrument; longer instruments are flagged as partly read. */
    maxPagesPerDocument: z.number().int().min(1).max(15).default(12),
  })
  .refine(
    (r) =>
      r.ownerNames.length > 0 || r.cadPropertyIds.length > 0 || r.abstractNumber !== undefined || Boolean(r.section && r.block),
    { message: "Provide at least one owner name, CAD property ID, abstract number, or section and block." },
  );
export type TitleExamRequest = z.infer<typeof TitleExamRequest>;
export type TitleExamRequestInput = z.input<typeof TitleExamRequest>;

/** One appraisal district account (the CAD's view of ownership). */
export interface ParcelRecord {
  ref: string; // stable id cited by the analysis, e.g. "CAD-3"
  county: CountyId;
  source: string; // human-readable source name
  sourceUrl: string;
  cadPropertyId: string | null;
  geoId: string | null;
  ownerId: string | null;
  ownerName: string | null;
  mailingAddress: string | null;
  propertyType: string | null;
  legalDescription: string | null;
  abstractNumber: string | null;
  survey: string | null;
  acres: number | null;
  marketValue: number | null;
  taxYear: number | null;
  detailUrl: string | null;
  extractionMethod: "table-parse" | "firecrawl-agent";
}

/** One row from a county clerk grantor/grantee index. */
export interface InstrumentRecord {
  ref: string; // e.g. "INST-17"
  county: CountyId;
  source: string;
  sourceUrl: string;
  searchedName: string;
  grantors: string[];
  grantees: string[];
  /** True when the index shows "+N more" parties: the full list is only on the instrument. */
  partiesTruncated: boolean;
  docType: string | null;
  recordedDate: string | null; // ISO yyyy-mm-dd when parseable
  docNumber: string | null;
  bookVolumePage: string | null;
  legalDescription: string | null;
  /** True when the index lists more tracts than it shows ("+N, and N more"). */
  legalTruncated: boolean;
  isProbateRelated: boolean;
  /**
   * "party": the searched name is a grantor or grantee. "legal-only": it matched only the legal
   * description (e.g. a survey name). "tract-search": found by searching the subject tract's legal description.
   */
  nameMatch: "party" | "legal-only" | "unknown" | "tract-search";
  /** Clerk site's internal document ID, when the index exposes one. */
  documentId: string | null;
  documentUrl: string | null;
  extractionMethod: "table-parse" | "firecrawl-agent";
}

/** Facts read from a recorded instrument's page images. Schema sent to Claude. */
const PageCite = z.array(z.number().int()).describe("Page numbers (1-based) where this appears.");
export const DocumentAbstract = z.object({
  instrumentType: z.string().describe("As titled on the instrument, e.g. 'Special Warranty Deed', 'Pipeline Right-of-Way Agreement'."),
  instrumentDate: z.string().nullable(),
  grantors: z.array(z.string()),
  grantees: z.array(z.string()),
  consideration: z.string().nullable(),
  interestConveyed: z.string().describe("What passed: fee surface, undivided 1/3, minerals only, easement, lease, lien, etc."),
  legalDescriptions: z.array(
    z.object({ text: z.string().describe("Legal description as written, abbreviations kept."), acres: z.number().nullable(), pages: PageCite }),
  ),
  reservations: z.array(z.object({ text: z.string(), pages: PageCite })).describe("Interests the grantor kept: minerals, royalty, NPRI, easements, life estate."),
  exceptions: z.array(z.object({ text: z.string(), pages: PageCite })).describe("Exceptions to conveyance or warranty, including references to prior instruments."),
  easements: z.array(
    z.object({
      holder: z.string().nullable(),
      purpose: z.string().describe("Pipeline, road, power line, water line, etc."),
      location: z.string().nullable().describe("Where on the tract, as described (centerline, strip, section reference)."),
      width: z.string().nullable(),
      term: z.string().nullable().describe("Perpetual, term of years, while in use, etc."),
      createdByThisInstrument: z.boolean().describe("True if this instrument grants the easement; false if it only mentions an existing one."),
      pages: PageCite,
    }),
  ),
  referencedInstruments: z.array(z.string()).describe("Prior recordings cited (volume/page or document number), as written."),
  liens: z.array(z.object({ text: z.string(), pages: PageCite })).describe("Debts, vendor's liens, deeds of trust, and releases."),
  probateFacts: z.array(z.object({ text: z.string(), pages: PageCite })).describe("Decedents, heirs, executors, probate cause numbers, recitals of death."),
  legibility: z.enum(["good", "partial", "poor"]),
  notes: z.string().describe("Anything a title examiner should know that does not fit above. Say which pages were hard to read."),
});
export type DocumentAbstract = z.infer<typeof DocumentAbstract>;

/** The clerk site's summary panel for one instrument (text, no images). */
export interface DocumentSummary {
  docType: string | null;
  pages: number | null;
  recordedDate: string | null;
  instrumentDate: string | null;
  consideration: string | null;
  bookVolumePage: string | null;
  parties: Array<{ name: string; role: string }>;
  legalDescriptions: string[];
  marginalReferences: string[];
  remarks: string[];
}

/** One instrument opened and (optionally) read page by page. */
export interface DocumentReview {
  /** INST-n ref of the index entry this review belongs to. */
  ref: string;
  docNumber: string | null;
  documentUrl: string;
  selectedBecause: string;
  summary: DocumentSummary | null;
  pagesRead: number;
  pagesTotal: number | null;
  abstract: DocumentAbstract | null;
  error?: string;
}

export interface SourceAttempt {
  source: string;
  url: string;
  kind: "cad" | "clerk" | "probate";
  query: string;
  status: "ok" | "empty" | "error" | "skipped" | "manual";
  rows: number;
  note?: string;
}

export interface CollectedRecords {
  request: TitleExamRequest;
  parcels: ParcelRecord[];
  instruments: InstrumentRecord[];
  /** Instruments opened on the clerk site (filled by the document review stage). */
  documents: DocumentReview[];
  attempts: SourceAttempt[];
  collectedAt: string;
}

/* ------------------------------------------------------------------ */
/* Analysis output (structured output schema sent to Claude)          */
/* ------------------------------------------------------------------ */

const Confidence = z.enum(["high", "medium", "low"]);

// Structured outputs allow at most 16 fields that can be null across a schema. Fields that may be
// unknown are plain strings, with an empty string meaning "not found".
export const OwnershipReport = z.object({
  summary: z
    .string()
    .describe("3-6 sentence plain-English summary of record surface ownership and the main title concerns."),
  subjectTract: z.object({
    legalDescription: z.string().describe("Best legal description assembled from the records, citing which ones."),
    abstractNumber: z.string().describe("Empty string if not found."),
    survey: z.string().describe("Empty string if not found."),
    block: z.string().describe("Empty string if not found."),
    section: z.string().describe("Empty string if not found."),
    grossAcres: z.string().describe("Gross acres as a number in text, e.g. \"640\". Empty string if not found."),
    cadPropertyIds: z.array(z.string()),
    sourceRefs: z.array(z.string()),
  }),
  currentSurfaceOwners: z.array(
    z.object({
      name: z.string(),
      interest: z.string().describe('e.g. "100% fee surface", "undivided 1/2", "life estate", "unknown"'),
      vestingInstrument: z.string().describe("Doc number and/or volume/page of the vesting deed, or null if not found. Empty string if not found."),
      mailingAddress: z.string().describe("Empty string if not found."),
      basis: z.string().describe("Why this party is believed to own, in one or two sentences."),
      confidence: Confidence,
      sourceRefs: z.array(z.string()),
    }),
  ),
  chainOfTitle: z.array(
    z.object({
      recordedDate: z.string().describe("Empty string if not found."),
      instrumentType: z.string(),
      docNumber: z.string().describe("Empty string if not found."),
      bookVolumePage: z.string().describe("Empty string if not found."),
      grantors: z.array(z.string()),
      grantees: z.array(z.string()),
      legalDescription: z.string().describe("Empty string if not found."),
      effect: z.string().describe("What the instrument did to surface title (conveyed, reserved minerals, partitioned, etc.)."),
      tractMatch: z.enum(["subject_tract", "possible", "unrelated"]),
      sourceRefs: z.array(z.string()),
    }),
  ),
  probateAndHeirship: z.array(
    z.object({
      decedent: z.string(),
      recordType: z.string().describe("Affidavit of heirship, probated will, muniment of title, letters, etc."),
      reference: z.string().describe("Empty string if not found."),
      date: z.string().describe("Empty string if not found."),
      finding: z.string(),
      sourceRefs: z.array(z.string()),
    }),
  ),
  encumbrancesAndBurdens: z.array(
    z.object({
      type: z.string().describe("Deed of trust, lien, easement, ROW, surface use agreement, O&G lease, etc."),
      reference: z.string().describe("Empty string if not found."),
      date: z.string().describe("Empty string if not found."),
      parties: z.array(z.string()),
      status: z.enum(["open", "released", "unknown"]),
      note: z.string(),
      sourceRefs: z.array(z.string()),
    }),
  ),
  easements: z
    .array(
      z.object({
        holder: z.string().describe("Empty string if not found."),
        purpose: z.string(),
        location: z.string().describe("Empty string if not found."),
        width: z.string().describe("Empty string if not found."),
        term: z.string().describe("Empty string if not found."),
        recording: z.string().describe("Doc number and/or volume/page. Empty string if not found."),
        date: z.string().describe("Empty string if not found."),
        affectsSubjectTract: z.enum(["yes", "possible", "unknown"]),
        status: z.enum(["active", "released", "unknown"]),
        basis: z.enum(["instrument-read", "index-only"]).describe("instrument-read if the facts come from a document abstract."),
        note: z.string(),
        sourceRefs: z.array(z.string()),
      }),
    )
    .describe("Every easement, right-of-way and surface use agreement found, recorded or referenced. Also list them in encumbrancesAndBurdens only if they carry a lien."),
  reservationsAndSeverances: z.array(
    z.object({
      description: z.string(),
      reference: z.string().describe("Empty string if not found."),
      sourceRefs: z.array(z.string()),
    }),
  ),
  cadVsRecordDiscrepancies: z.array(
    z.object({ description: z.string(), sourceRefs: z.array(z.string()) }),
  ),
  curativeRequirements: z.array(
    z.object({
      issue: z.string(),
      severity: z.enum(["critical", "major", "minor"]),
      recommendedAction: z.string(),
      sourceRefs: z.array(z.string()),
    }),
  ),
  gapsAndFurtherSearch: z.array(
    z.object({ description: z.string(), suggestedSearch: z.string() }),
  ),
});
export type OwnershipReport = z.infer<typeof OwnershipReport>;

export interface TitleExamResult {
  request: TitleExamRequest;
  collected: CollectedRecords;
  report: OwnershipReport;
  /** Citations in the report that point at no collected record (should be empty). */
  unknownRefs: string[];
  model: string;
  markdown: string;
  completedAt: string;
}
