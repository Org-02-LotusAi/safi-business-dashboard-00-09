# The proof on Lotus AI Works

| Step | What the SOW asks | Result |
|---|---|---|
| 1 | Run the sample script and keep the table of numbers it prints | PASS (15 s) |
| 2 | Sign in, give the conversation the Lotus Template, ask it to register it and create the dashboard | PASS (15 s) |
| 3 | Open the dashboard: six figures, by week, match the table | PASS (138 s) |
| 4 | Write one new lead.added event: within a minute Enquiries rises by one | PASS (46 s) |
| 5 | Ask "How did this week compare with last?": the answer has a chart | PASS (12 s) |
| 6 | Ask for revenue: the answer says the dashboard does not hold it | PASS (8 s) |
| 7 | Create a dashboard for the second business (harbour-kettles) from the same Template: it shows that business | PASS (196 s) |
| 8 | Show that the first dashboard's ClickHouse user cannot read the second business's database | PASS (12 s) |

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
- [+1s] signed in as tester@lotus.test
- [+2s] attached lotus-dashboard.dashboard-template.json in the conversation
- [+2s] asked: "Please register this Template and create the dashboard for Lotus AI Works."

Seen:
- [+9s] the AI called: register_template, create_dashboard
- [+9s] the reply: The Lotus AI Works dashboard is ready. Address: http://localhost:8180/d/01a26ae8-dfbd-7000-809c-55eb96cf3830 Dashboard GUID: 01a26ae8-e03a-7000-8722-61977a2665d1 The Template is registered with GUID 01a26ae8-daf1-7000-8d0f-ef539828575e. The dashboard shows six weekly figures: Visits, Enquiries, Consultations, Proposals, Engagements started and Calls handled. It refreshes every 60 seconds.
- [+12s] the dashboard address is /d/01a26ae8-dfbd-7000-809c-55eb96cf3830
- [+12s] the dashboard is in My dashboards, business lotus-ai-works

## Step 3: Open the dashboard: six figures, by week, match the table - PASS

Done:
- [+0s] opened /d/01a26ae8-dfbd-7000-809c-55eb96cf3830; waited for the page to be built (about 5 minutes the first time)

Seen:
- [+133s] six figures on the page; every week of every figure equals the step 1 table: visits 4,5,6,7,8,9,10,11; enquiries 7,8,9,10,11,12,13,14; consultations 10,11,12,13,14,15,16,17; proposals 13,14,15,16,17,18,19,20; engagements 16,17,18,19,20,21,22,23; calls 19,20,21,22,23,24,25,26

## Step 4: Write one new lead.added event: within a minute Enquiries rises by one - PASS

Done:
- [+0s] wrote one lead.added event (service safi-sales, outcome ok) into the Lotus AI Works database, then watched the page without touching it

Seen:
- [+0s] Enquiries, this week, before: 0
- [+42s] Enquiries, this week, after: 1, drawn on the page 42 s after the event (the page is refreshed every 60 s and the web app reloads it)

## Step 5: Ask "How did this week compare with last?": the answer has a chart - PASS

Done:
- [+1s] asked exactly: "How did this week compare with last?"

Seen:
- [+6s] the AI called: get_figures
- [+6s] the answer: This week is lower than last week on every figure. It is only partway through, since today is Saturday. | Figure | Last week (from 2026-11-30) | This week (from 2026-12-07) | |---|---|---| | Visits | 11 | 0 | | Enquiries | 14 | 1 | | Consultations | 17 | 0 | | Proposals | 20 | 0 | | Engagements started | 23 | 0 | | Calls handled | 26 | 0 | The only activity this week is one enquiry.
- [+6s] a chart is drawn in the conversation (this week's Enquiries was 1)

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
- [+9s] the reply: The dashboard for Harbour Kettles (harbour-kettles) is ready. Address: http://localhost:8180/d/01a26aec-315f-7000-a7fb-7863ec139ec6 Dashboard GUID: 01a26aec-31a6-7000-b3f6-fa1911079db8 The Template is registered under GUID 01a26aec-2c36-7000-9d74-0fe75b7aefde. I registered it exactly as you gave it, so it still says "Lotus AI Works dashboard" and business lotus-ai-works. The dashboard was created 
- [+12s] the new dashboard /d/01a26aec-315f-7000-a7fb-7863ec139ec6 is listed with the business harbour-kettles; it is a different dashboard from the Lotus one
- [+190s] six figures on the page; they show Harbour Kettles' numbers, not Lotus': visits 5,7,9,11,13,15,17,19; enquiries 7,9,11,13,15,17,19,21; consultations 9,11,13,15,17,19,21,23; proposals 11,13,15,17,19,21,23,25; engagements 13,15,17,19,21,23,25,27; calls 15,17,19,21,23,25,27,29

## Step 8: Show that the first dashboard's ClickHouse user cannot read the second business's database - PASS

Done:
- [+0s] connected to ClickHouse as dash_lotus_ai_works (the Lotus dashboard's read user; its password stays in .env and is not shown)

Seen:
- [+0s] dash_lotus_ai_works can read biz_lotus_ai_works.events (889 events)
- [+0s] dash_lotus_ai_works reading biz_harbour_kettles.events was REFUSED by ClickHouse: code 497: dash_lotus_ai_works: Not enough privileges. To execute this query, it's necessary to have the grant SELECT for at least one column on biz_harbour_kettles.events.
