# Title Examination Agent (MVP)

Builds a surface ownership report for a tract in **Midland, Reeves or Loving County, Texas**. It uses [Firecrawl](https://www.firecrawl.dev) to pull appraisal district (CAD) accounts and county clerk grantor/grantee index entries. Claude then assembles the subject tract, current record owners, surface chain of title, probate/heirship findings, encumbrances, severances, CAD-vs-record discrepancies and curative requirements.

The report is a **reference for ordering title insurance**. It is not a title opinion. It works from index entries, not the recorded instruments, and every vesting and curative item must be checked against the instruments themselves.

## How it works

```
request ──► 1. CAD search ──► 2. Clerk index search ──► 3. Probate sources ──► 4. Document review ──► 5. Claude analysis ──► report
            (owner, IDs,       (each owner name + CAD      ("NAME ESTATE" index      (open the most          (structured output,
             abstract)          owners found in step 1)     search; court portals     relevant instruments,   every finding cites
                                                            listed for manual work)   read their pages)       CAD-n / INST-n refs)
```

**Tract search (step 2, PublicSearch counties: Midland, Reeves).** When the request has `section` + `block` or `abstractNumber`, the clerk index is also searched by legal description, so easements, leases and conveyances filed under names nobody gave the agent still show up. The site matches whole words, so the agent runs one query per common spelling (`SEC 26 BLK 58`, `SECTION 26 BLOCK 58`, `SECTIONS 26 BLOCK 58`, `SECTION 26 BLK 58`, `26 58 PSL` when the survey is PSL, and the abstract number). Each hit is kept only if its legal names the subject tract; a legal naming a different survey (T&P Block 58 when the subject is PSL Block 58) is dropped. Set `survey` so that check can run. Kept entries carry `nameMatch: "tract-search"`. Turn it off with `"tractSearch": false` or `--no-tract-search`.

**Document review (step 4, PublicSearch counties: Midland, Reeves).** The index alone cannot show reservations, exceptions or easement terms, so the agent opens the most relevant instruments on the clerk site:

* **Selection** (`src/documents/select.ts`). Index entries are ranked by type (conveyances and easements/ROW first, then probate, liens, other, leases) and by whether the legal description names the subject tract (`section` + `block`, or `abstractNumber`). Entries whose legal names a different tract are skipped, as are entries where the searched name matched only a legal description (a survey name). The top `maxDocumentsToRead` are opened.
* **Summary panel.** Full party list with roles (the index truncates it), instrument date, page count, every legal description line and marginal references. One scrape per instrument.
* **Page images.** The free, watermarked preview pages, captured from the site's viewer (one scrape per instrument) and cropped to the page. Nothing is purchased.
* **Claude abstract** (`src/documents/read.ts`). Claude reads the pages and returns interest conveyed, full legal descriptions, reservations, exceptions, easements (holder, purpose, location, width, term), liens, probate facts and cited prior recordings, each with page numbers and a legibility rating.

The report then has an **Easements and Rights-of-Way** section (each marked `instrument-read` or `index-only`) and an appendix of the instruments reviewed.

* **Fixed workflow, not an open-ended agent.** The code decides what to search and in what order, so each run can be repeated and every row traces back to a source URL. Claude does the judgment work: tract matching, chain building, curative calls.
* **Two extraction methods**, chosen per source:
  * `table-parse`: Firecrawl renders the page and returns markdown, and the code parses the results table. Same input, same output, with no LLM involved.
  * `firecrawl-agent`: for JavaScript apps and disclaimer-gated sites with no URL-addressable search, the [Firecrawl agent](https://docs.firecrawl.dev) drives the search form. It is limited to that one site and returns schema-validated rows.
* **Citation check.** Each report statement cites record refs. After the analysis, the code lists any cited ref that does not exist (`unknownRefs`), and the report shows a warning when that list is not empty.

## Sources (checked against the live sites on 2026-12-10)

| County | Source | Site | Method | Status |
| --- | --- | --- | --- | --- |
| Midland | Midland Central Appraisal District | midlandcad.propertytaxpayments.net/search | firecrawl-agent | Page loads. Results need browser interaction (MCAD moved to True Prodigy in 2026) |
| Midland | County Clerk Official Public Records | midland.tx.publicsearch.us | table-parse | Search, parsing and limit/offset paging confirmed |
| Reeves | Reeves County Appraisal District | reeves-cad.org/property-search | firecrawl-agent | Search grid loads (True Prodigy) |
| Reeves | County Clerk Official Public Records | reeves.tx.publicsearch.us | table-parse | Search and parsing confirmed |
| Loving | Loving County Appraisal District | lovingcad.org | table-parse | Live-tested. All result pages pulled in one scrape (379 of 379 accounts) |
| Loving | County & District Clerk (Tyler EagleWeb) | lovingtx.countygovernmentrecords.com | firecrawl-agent | Disclaimer gate. Index is behind a cookie session |
| All | Court/probate dockets | re:SearchTX, Reeves LGS portal, Midland clerk court search | manual | Login required. Listed in the report for manual follow-up |

**Probate coverage.** In Texas, affidavits of heirship, probated wills and muniments of title are usually recorded in the Official Public Records. The agent finds them by flagging probate-type instruments in the clerk index and by running an extra `"<NAME> ESTATE"` search. Court probate dockets need a login on every portal found, so the agent does not scrape them. They are listed in each report as sources to search by hand.

**Partly tested.** Live scrape-only runs (`scripts/collect-only.ts`) passed for Loving CAD (full paging, 379 of 379 accounts) and the Reeves clerk index (results checked against the site). The Midland clerk uses the same PublicSearch adapter as Reeves. Not yet run: the `firecrawl-agent` sources (Midland CAD, Reeves CAD, Loving clerk) and the Claude analysis step.

## Setup

Requires Node 20 or later.

```bash
npm install
```

```bash
cp .env.example .env
```

Fill in `.env`:

| Variable | Purpose |
| --- | --- |
| `FIRECRAWL_API_KEY` | Firecrawl API key |
| `ANTHROPIC_API_KEY` | Claude API key (for local runs, `ant auth login` also works) |
| `TITLE_AGENT_TOKEN` | Shared secret your app sends as `Authorization: Bearer <token>` |
| `FIRECRAWL_AGENT_MAX_CREDITS` | Optional. Credit cap per browser-agent source (default 300) |

### Run locally

```bash
npx tsx --env-file=.env scripts/run-local.ts --county loving --owner "DOE JOHN" --abstract 1371
```

```bash
npx tsx --env-file=.env scripts/run-local.ts --county reeves --owner "DOE JOHN" --section 10 --block C18 --survey PSL --skip-browser
```

The report is written to `reports/<county>-<timestamp>.md` and `.json`. Use `--skip-browser` to run only the `table-parse` sources. That is faster and uses no Firecrawl agent credits.

### Tests

```bash
npm test
```

```bash
npm run typecheck
```

## Netlify API

Three functions in `netlify/functions/`. All three require `Authorization: Bearer $TITLE_AGENT_TOKEN`.

| Method & path | Function | Purpose |
| --- | --- | --- |
| `POST /api/title-exams` | `title-exam-start` | Validates the request, creates a job and returns `202 {id, statusUrl}` |
| `POST /api/title-exams/run` | `title-exam-run` | Background function (15 min limit) that runs the exam. Called by the start function only |
| `GET /api/title-exams/status?id=<id>` | `title-exam-status` | Job status, progress log and structured report. Add `&format=markdown` for the rendered report |

Job state is stored in Netlify Blobs (store `title-exams`).

Request body (`TitleExamRequest` in `src/types.ts`). You must give at least one owner name, CAD property ID, abstract number, or section and block:

```json
{
  "county": "reeves",
  "ownerNames": ["DOE JOHN"],
  "cadPropertyIds": [],
  "abstractNumber": "5817",
  "survey": "H&GN RR CO",
  "block": "5",
  "section": "44",
  "grossAcres": 640,
  "projectPurpose": "Pipeline ROW",
  "maxInstrumentsPerName": 1000,
  "skipBrowserSources": false,
  "readDocuments": true,
  "maxDocumentsToRead": 40,
  "maxPagesPerDocument": 12,
  "tractSearch": true
}
```

### Adding to your existing Netlify repo

1. Copy `src/` and `netlify/functions/title-exam-*.mts` into the repo. If your functions directory is not `netlify/functions`, put the three `.mts` files there and fix their `../../src/` import paths.
2. Add the dependencies from `package.json` (`@anthropic-ai/sdk`, `@mendable/firecrawl-js`, `@netlify/blobs`, `@netlify/functions`, `zod`).
3. Set the environment variables in the Netlify UI: Site configuration > Environment variables.
4. Call the endpoints from server-side code only. A browser should never hold `TITLE_AGENT_TOKEN`. If your app has user auth, put your own route in front of these endpoints.

## Cost and run time

* Firecrawl: about one scrape per CAD query and per 100 index rows (tract search adds up to six queries), one per CAD account re-read for blank fields (Reeves), and two per instrument reviewed. Each browser-agent source is capped at `FIRECRAWL_AGENT_MAX_CREDITS`.
* Claude: one `claude-opus-5-5` call per instrument read (page images, roughly 1,500 input tokens per page) plus one analysis call at `high` effort. A few hundred index rows is roughly 20–60K input tokens.
* Time: each instrument takes about a minute (two scrapes plus the Claude read), three at a time. Document review stops opening new instruments once the job has run `JOB_TIME_LIMIT_MS` (default 14 minutes) minus `ANALYSIS_RESERVE_MS` (default 5 minutes), so the whole job fits Netlify's 15-minute background limit; the rest are listed as not opened. A test run on a common surname spent about 13 minutes on collection and capture alone, so on Netlify expect fewer instruments read than `maxDocumentsToRead` for broad searches. Tune `DOC_REVIEW_CONCURRENCY` (default 3) to your Firecrawl plan's browser limit.
* Typical run: 2–8 minutes, mostly scraping and the agent sources. A very common surname can return thousands of index rows, so search with full names (`LASTNAME FIRSTNAME`) and keep `maxInstrumentsPerName` modest.

## Known limits

* **Document review is partial.** Only the top `maxDocumentsToRead` instruments are read, only in PublicSearch counties, and from watermarked previews; poor scans and old handwritten instruments read badly (see each abstract's legibility). Loving County instruments are index-only. Certified copies are still needed for the title company.
* **Clerk search coverage.** Name search covers the owners given plus up to 5 CAD owners. Tract search adds instruments whose index legal uses one of the spellings above; it misses instruments indexed with no legal, "SEE INSTRUMENT", metes and bounds only, or an unusual spelling. Loving County has no tract search.
* **Truncated index rows.** When the index shows "+N more" parties or tracts, the report says so. Read the instrument for the full list.
* **Site changes.** County vendors change software. If a source starts returning `empty`, check the site and update `src/counties.ts` or the adapter.
* **Terms of use.** These are public-record sites, but check each site's terms before running at volume. Searches run one at a time, with no parallel hammering.

## Layout

```
src/
  types.ts                  request, record and report schemas (zod)
  counties.ts               source registry per county + probate doc-type patterns
  firecrawl.ts              Firecrawl client: live scrape + site-confined agent runs
  parse/markdownTable.ts    markdown table parsing and field normalizers
  adapters/
    pandaiCad.ts            Pritchard & Abbott CAD sites (Loving)
    publicSearchClerk.ts    Kofile PublicSearch clerk indexes (Midland, Reeves)
    publicSearchDocument.ts PublicSearch document summary panel + page capture
    trueProdigyDetail.ts    True Prodigy CAD detail pages (fills blanks left by the agent)
    browserAgent.ts         Firecrawl agent for True Prodigy CADs and Tyler EagleWeb
  documents/
    select.ts               which instruments to open (type + tract match)
    read.ts                 Claude abstract of an instrument's page images
    review.ts               document review stage with time budget
  collect.ts                orchestration, dedupe, record refs
  analyze.ts                Claude structured-output analysis + citation check
  report.ts                 Markdown report rendering
  netlify/jobs.ts           Netlify Blobs job store + bearer auth
netlify/functions/          start / background run / status endpoints
scripts/run-local.ts        command-line runner
test/                       parser and pipeline tests with anonymized fixtures
```
