# Pine Strategy Audit Web App QA Report

Date: 2026-07-13

## Acceptance Summary

Final acceptance verdict: **CONDITIONAL PASS**

The current Pine Strategy Audit web app is acceptable for the local-first MVP acceptance pass, with non-blocking follow-up items. The designer follow-up materially improved the previous blockers: the default example no longer raises the misleading unguarded-alert high severity finding, empty source is now blocked in the frontend before submission, audit-core also returns a dedicated `empty-source` finding, Markdown copy/download controls are visible, mobile users get a sticky verdict/jump control after a run, and roadmap-only areas are labeled as disabled.

The remaining acceptance caveat is that full browser automation could not be completed in this environment. The bundled Node runtime tests passed, the HTTP server/API smoke pass succeeded, and `apps/web/public/index.html`, `styles.css`, `main.js`, plus current `audit-core` behavior were reviewed directly. The in-app browser could not reach `127.0.0.1:4177`, and `file://` inspection was blocked by browser policy. `npx` is also unavailable, so the Playwright CLI wrapper could not run.

Automated tests: **PASS**

Command run:

```powershell
& "C:\Users\cjyie\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" scripts\run-tests.mjs
```

Result:

```text
All tests passed.
```

Server/API smoke test: **PASS**

The app was served from `http://127.0.0.1:4177` using the README-documented Node runtime. Verified:

- `/` returned HTTP 200.
- `/styles.css` returned HTTP 200.
- `/main.js` returned HTTP 200.
- `/api/audit` returned structured JSON and Markdown for empty, default, safe, and unsafe sample inputs.

Observed API results:

```text
Empty source: FAIL score=55 findings=1 first=empty-source
Default example: WARNING score=76 findings=2
Safe confirmed sample: PASS score=100 findings=0
Unsafe lookahead sample: FAIL score=0 findings=6
```

## Workflow Tested

Tested entry point: `apps/web/public/index.html`, served through `apps/web/server.mjs`.

Reviewed workflow:

1. Open app from the local server.
2. Review default Pine strategy loaded into the editor.
3. Run audit through the API using the same source as the visible default editor content.
4. Verify default result no longer includes `unguarded-alerts`; remaining findings are:
   - `strategy-process-orders-on-close-implicit`
   - `strategy-order-missing-alert-message`
5. Verify a safe confirmed strategy with `process_orders_on_close=true` and structured order `alert_message` returns `PASS` with score `100`.
6. Verify unsafe lookahead/security sample returns `FAIL` with critical/high findings.
7. Verify empty source behavior:
   - Frontend blocks run and shows an input-required message.
   - Audit-core returns a dedicated `empty-source` critical finding if called directly.
8. Review upload path from HTML/JS:
   - `.pine,.txt` accepted.
   - Selected file text replaces editor content.
   - mode switches to upload.
   - file-read failure changes visible file status.
9. Review result rendering from `main.js`:
   - verdict, score, meter, KPI summary, severity summary, finding cards, Markdown report, timestamp, copy, and download controls are updated from report data.
10. Review responsive behavior from `styles.css`:
   - desktop two-pane workspace.
   - stacked layout below `1020px`.
   - single-column cards and sticky mobile verdict below `720px`.
   - compact textarea and spacing below `460px`.

## Issues Remaining

### Medium: Full rendered browser QA was blocked by environment

The app server works from shell HTTP requests, but the in-app browser could not reach `127.0.0.1:4177`. Opening the static HTML via `file://` was also blocked by browser policy, and `npx` is unavailable for the Playwright CLI wrapper.

Acceptance impact: no final screenshot-level proof of visual layout, scrolling, sticky mobile verdict behavior, clipboard behavior, or download behavior was captured in this pass. Static review supports the implementation, but a human/browser verification pass should still be done before release.

### Medium: Upload validation remains minimal

The upload path handles basic readable text files and shows "File could not be read" on read failure, but it does not validate file size, binary/non-text content, or unusually large scripts before replacing the editor content.

Acceptance impact: acceptable for MVP, but this is still a reliability and UX gap for a local audit tool.

### Low: Copy action depends on browser clipboard availability

The copy button handles clipboard failure with a visible "Copy unavailable in this browser" status. That is functional, but no fallback select/manual copy flow exists.

Acceptance impact: non-blocking because Markdown remains visible and download is available.

### Low: Default example still starts at WARNING

The previous misleading high-severity default finding is fixed. The default example still returns `WARNING` because it omits explicit `process_orders_on_close` and order-level `alert_message`.

Acceptance impact: acceptable because these are legitimate audit findings, but a first-run "known good" sample would better demonstrate a clean PASS state.

## Beauty / Design Verdict

Beauty/design verdict: **PASS**

The current UI now meets the visual bar for an MVP trading/audit workstation. It keeps the primary working interface in the first viewport, uses a restrained operational layout, improves result hierarchy through verdict, score, KPIs, and meter, exposes report actions clearly, labels roadmap items as disabled, and adds mobile result access through the sticky verdict bar.

The design is still lightweight compared with a mature professional audit platform, but it no longer feels like a decorative prototype. The palette is restrained without becoming one-note, the radius/shadow treatment is modest, and the responsive rules are intentionally scoped to the audit workflow.

## Final Recommendations

1. Do one manual browser pass on a machine where localhost and/or Playwright can access the app. Capture desktop and mobile screenshots after running a PASS, WARNING, and FAIL audit.
2. Add upload guardrails for file size and non-text content before replacing the editor source.
3. Consider making the default sample a true PASS case, then provide a separate "risky example" path for demonstrating findings.
4. Add a clipboard fallback path if `navigator.clipboard.writeText` is unavailable.
5. Keep future market-data/export features out of the primary flow until they are functional; the current disabled roadmap labeling is acceptable for MVP.
