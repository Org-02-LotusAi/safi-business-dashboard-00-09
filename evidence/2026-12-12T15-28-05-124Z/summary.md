# Test run 2026-12-12T15-28-05-124Z

Started 2026-12-12T15:28:05.126Z, took 10 min. Node v22.24.0.

| Test | Result | Proved by |
|---|---|---|
| A01 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (2/2 tests) |
| A02 | PASS | tests/acceptance/a02-a15-a16-ask.test.ts, tests/e2e/a02-ui.spec.ts (2/2 tests) |
| A03 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (5/5 tests) |
| A04 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (1/1 tests) |
| A05 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (2/2 tests) |
| A06 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (3/3 tests) |
| A07 | PASS | tests/acceptance/a07-break-rules.test.ts (4/4 tests) |
| A08 | n/a | the SOW has no A08 or A09 (A07 is three tests, A07 (a) to (c)) |
| A09 | n/a | the SOW has no A08 or A09 (A07 is three tests, A07 (a) to (c)) |
| A10 | PASS | tests/e2e/a10-a11.spec.ts (1/1 tests) |
| A11 | PASS | tests/acceptance/a11-a22-counting.test.ts, tests/e2e/a10-a11.spec.ts (6/6 tests) |
| A12 | PASS | tests/acceptance/a12-refresh-page.test.ts (1/1 tests) |
| A13 | PASS | tests/acceptance/a11-a22-counting.test.ts (2/2 tests) |
| A14 | PASS | tests/acceptance/a11-a22-counting.test.ts (3/3 tests) |
| A15 | PASS | tests/acceptance/a02-a15-a16-ask.test.ts, tests/e2e/a15-a16-ui.spec.ts (2/2 tests) |
| A16 | PASS | tests/acceptance/a02-a15-a16-ask.test.ts, tests/e2e/a15-a16-ui.spec.ts (2/2 tests) |
| A17 | PASS | tests/acceptance/a01-a06-a21-service.test.ts, tests/acceptance/a17-a18.test.ts (4/4 tests) |
| A18 | PASS | tests/acceptance/a17-a18.test.ts (10/10 tests) |
| A19 | PASS | tests/acceptance/a11-a22-counting.test.ts (1/1 tests) |
| A20 | PASS | tests/acceptance/a20-second-template.test.ts (3/3 tests) |
| A21 | PASS | tests/acceptance/a01-a06-a21-service.test.ts (4/4 tests) |
| A22 | PASS | tests/acceptance/a11-a22-counting.test.ts (1/1 tests) |
| A23 | PASS | tests/acceptance/a23-no-secrets.test.ts (8/8 tests) |

Tests run: 190 (190 passed, 0 failed, 0 skipped).

| Step | Exit code | Seconds | Output |
|---|---|---|---|
| validate spec files | 0 | 2 | 01-validate-spec.txt |
| build the web app | 0 | 10 | 02-web-build.txt |
| unit tests (packages) | 0 | 5 | 04-unit.txt |
| sample events | 0 | 1 | 05-sample-events.txt |
| live acceptance A01-A06, A17 (part 1), A21 | 0 | 6 | 10-a01-a06-a21-service.txt |
| live acceptance A11, A13, A14, A19, A22 | 0 | 4 | 11-a11-a22-counting.txt |
| live acceptance A17, A18 | 0 | 2 | 12-a17-a18.txt |
| live acceptance A02 (API), A15, A16 (model) | 0 | 16 | 13-a02-a15-a16-ask.txt |
| live acceptance A12 (page) | 0 | 208 | 14-a12-refresh-page.txt |
| sample events (reload) | 0 | 1 | 31-sample-events.txt |
| live acceptance A20 (second Template, built page) | 0 | 129 | 32-a20.txt |
| live acceptance A07 (three rule-breaking tests) | 0 | 9 | 33-a07.txt |
| browser tests (Playwright): A02, A10, A11, A15, A16, web | 0 | 195 | 34-e2e.txt |
| live acceptance A23 (no secrets) | 0 | 20 | 40-a23.txt |
