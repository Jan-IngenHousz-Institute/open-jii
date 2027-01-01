# Library

The passages the assistant can search and cite: the Guide and Developers pages of the docs site, and
the papers JII has approved. `LibrarySearchService` is the only way in. There is no route.

An hourly job keeps the copy current. It reads `library.json` from the docs site
(`DOCS_LIBRARY_URL`) and the approved papers from Europe PMC, and embeds only what changed. Without
a Databricks workspace, as on most local machines, the job does nothing and the library stays empty.
A docs file with one broken page, or without more than half of the stored pages, changes nothing.
Two tasks that sync at the same moment may both embed a page, but only one result is stored.

Four pages are left out on purpose: the home page, the API overview, and the REST and MQTT
references, which are mostly generated from the API specs. The docs build checks that every other
page is in the file.

## Papers

`core/papers/paper-list.ts` names every paper JII has considered, and a decision for each one:

- `proposed`: never downloaded, stored or found by the assistant.
- `approved`: downloaded, checked against the approved digest, and searchable.
- `removed`: deleted, and kept out for good.

This repository is public. Never commit a paper's text, PDF or a quotation from it, including in
tests.

### Add a paper

Add an entry with the status `proposed` and `digest: null`. Take the licence from the article itself
and record where it is stated. A work that is not in Europe PMC gets `pmcid: null` and a reason in
`unavailable`. It cannot be approved, because the job has nowhere to read it from.

### Approve a paper

1. Whoever decides for JII reads the paper and its licence.
2. Run `pnpm --filter backend library:digest PMC1234567`. It downloads the article and prints its
   DOI, its length and its digest, never its text. Compare the DOI with the entry.
3. Set the digest, the status `approved`, the date and the role that decided. Name a role, not a
   person.
4. Open a pull request. The paper is searchable after the first sync that follows the release.

The digest covers the article's headings and text as the library reads them. If the download does
not match it, the sync logs an error and stores nothing until somebody approves the new digest.

Search returns only the approved version. A new digest or a change to what is cited, such as the
title or the licence, takes the stored copy out of the results at once. The next sync deletes it and
downloads the paper again.

An unchanged entry is not downloaded again, so a later edit at Europe PMC goes unnoticed. A change
to `core/papers/article.ts` can alter digests: check every approved paper with the command above.

Tables, figures and equations are left out. The text says where one was.

### Remove a paper

Set the status to `removed` with the date and the role, and add the DOI to `removed` at the top of
the list. Keep the entry: a test fails if a removed paper disappears from the list or returns to it.

The withdrawal is complete at the latest one hour after the deploy has finished:

- Tasks of the new release never return the paper. While the deploy runs, a task of the old release
  can still return it, and can store it once more. That ends when the old task stops.
- The first hourly sync after that deletes the record and passages, which are the only copy the
  platform keeps. If that sync fails, the next one tries again.

Passages already quoted in saved answers are not touched here. They follow the retention that
OJD-2690 sets.
