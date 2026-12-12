# Safi Business Dashboard: how to use it

Copyright 2026 Lotus AI Works LLC. Proprietary and confidential.

The Service shows how many of certain things happened in a business, by week or by day, and answers questions about those numbers in words and charts. It works in your web browser. You never need to write anything but plain sentences.

**1. Sign in.** Open the Service address (for the test setup, `http://localhost:8180`) and type the email and password you were given. The first screen has two parts: *My dashboards* on the left and a chat on the right.

**2. Give it a Template.** A Template is a small `.json` file that says which numbers to count and where to put them on the page (the supplied one for Lotus AI Works is `lotus-dashboard.dashboard-template.json`). In the chat on the first screen press *Attach .json*, pick the file, then write something like: *"Please register this Template and create the dashboard for Lotus AI Works."* The assistant registers the Template, makes the dashboard and replies with its address. If you want it for another business, say which one ("for harbour-kettles"). A dashboard is always tied to the Template it was made from; if you change a Template, give the changed file and you get a new dashboard.

**3. Open the dashboard.** Your new dashboard appears under *My dashboards*; click it. The numbers are on the left, the chat on the right. The first time a dashboard is opened its page has to be built, which takes about five minutes: you will see "This dashboard is being prepared" and the page opens by itself when it is ready. After that it opens at once. You need an internet connection (the page loads a small helper from DuckDB's website).

**4. Watch the numbers change.** Each figure shows how many times something happened this week (or today) and the earlier weeks (or days). The dashboard works the numbers out again by itself, about once a minute for the Lotus AI Works Template, and the page reloads when it has new numbers. You do not press anything.

**5. Ask questions.** Type in the chat on the dashboard page and press *Send*. Good questions: *"How did this week compare with last?"* (the answer comes with a chart), *"Which figure grew most over the last four weeks?"*, *"How many calls were handled last week?"*. Every number in an answer comes from the dashboard's own figures.

**What it will not answer.** The dashboard holds only counts of events, by day or by week. If you ask for anything else (money or revenue, prices, averages, rates, people, another business, or a figure that is not on this dashboard) it says plainly that the dashboard does not hold it and tells you what it does hold. It does not change anything: it cannot add, edit or delete events, and it cannot edit the dashboard. A dashboard shows one business only and cannot see any other business's numbers.

**If something looks wrong.** An error message under the chat means the question could not be answered: ask again. If the page stays empty for more than ten minutes after the first open, or says it cannot reach the Service, tell the person who runs it (see `HANDOVER.md`).
