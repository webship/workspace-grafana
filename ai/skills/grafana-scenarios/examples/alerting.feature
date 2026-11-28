Feature: Alert rules
  An alert rule made from JSON reads TestData's CSV metric values (the same at every run): over its threshold it fires,
  under it it stays normal. Each is deleted with the pack's step, which also deletes for good the deleted rule Grafana
  keeps, and the rule's state history.

  Background:
    Given I am signed in to the observability platform as "admin"

  Scenario: A rule over its threshold fires
    When I make the alert rule "Webship test orders" from this JSON:
      """
      {
        "condition": "C",
        "data": [
          { "refId": "A", "relativeTimeRange": { "from": 600, "to": 0 }, "datasourceUid": "testdata",
            "model": { "refId": "A", "scenarioId": "csv_metric_values", "stringInput": "42,42,42" } },
          { "refId": "B", "datasourceUid": "__expr__",
            "model": { "refId": "B", "type": "reduce", "expression": "A", "reducer": "last" } },
          { "refId": "C", "datasourceUid": "__expr__",
            "model": { "refId": "C", "type": "threshold", "expression": "B", "conditions": [ { "evaluator": { "type": "gt", "params": [40] } } ] } }
        ]
      }
      """
    Then the alert rule "Webship test orders" should be firing
    And the alert rules should list "Webship test orders"
    When I delete the alert rule "Webship test orders"
    Then the alert rules should not list "Webship test orders"

  Scenario: A rule under its threshold stays normal
    When I make the alert rule "Webship test stock" from this JSON:
      """
      {
        "condition": "C",
        "data": [
          { "refId": "A", "relativeTimeRange": { "from": 600, "to": 0 }, "datasourceUid": "testdata",
            "model": { "refId": "A", "scenarioId": "csv_metric_values", "stringInput": "3,2,1" } },
          { "refId": "B", "datasourceUid": "__expr__",
            "model": { "refId": "B", "type": "reduce", "expression": "A", "reducer": "last" } },
          { "refId": "C", "datasourceUid": "__expr__",
            "model": { "refId": "C", "type": "threshold", "expression": "B", "conditions": [ { "evaluator": { "type": "gt", "params": [40] } } ] } }
        ]
      }
      """
    Then the alert rule "Webship test stock" should be normal
    When I delete the alert rule "Webship test stock"
    Then the alert rules should not list "Webship test stock"
