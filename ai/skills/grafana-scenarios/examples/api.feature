Feature: The API
  The app's HTTP API with the admin's basic authentication: its health, a dashboard by its uid, and an annotation
  made and deleted on it. The dashboard is made from JSON under a uid of its own, and deleted from the list at the end.

  Scenario: The app is healthy
    Given I am signed in to the observability platform's API as "admin"
    Then the observability platform's database should be "ok"

  Scenario: A dashboard by its uid, and an annotation made and deleted on it
    Given I am signed in to the observability platform as "admin"
    And I am signed in to the observability platform's API as "admin"
    When I make the dashboard "Webship test api" from this JSON:
      """
      { "uid": "webship-test-api", "panels": [] }
      """
    Then the dashboard "webship-test-api" should be titled "Webship test api"
    When I make the annotation "Webship test deploy" on the dashboard "webship-test-api"
    Then the dashboard "webship-test-api" should have the annotation "Webship test deploy"
    When I delete the annotation "Webship test deploy" on the dashboard "webship-test-api"
    Then the dashboard "webship-test-api" should not have the annotation "Webship test deploy"
    When I delete the observability platform's dashboard "Webship test api"
    Then the dashboards should not list "Webship test api"
