import { COUNTIES } from "./counties.js";
import type { CollectedRecords, DocumentReview, InstrumentRecord, OwnershipReport, ParcelRecord } from "./types.js";

const esc = (s: string | number | null | undefined): string =>
  s === null || s === undefined || s === "" ? "-" : String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

const refs = (r: string[]): string => (r.length ? r.join(", ") : "-");

export function renderMarkdown(args: {
  collected: CollectedRecords;
  report: OwnershipReport;
  model: string;
  unknownRefs: string[];
  completedAt: string;
}): string {
  const { collected: c, report: r } = args;
  const county = COUNTIES[c.request.county];
  const out: string[] = [];

  out.push(`# Surface Ownership Report: ${county.displayName}`);
  out.push("");
  out.push(
    `> **Reference only. Not a title opinion or title commitment.** Prepared from public appraisal district records and county clerk *index* entries scraped on ${c.collectedAt.slice(0, 10)}, plus machine-read abstracts of selected instruments from the clerk's watermarked preview images. Index entries summarize instruments and can be incomplete or mis-indexed; abstracts can misread poor scans; CAD records show tax ownership, not record title. Verify every vesting and curative item against the recorded instruments before relying on it.`,
  );
  out.push("");
  if (c.request.projectPurpose) out.push(`**Project:** ${c.request.projectPurpose}  `);
  out.push(`**Prepared:** ${args.completedAt.slice(0, 10)}  `);
  const read = c.documents.filter((d) => d.abstract).length;
  out.push(`**Records reviewed:** ${c.parcels.length} CAD accounts, ${c.instruments.length} clerk index entries, ${read} instruments read page by page  `);
  out.push(`**Analysis model:** ${args.model}`);
  out.push("");
  if (args.unknownRefs.length) {
    out.push(`> **Warning:** the analysis cited record IDs that do not exist (${args.unknownRefs.join(", ")}). Treat those statements as unsupported.`);
    out.push("");
  }

  out.push(`## Summary`, "", r.summary, "");

  const t = r.subjectTract;
  out.push(`## Subject Tract`, "");
  out.push(`| Field | Value |`, `| --- | --- |`);
  out.push(`| Legal description | ${esc(t.legalDescription)} |`);
  out.push(`| Abstract | ${esc(t.abstractNumber)} |`);
  out.push(`| Survey | ${esc(t.survey)} |`);
  out.push(`| Block | ${esc(t.block)} |`);
  out.push(`| Section | ${esc(t.section)} |`);
  out.push(`| Gross acres | ${esc(t.grossAcres)} |`);
  out.push(`| CAD property IDs | ${esc(t.cadPropertyIds.join(", "))} |`);
  out.push(`| Sources | ${refs(t.sourceRefs)} |`, "");

  out.push(`## Current Record Surface Owners`, "");
  out.push(`| Owner | Interest | Vesting instrument | Mailing address | Confidence | Basis | Sources |`, `| --- | --- | --- | --- | --- | --- | --- |`);
  for (const o of r.currentSurfaceOwners) {
    out.push(`| ${esc(o.name)} | ${esc(o.interest)} | ${esc(o.vestingInstrument)} | ${esc(o.mailingAddress)} | ${o.confidence} | ${esc(o.basis)} | ${refs(o.sourceRefs)} |`);
  }
  out.push("");

  out.push(`## Chain of Title (surface)`, "");
  out.push(`| Recorded | Instrument | Doc No. | Vol/Pg | Grantor(s) | Grantee(s) | Effect | Tract match | Sources |`, `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
  for (const e of r.chainOfTitle) {
    out.push(`| ${esc(e.recordedDate)} | ${esc(e.instrumentType)} | ${esc(e.docNumber)} | ${esc(e.bookVolumePage)} | ${esc(e.grantors.join("; "))} | ${esc(e.grantees.join("; "))} | ${esc(e.effect)} | ${e.tractMatch} | ${refs(e.sourceRefs)} |`);
  }
  out.push("");

  out.push(`## Probate and Heirship`, "");
  if (!r.probateAndHeirship.length) out.push("No probate or heirship records identified in the searched indexes.");
  for (const p of r.probateAndHeirship) {
    out.push(`- **${esc(p.decedent)}**: ${esc(p.recordType)} ${p.reference ? `(${p.reference})` : ""} ${p.date ?? ""}. ${p.finding} [${refs(p.sourceRefs)}]`);
  }
  out.push("");

  out.push(`## Encumbrances and Burdens`, "");
  out.push(`| Type | Reference | Date | Parties | Status | Note | Sources |`, `| --- | --- | --- | --- | --- | --- | --- |`);
  for (const e of r.encumbrancesAndBurdens) {
    out.push(`| ${esc(e.type)} | ${esc(e.reference)} | ${esc(e.date)} | ${esc(e.parties.join("; "))} | ${e.status} | ${esc(e.note)} | ${refs(e.sourceRefs)} |`);
  }
  out.push("");

  out.push(`## Easements and Rights-of-Way`, "");
  if (!r.easements.length) out.push("None identified.");
  else {
    out.push(`| Holder | Purpose | Location | Width | Term | Recording | Date | Affects tract | Status | Basis | Note | Sources |`, `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
    for (const e of r.easements) {
      out.push(`| ${esc(e.holder)} | ${esc(e.purpose)} | ${esc(e.location)} | ${esc(e.width)} | ${esc(e.term)} | ${esc(e.recording)} | ${esc(e.date)} | ${e.affectsSubjectTract} | ${e.status} | ${e.basis} | ${esc(e.note)} | ${refs(e.sourceRefs)} |`);
    }
  }
  out.push("");

  out.push(`## Mineral Reservations and Severances`, "");
  if (!r.reservationsAndSeverances.length) out.push("None identified.");
  for (const s of r.reservationsAndSeverances) out.push(`- ${s.description} ${s.reference ? `(${s.reference})` : ""} [${refs(s.sourceRefs)}]`);
  out.push("");

  out.push(`## CAD vs. Record Title Discrepancies`, "");
  if (!r.cadVsRecordDiscrepancies.length) out.push("None identified.");
  for (const d of r.cadVsRecordDiscrepancies) out.push(`- ${d.description} [${refs(d.sourceRefs)}]`);
  out.push("");

  out.push(`## Curative Requirements`, "");
  out.push(`| Severity | Issue | Recommended action | Sources |`, `| --- | --- | --- | --- |`);
  for (const q of r.curativeRequirements) out.push(`| ${q.severity} | ${esc(q.issue)} | ${esc(q.recommendedAction)} | ${refs(q.sourceRefs)} |`);
  out.push("");

  out.push(`## Gaps and Further Search`, "");
  for (const g of r.gapsAndFurtherSearch) out.push(`- ${g.description} **Search:** ${g.suggestedSearch}`);
  out.push("");

  out.push(`## Sources Searched`, "");
  out.push(`| Source | Type | Query | Result | Rows | Note |`, `| --- | --- | --- | --- | --- | --- |`);
  for (const a of c.attempts) {
    const src = a.url ? `[${esc(a.source)}](${a.url})` : esc(a.source);
    out.push(`| ${src} | ${a.kind} | ${esc(a.query)} | ${a.status} | ${a.rows} | ${esc(a.note)} |`);
  }
  out.push("");

  out.push(`## Appendix A: CAD Accounts`, "");
  out.push(renderParcels(c.parcels), "");
  out.push(`## Appendix B: Clerk Index Entries`, "");
  out.push(renderInstruments(c.instruments), "");
  out.push(`## Appendix C: Instruments Reviewed`, "");
  out.push(renderDocuments(c.documents), "");
  return out.join("\n");
}

function renderParcels(rows: ParcelRecord[]): string {
  if (!rows.length) return "None.";
  const lines = [
    `| Ref | Property ID | Owner | Owner ID | Type | Legal | Abstract | Acres | Tax yr | Source |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const p of rows) {
    lines.push(`| ${p.ref} | ${esc(p.cadPropertyId)} | ${esc(p.ownerName)} | ${esc(p.ownerId)} | ${esc(p.propertyType)} | ${esc(p.legalDescription)} | ${esc(p.abstractNumber)} | ${esc(p.acres)} | ${esc(p.taxYear)} | [link](${p.detailUrl ?? p.sourceUrl}) |`);
  }
  return lines.join("\n");
}

function renderInstruments(rows: InstrumentRecord[]): string {
  if (!rows.length) return "None.";
  const lines = [
    `| Ref | Recorded | Type | Doc No. | Vol/Pg | Grantor | Grantee | Legal | Flags |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const i of rows) {
    const flags = [i.partiesTruncated ? "more parties" : "", i.legalTruncated ? "more tracts" : "", i.isProbateRelated ? "probate" : ""].filter(Boolean).join(", ");
    lines.push(`| ${i.ref} | ${esc(i.recordedDate)} | ${esc(i.docType)} | ${esc(i.docNumber)} | ${esc(i.bookVolumePage)} | ${esc(i.grantors.join("; "))} | ${esc(i.grantees.join("; "))} | ${esc(i.legalDescription)} | ${esc(flags)} |`);
  }
  return lines.join("\n");
}

function renderDocuments(rows: DocumentReview[]): string {
  if (!rows.length) return "No instruments were opened.";
  const lines = [
    `| Ref | Doc No. | Pages read | Why selected | Interest conveyed | Reservations | Easements | Legibility | Status |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const d of rows) {
    const a = d.abstract;
    const status = d.error ? `error: ${d.error}` : a ? "read" : "summary only";
    lines.push(
      `| ${d.ref} | [${esc(d.docNumber)}](${d.documentUrl}) | ${d.pagesRead}/${d.pagesTotal ?? "?"} | ${esc(d.selectedBecause)} | ${esc(a?.interestConveyed)} | ${esc(a?.reservations.map((x) => x.text).join("; "))} | ${esc(a?.easements.map((e) => [e.holder, e.purpose].filter(Boolean).join(": ")).join("; "))} | ${esc(a?.legibility)} | ${esc(status)} |`,
    );
  }
  return lines.join("\n");
}
