Feature: A dashboard
  A dashboard made from JSON under a uid of its own, with TestData's CSV values (the same at every run): its panels
  and its table read, its time range and its variable set, marked as a favourite and unmarked, then deleted from the
  list. Grafana keeps one entry for it in its history of deleted dashboards, replaced at each run.

  Background:
    Given I am signed in to the observability platform as "admin"
    And I make the dashboard "Webship test shop" from this JSON:
      """
      {
        "uid": "webship-test-shop",
        "time": { "from": "now-6h", "to": "now" },
        "templating": { "list": [
          { "name": "region", "type": "custom", "query": "north,south,east",
            "current": { "text": "south", "value": "south" },
            "options": [
              { "text": "north", "value": "north", "selected": false },
              { "text": "south", "value": "south", "selected": true },
              { "text": "east", "value": "east", "selected": false } ] } ] },
        "panels": [
          { "id": 1, "type": "stat", "title": "Orders today", "gridPos": { "x": 0, "y": 0, "w": 8, "h": 6 },
            "datasource": { "type": "grafana-testdata-datasource", "uid": "testdata" },
            "targets": [ { "refId": "A", "scenarioId": "csv_content", "csvContent": "orders\n42" } ] },
          { "id": 2, "type": "table", "title": "Orders by region", "gridPos": { "x": 8, "y": 0, "w": 16, "h": 6 },
            "datasource": { "type": "grafana-testdata-datasource", "uid": "testdata" },
            "targets": [ { "refId": "A", "scenarioId": "csv_content", "csvContent": "region,orders\nnorth,12\nsouth,30" } ] },
          { "id": 3, "type": "text", "title": "Selected region", "gridPos": { "x": 0, "y": 6, "w": 24, "h": 3 },
            "options": { "mode": "markdown", "content": "The orders of the region ${region}." } }
        ]
      }
      """

  Scenario: The panels, the time range and the variable
    When I open the observability platform's dashboard "Webship test shop"
    Then the panel "Orders today" should show "42"
    And the table "Orders by region" should have the row "north 12"
    And the time range should be "Last 6 hours"
    When I set the time range to "Last 24 hours"
    And I set the variable "region" to "north"
    Then the time range should be "Last 24 hours"
    And the panel "Selected region" should show "north"
    When I delete the observability platform's dashboard "Webship test shop"
    Then the dashboards should not list "Webship test shop"

  Scenario: Marked as a favourite, unmarked, then deleted from the list
    When I open the observability platform's dashboard "Webship test shop"
    And I mark the dashboard as a favourite
    Then the dashboard should be a favourite
    When I unmark the dashboard as a favourite
    Then the dashboard should not be a favourite
    When I delete the observability platform's dashboard "Webship test shop"
    Then the dashboards should not list "Webship test shop"
