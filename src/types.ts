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
    /** Upper bound on clerk index rows pulled per searched name (default 300). */
    maxInstrumentsPerName: z.number().int().min(50).max(2000).default(300),
    /** Skip the Firecrawl agent runs (browser-driven sources). Cheaper, but less coverage. */
    skipBrowserSources: z.boolean().default(false),
  })
  .refine(
    (r) => r.ownerNames.length > 0 || r.cadPropertyIds.length > 0 || r.abstractNumber !== undefined,
    { message: "Provide at least one owner name, CAD property ID or abstract number." },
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
  extractionMethod: "table-parse" | "firecrawl-agent";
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
  attempts: SourceAttempt[];
  collectedAt: string;
}

/* ------------------------------------------------------------------ */
/* Analysis output (structured output schema sent to Claude)          */
/* ------------------------------------------------------------------ */

const Confidence = z.enum(["high", "medium", "low"]);

export const OwnershipReport = z.object({
  summary: z
    .string()
    .describe("3-6 sentence plain-English summary of record surface ownership and the main title concerns."),
  subjectTract: z.object({
    legalDescription: z.string().describe("Best legal description assembled from the records, citing which ones."),
    abstractNumber: z.string().nullable(),
    survey: z.string().nullable(),
    block: z.string().nullable(),
    section: z.string().nullable(),
    grossAcres: z.number().nullable(),
    cadPropertyIds: z.array(z.string()),
    sourceRefs: z.array(z.string()),
  }),
  currentSurfaceOwners: z.array(
    z.object({
      name: z.string(),
      interest: z.string().describe('e.g. "100% fee surface", "undivided 1/2", "life estate", "unknown"'),
      vestingInstrument: z.string().nullable().describe("Doc number and/or volume/page of the vesting deed, or null if not found."),
      mailingAddress: z.string().nullable(),
      basis: z.string().describe("Why this party is believed to own, in one or two sentences."),
      confidence: Confidence,
      sourceRefs: z.array(z.string()),
    }),
  ),
  chainOfTitle: z.array(
    z.object({
      recordedDate: z.string().nullable(),
      instrumentType: z.string(),
      docNumber: z.string().nullable(),
      bookVolumePage: z.string().nullable(),
      grantors: z.array(z.string()),
      grantees: z.array(z.string()),
      legalDescription: z.string().nullable(),
      effect: z.string().describe("What the instrument did to surface title (conveyed, reserved minerals, partitioned, etc.)."),
      tractMatch: z.enum(["subject_tract", "possible", "unrelated"]),
      sourceRefs: z.array(z.string()),
    }),
  ),
  probateAndHeirship: z.array(
    z.object({
      decedent: z.string(),
      recordType: z.string().describe("Affidavit of heirship, probated will, muniment of title, letters, etc."),
      reference: z.string().nullable(),
      date: z.string().nullable(),
      finding: z.string(),
      sourceRefs: z.array(z.string()),
    }),
  ),
  encumbrancesAndBurdens: z.array(
    z.object({
      type: z.string().describe("Deed of trust, lien, easement, ROW, surface use agreement, O&G lease, etc."),
      reference: z.string().nullable(),
      date: z.string().nullable(),
      parties: z.array(z.string()),
      status: z.enum(["open", "released", "unknown"]),
      note: z.string(),
      sourceRefs: z.array(z.string()),
    }),
  ),
  reservationsAndSeverances: z.array(
    z.object({
      description: z.string(),
      reference: z.string().nullable(),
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
