# Changelog

## Unreleased

### Added

- `'json'` output format (Maxun Cloud only) for scrape, crawl and search (scrape mode) robots, with `jsonOptions: { prompt?, schema? }` saying what to extract. Sent as `meta.jsonOptions`, `crawlConfig.jsonOptions` and `searchConfig.jsonOptions`. `schema` may be a JSON Schema object or a Zod schema (converted with Zod 4's `toJSONSchema` or `zod-to-json-schema` when installed). Checked before sending: `'json'` and `jsonOptions` must come together, a prompt or a schema is required, the prompt is at most 5,000 characters, the schema's top level is an object with properties and it is at most 32 KB; a discover search refuses `'json'`. Object entries such as `{ type: 'json' }` in `formats` are refused with a hint.
- `result.json` (scrape runs, from `robot.run()` and stored runs; `null` when extraction failed) and `json` / `warning` on crawl pages and search results (`PageResult`). `robot.run({ jsonOptions })` overrides the robot's options for one run; `robot.update({ jsonOptions })` changes a scrape robot's.
- PDF parsing page options (Maxun Cloud only): `pageOptions.parsePdf` (on by default for scrape and search, off for crawls) and `pageOptions.maxPdfPages` (1-500, default 50).
- `PageMetadata` gains `contentType`, `numPages`, `totalPages`, `pdfOcr` and `creditsUsed`; `PageErrorCode` lists the PDF error codes; `ExtractionStopReason` gains `json_extraction_failed` and `pdf_truncated`.
- On a self-hosted server the `'json'` format, `jsonOptions`, `parsePdf` and `maxPdfPages` throw `CloudOnlyError` without sending a request.
