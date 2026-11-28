Write webship-js scenarios for a Grafana app that is already built: its dashboards and panels, its data sources, Explore, its alert rules and its API.

The launch command below is for Claude Code, the default; the text between the triple quotes can be given to another AI CLI as it is.

```
claude --permission-mode bypassPermissions """
Write webship-js scenarios for the Grafana app <name> in this sites folder: <what to cover>
# ~/workspace/<dev|test|sandboxes|demos> · https://<name>.ddev.site · container-based (DDEV by default)
# the phrases: the skill grafana-scenarios; every phrase the suite has: bash cmd-tools-testing.sh <name> --list-steps
# before writing: the book Automated Functional Testing Recipes (its README.md, then ch27-testing-spa.md and ch09-table-list-testing.md), from .claude/automated-functional-testing-recipes/ in the project, ~/.claude/automated-functional-testing-recipes/ or https://github.com/webship/webship-js-ai-agent/tree/2.0.x/automated-functional-testing-recipes

1. Open the app at https://<name>.ddev.site and its pages, signed in as its admin
2. Write tests/features/<topic>.feature: dashboards by their titles and panels, the time range and variables, data sources, Explore's queries, alert rules from JSON, the API
3. Name what a scenario makes "Webship test …", give a dashboard a uid of its own, and delete it before the scenario ends
4. Read values the app keeps the same at every run: the TestData data source's CSV values, never a random walk
5. bash cmd-tools-testing.sh <name> --run --path tests/features/<topic>.feature, until it passes twice in a row

Report the scenarios, what they check, and the runs.
"""
```
