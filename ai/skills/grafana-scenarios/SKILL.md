---
name: grafana-scenarios
description: The phrases of the Grafana step pack (@webship-js/grafana-steps) for webship-js scenarios of a Grafana app built in the container-based Webship Workspace (DDEV by default) with cmd-grafana-project.sh — signing in to the observability platform through its form, dashboards made from JSON and read by their panels and tables, their time range and variables, favourites, data sources added and tested, Explore's queries, alert rules made from JSON and their state, and the app's HTTP API, with the traps of the two lines, 13.3 and 12.4. Use when writing or fixing scenarios for such an app.
---

# Scenarios for a Grafana app

A Grafana app draws its pages in the browser from its HTTP API: the steps find a dashboard and a panel by their
titles, a table's row by its cells, a data source by its name and an alert rule by its title, and wait for what the
app shows (a panel's value once its query ran, a dialog shown and gone) or for its own API (an alert rule's state),
never for a fixed time. The app's HTTP API is reached with the admin's basic authentication, with no page of the app.
The workspace is container-based (DDEV by default).

## The book

For any automated functional testing in this work (a Gherkin feature, a step definition, choosing a
step, a test run and its failures), read the book *Automated Functional Testing Recipes* first.

- **Where.** Use the first that exists: `.claude/automated-functional-testing-recipes/` in the project,
  `~/.claude/automated-functional-testing-recipes/` (installed by webship/webship-js-ai-agent,
  webship/webship-js-skills or webship/ai-agents), or
  https://github.com/webship/webship-js-ai-agent/tree/2.0.x/automated-functional-testing-recipes
- **How.** Its `README.md` first, then the chapter that matches the task (one file per chapter,
  named by its subject), not the single complete file.
- **Which wins.** The installed webship-js package and the step pack are the source of truth for
  step phrasing. When they differ from the book, follow them and say so.
- **For Grafana.** Start with `ch27-testing-spa.md` (pages drawn in the browser), `ch09-table-list-testing.md` (a
  panel's table, the lists of dashboards, data sources and alert rules), `ch11-api-testing-recipes.md` (the app's HTTP
  API) and `ch44-javascript-and-friendly-errors.md` (the requests the app expects to fail, left out by their address).

## Setting it up

`bash cmd-tools-testing.sh <app>` in the app's sites folder adds webship-js, the pack, the account `admin` (its
password from `GRAFANA_ADMIN_PASSWORD`), the app's address, the addresses of the requests Grafana expects to fail
(`javascript.ignore`) and a first feature. `bash cmd-tools-testing.sh <app> --list-steps` lists every phrase.

## The phrases

Signing in:

- `When I sign in to the observability platform as "admin"`: the login page, as a person fills it.
- `Given I am signed in to the observability platform as "admin"`: with the session of the first sign-in of the run,
  faster, for every other scenario.
- `When I sign out of the observability platform`, `Then I should be signed out of the observability platform`,
  `Then I should be signed in to the observability platform`.
- `When I sign in to the observability platform as "admin" with a wrong password`, then
  `Then the login of the observability platform should say "Invalid username or password"`.

Dashboards:

- `When I make the dashboard "Webship test totals" from this JSON:` and the dashboard's JSON as a doc string, with a
  `"uid"` of its own: through the app's API, over the one of that uid.
- `When I open the observability platform's dashboard "Webship test totals"`: the dashboards' search and the dashboard's link.
- `Then the panel "Orders total" should show "49"`: a panel by its title, its words once its query ran.
- `Then the table "Orders by region" should have the row "north 12"`: a table panel's row, by its cells in order.
- `When I set the time range to "Last 24 hours"`, `Then the time range should be "Last 24 hours"`.
- `When I set the variable "region" to "north"`: a variable's picker and its value.
- `When I mark the dashboard as a favourite` (or `unmark`), `Then the dashboard should be a favourite` (or `should not
  be`).
- `Then the dashboards should list "Webship test totals"` (or `should not list`),
  `When I delete the observability platform's dashboard "Webship test totals"`: the list's checkbox, Delete, and the word "Delete" typed.

Data sources and Explore:

- `When I add the "TestData" data source named "Webship test data"`: Add new data source, its type, its name, Save &
  test, which must say the data source is working.
- `Then the data source "TestData" should be working`, `Then the data sources should list "TestData"`,
  `When I delete the data source "Webship test data"`.
- `When I run the "CSV Metric Values" query with "7,8,42" in Explore`, `Then the query's table should show "42"`.

Alert rules:

- `When I make the alert rule "Webship test orders" from this JSON:` and the rule's `"condition"` and `"data"` as a
  doc string: in a folder and a group of the steps' own ("Webship test alerts"), evaluated every 10 seconds.
- `Then the alert rule "Webship test orders" should be firing` (or `normal`, `pending`): the app's own API says it
  first, then the rule's list shows it.
- `Then the alert rules should list "Webship test orders"`, `When I delete the alert rule "Webship test orders"`.

The API, with no page of the app:

- `Given I am signed in to the observability platform's API as "admin"`.
- `Then the observability platform's database should be "ok"`: its health check.
- `Then the dashboard "webship-shop" should be titled "Webship shop"`: a dashboard by its uid.
- `When I make the annotation "Webship test deploy" on the dashboard "webship-shop"`,
  `Then the dashboard "webship-shop" should have the annotation "Webship test deploy"`,
  `When I delete the annotation "Webship test deploy" on the dashboard "webship-shop"`.

## The traps

- A dashboard a scenario makes needs a `"uid"` of its own ("webship-test-…"): Grafana keeps every deleted dashboard in
  its history for up to 12 months (13.3 lists them in Dashboards, Recently deleted) and deletes none for good, but it
  keeps one entry per uid, so a run repeated leaves one entry, never a pile.
- Grafana keeps every deleted alert rule too, one per delete: the pack's step deletes it for good, with the rule's
  state history (an annotation at each change of its state). Delete a rule with that step only.
- Read values that stay the same at every run: TestData's CSV content (`"scenarioId": "csv_content"`) and CSV metric
  values, never a random walk.
- Grafana locks a login out after five wrong passwords in five minutes: one scenario types one.
- Grafana 13.3's pages make requests it expects to fail (its user storage before it holds anything, its quotas'
  usage, the plugin catalogue's version of a built-in plugin) and the browser reports each as an error: the testing
  setup leaves them out by their address. Any other error is still reported.
- The TestData data source comes with `testdata: "on"` in the plugin's settings (the default): an app without it has
  only the data sources added to it.
- What a scenario makes is test content: data sources, dashboards, alert rules and annotations named
  "Webship test …", deleted before the scenario ends; a favourite it marks it unmarks.

## Examples

- `examples/sign-in.feature`: the login form, a wrong password and its message, the sign-out.
- `examples/dashboards.feature`: a dashboard made from JSON, its panels, its table, its time range and its variable,
  marked as a favourite and unmarked, then deleted from the list.
- `examples/alerting.feature`: an alert rule over its threshold fires, one under it stays normal; each deleted.
- `examples/api.feature`: the app's health, a dashboard by its uid, an annotation made and deleted.

Run one with `bash cmd-tools-testing.sh <app> --run --path tests/features/dashboards.feature`.
