Feature: The Grafana app of this project
  Its admin signs in through the login page and out again, a query of the TestData data source runs in Explore, a
  dashboard made from JSON shows its panel and is deleted from the list, and the app's HTTP API says its database is
  ok. The data source is the plugin's (testdata: "on" in its settings, the default). Written by the Grafana plugin's
  testing setup as a first feature; make it this app's own.

  Scenario: The admin signs in through the form, and out again
    When I sign in to the observability platform as "admin"
    Then I should be signed in to the observability platform
    When I sign out of the observability platform
    Then I should be signed out of the observability platform

  Scenario: A query of the TestData data source in Explore
    Given I am signed in to the observability platform as "admin"
    When I run the "CSV Metric Values" query with "7,8,42" in Explore
    Then the query's table should show "42"

  # The dashboard keeps its uid, so the app's history of deleted dashboards keeps one entry for it however many times
  # the scenario runs.
  Scenario: A dashboard made from JSON shows its panel, then is deleted from the list
    Given I am signed in to the observability platform as "admin"
    When I make the dashboard "Webship test first" from this JSON:
      """
      {
        "uid": "webship-test-first",
        "panels": [
          { "id": 1, "type": "stat", "title": "Orders total", "gridPos": { "x": 0, "y": 0, "w": 8, "h": 6 },
            "datasource": { "type": "grafana-testdata-datasource", "uid": "testdata" },
            "targets": [ { "refId": "A", "scenarioId": "csv_content", "csvContent": "orders\n49" } ] }
        ]
      }
      """
    And I open the observability platform's dashboard "Webship test first"
    Then the panel "Orders total" should show "49"
    When I delete the observability platform's dashboard "Webship test first"
    Then the dashboards should not list "Webship test first"

  Scenario: The app's API says its database is ok
    Given I am signed in to the observability platform's API as "admin"
    Then the observability platform's database should be "ok"
