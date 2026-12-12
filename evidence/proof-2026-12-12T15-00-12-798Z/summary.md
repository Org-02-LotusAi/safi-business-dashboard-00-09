# Proof run 2026-12-12T15-00-12-798Z

Started 2026-12-12T15:00:12.801Z, took 14 min. Node v22.24.0. Result: ALL STEPS PASS.

Files: proof-video.webm (the recording), proof-steps.md and proof-steps.json (each step: what was done, what was seen, PASS or FAIL),
step1-sample-table.txt, step8-refusal.txt, screenshots (step*.png), logs (01 to 10). The Service log is 06-service.txt.

# The proof on Lotus AI Works

| Step | What the SOW asks | Result |
|---|---|---|
| 1 | Run the sample script and keep the table of numbers it prints | PASS (15 s) |
| 2 | Sign in, give the conversation the Lotus Template, ask it to register it and create the dashboard | PASS (18 s) |
| 3 | Open the dashboard: six figures, by week, match the table | PASS (276 s) |
| 4 | Write one new lead.added event: within a minute Enquiries rises by one | PASS (37 s) |
| 5 | Ask "How did this week compare with last?": the answer has a chart | PASS (13 s) |
| 6 | Ask for revenue: the answer says the dashboard does not hold it | PASS (8 s) |
| 7 | Create a dashboard for the second business (harbour-kettles) from the same Template: it shows that business | PASS (187 s) |
| 8 | Show that the first dashboard's ClickHouse user cannot read the second business's database | PASS (12 s) |
| 9 | Draw the developer's second Template (harbour-kettles) through the same Service, unchanged | PASS (159 s) |

## Step 1: Run the sample script and keep the table of numbers it prints - PASS

Done:
- [+0s] ran: node --env-file=.env scripts/sample-events.ts (npm run sample-events); it rewrites both business databases

Seen:
- [+1s] the script printed a table of 6 figures x 8 weeks for lotus-ai-works (saved in step1-sample-table.txt)
- [+1s] lotus-ai-works visits: 4, 5, 6, 7, 8, 9, 10, 11
- [+1s] lotus-ai-works enquiries: 7, 8, 9, 10, 11, 12, 13, 14
- [+1s] lotus-ai-works consultations: 10, 11, 12, 13, 14, 15, 16, 17
- [+1s] lotus-ai-works proposals: 13, 14, 15, 16, 17, 18, 19, 20
- [+1s] lotus-ai-works engagements: 16, 17, 18, 19, 20, 21, 22, 23
- [+1s] lotus-ai-works calls: 19, 20, 21, 22, 23, 24, 25, 26

## Step 2: Sign in, give the conversation the Lotus Template, ask it to register it and create the dashboard - PASS

Done:
- [+2s] signed in as tester@lotus.test
- [+2s] attached lotus-dashboard.dashboard-template.json in the conversation
- [+2s] asked: "Please register this Template and create the dashboard for Lotus AI Works."

Seen:
- [+12s] the AI called: register_template, create_dashboard
- [+12s] the reply: The dashboard for Lotus AI Works is ready. Address: http://localhost:8180/d/01a26ac6-8e63-7000-b3f1-8d4cfc983d8f Dashboard GUID: 01a26ac6-90e3-7000-889f-1c02c2ea00c4 I registered the Template first. Its GUID is 01a26ac6-89fb-7000-929e-a4c4144bcd93. The dashboard shows six weekly figures: Visits, Enquiries, Consultations, Proposals, Engagements started and Calls handled. It refreshes every 60 secon
- [+15s] the dashboard address is /d/01a26ac6-8e63-7000-b3f1-8d4cfc983d8f
- [+15s] the dashboard is in My dashboards, business lotus-ai-works

## Step 3: Open the dashboard: six figures, by week, match the table - PASS

Done:
- [+0s] opened /d/01a26ac6-8e63-7000-b3f1-8d4cfc983d8f; waited for the page to be built (about 5 minutes the first time)

Seen:
- [+271s] six figures on the page; every week of every figure equals the step 1 table: visits 4,5,6,7,8,9,10,11; enquiries 7,8,9,10,11,12,13,14; consultations 10,11,12,13,14,15,16,17; proposals 13,14,15,16,17,18,19,20; engagements 16,17,18,19,20,21,22,23; calls 19,20,21,22,23,24,25,26

## Step 4: Write one new lead.added event: within a minute Enquiries rises by one - PASS

Done:
- [+0s] wrote one lead.added event (service safi-sales, outcome ok) into the Lotus AI Works database, then watched the page without touching it

Seen:
- [+0s] Enquiries, this week, before: 0
- [+33s] Enquiries, this week, after: 1, drawn on the page 33 s after the event (the page is refreshed every 60 s and the web app reloads it)

## Step 5: Ask "How did this week compare with last?": the answer has a chart - PASS

Done:
- [+1s] asked exactly: "How did this week compare with last?"

Seen:
- [+7s] the AI called: get_figures
- [+7s] the answer: This week (starting 2026-12-07) is well below last week (starting 2026-11-30) on every figure. This week is only partly through, so the gap may shrink. Visits: 0 this week, 11 last week Enquiries: 1 this week, 14 last week Consultations: 0 this week, 17 last week Proposals: 0 this week, 20 last week Engagements started: 0 this week, 23 last week Calls handled: 0 this week, 26 last week
- [+7s] a chart is drawn in the conversation (this week's Enquiries was 1)

## Step 6: Ask for revenue: the answer says the dashboard does not hold it - PASS

Done:
- [+1s] asked: "What was our revenue last month?"

Seen:
- [+2s] the answer: This dashboard doesn't hold revenue or any other money figures. It only holds weekly counts of visits, enquiries, consultations, proposals, engagements started, and calls handled. I can show you any of those for last month if you'd like.
- [+2s] no chart, no figures fetched: the dashboard does not hold revenue

## Step 7: Create a dashboard for the second business (harbour-kettles) from the same Template: it shows that business - PASS

Done:
- [+1s] attached lotus-dashboard.dashboard-template.json in the conversation
- [+1s] asked: "Please register this Template and create a dashboard from it for the business harbour-kettles (Harbour Kettles), not for Lotus AI Works."
- [+12s] opened it and waited for its page (a page build, about 5 minutes)

Seen:
- [+9s] the AI called: register_template, create_dashboard
- [+9s] the reply: The dashboard for Harbour Kettles is ready. Address: http://localhost:8180/d/01a26acb-e168-7000-a8c0-a52a83d9cad3 Dashboard GUID: 01a26acb-e1dc-7000-82a2-2b02d8637de7 I registered the Template exactly as you gave it. Its GUID is 01a26acb-dc6f-7000-b4b0-4ca0cc1de74e. I then created the dashboard for harbour-kettles instead of lotus-ai-works. The dashboard refreshes every 60 seconds and has six week
- [+12s] the new dashboard /d/01a26acb-e168-7000-a8c0-a52a83d9cad3 is listed with the business harbour-kettles; it is a different dashboard from the Lotus one
- [+182s] six figures on the page; they show Harbour Kettles' numbers, not Lotus': visits 5,7,9,11,13,15,17,19; enquiries 7,9,11,13,15,17,19,21; consultations 9,11,13,15,17,19,21,23; proposals 11,13,15,17,19,21,23,25; engagements 13,15,17,19,21,23,25,27; calls 15,17,19,21,23,25,27,29

## Step 8: Show that the first dashboard's ClickHouse user cannot read the second business's database - PASS

Done:
- [+0s] connected to ClickHouse as dash_lotus_ai_works (the Lotus dashboard's read user; its password stays in .env and is not shown)

Seen:
- [+0s] dash_lotus_ai_works can read biz_lotus_ai_works.events (889 events)
- [+0s] dash_lotus_ai_works reading biz_harbour_kettles.events was REFUSED by ClickHouse: code 497: dash_lotus_ai_works: Not enough privileges. To execute this query, it's necessary to have the grant SELECT for at least one column on biz_harbour_kettles.events.

## Step 9: Draw the developer's second Template (harbour-kettles) through the same Service, unchanged - PASS

Done:
- [+1s] attached harbour-kettles.dashboard-template.json in the conversation
- [+1s] asked: "Please register this Template and create the dashboard for Harbour Kettles."
- [+11s] opened it and waited for its page (a page build, about 5 minutes)

Seen:
- [+8s] the AI called: register_template, create_dashboard
- [+8s] the reply: The Harbour Kettles dashboard is ready. Address: http://localhost:8180/d/01a26ace-ec15-7000-a09d-33c0fc0b030b Dashboard GUID: 01a26ace-ec60-7000-a25b-8dd4bb7b1873 I registered the Template first. Its GUID is 01a26ace-e74d-7000-a1c0-248f4ec93ed7. The dashboard refreshes every 120 seconds. It shows Visits and Enquiries by week on the first row, Calls handled by day on the second row, and Repairs won
- [+153s] four figures on the page (visits, enquiries, calls, won); the weekly ones equal Harbour's table: visits 5,7,9,11,13,15,17,19; enquiries 7,9,11,13,15,17,19,21; won 11,13,15,17,19,21,23,25
- [+153s] the by-day figure calls shows 22 days on its first table page, not all zero
- [+153s] layout as the Template says: two figures in the first row, one in the second, one in the third
- [+153s] the Service code was not changed for this Template (the same running process drew it)
