# Acceptance Criteria — Serverless Order Intake API
#
# This file is documentation-only Gherkin: it captures the product-level
# acceptance criteria in BDD format so that product owners, QA, and developers
# share a single, plain-language definition of "done".
#
# Intentional trade-off: this MVP does NOT run a separate BDD runner. To keep the
# toolchain simple, every scenario below is automated directly with Vitest in
# tests/submitOrder.test.ts, and the `# Covered by:` comment above each scenario
# ties it to its executable test. Infrastructure assertions (CDK stack checks in
# tests/infra.test.ts) are implementation-level concerns, not product behavior,
# and therefore intentionally stay out of this file.

Feature: Partner order intake via POST /orders
  As an external partner
  I want to submit orders to a single HTTP endpoint
  So that each order is validated, deduplicated, and persisted exactly once

  Background:
    Given a valid order payload for partner "PARTNER-A" with orderId "ORD-1001"
    And the request is sent to "POST /orders" with a JSON body

  # Covered by: tests/submitOrder.test.ts > "accepts a valid new order, persists it, and returns 201 Created"
  Scenario: Accept a valid new order
    When the partner submits the order for the first time
    Then the API responds with 201 Created
    And the response body contains status "ACCEPTED" and duplicate false
    And the response body echoes orderId "ORD-1001" and partnerId "PARTNER-A"
    And the response includes an "X-Correlation-Id" header
    And the order is persisted under "orders/PARTNER-A/ORD-1001.json"

  # Covered by: tests/submitOrder.test.ts > "handles exact duplicate submission idempotently and returns 200 OK"
  Scenario: Treat an exact duplicate submission as an idempotent retry
    Given the order has already been accepted with 201 Created
    When the partner submits the exact same payload again
    Then the API responds with 200 OK
    And the response body contains status "ACCEPTED" and duplicate true
    And the original receivedAt timestamp is returned unchanged
    And the persisted record is not overwritten

  # Covered by: tests/submitOrder.test.ts > "treats identical payloads with different JSON key order as idempotent duplicates (200 OK)"
  Scenario: Treat a semantically identical payload with different JSON key order as a duplicate
    Given the order has already been accepted with 201 Created
    When the partner submits the same order with reordered JSON keys and lowercase ISO codes ("usd", "de")
    Then the payload is normalized before comparison
    And the API responds with 200 OK
    And the response body contains duplicate true

  # Covered by: tests/submitOrder.test.ts > "rejects duplicate orderId with different payload and returns 409 Conflict"
  Scenario: Reject a conflicting payload for an existing orderId
    Given the order has already been accepted with 201 Created
    When the partner submits the same partnerId and orderId with different items
    Then the API responds with 409 Conflict
    And the response body contains status "REJECTED" and errorCode "ORDER_CONFLICT"

  # Covered by: tests/submitOrder.test.ts > "isolates orderIds across different partners (201 Created)"
  Scenario: Isolate orderIds across different partners
    Given partner "PARTNER-A" has already submitted orderId "ORD-1001"
    When partner "PARTNER-B" submits the same orderId "ORD-1001"
    Then the API responds with 201 Created

  # Covered by: tests/submitOrder.test.ts > "returns 400 Bad Request when body is missing"
  Scenario: Reject a request with a missing body
    Given the request has no body
    When the partner sends the request to "POST /orders"
    Then the API responds with 400 Bad Request
    And the response body contains errorCode "EMPTY_BODY"

  # Covered by: tests/submitOrder.test.ts > "returns 400 Bad Request for malformed JSON"
  Scenario: Reject malformed JSON
    Given the request body is truncated, malformed JSON
    When the partner sends the request to "POST /orders"
    Then the API responds with 400 Bad Request
    And the response body contains errorCode "INVALID_JSON"

  # Covered by: tests/submitOrder.test.ts > "returns 400 Bad Request with field-level details for schema violations"
  Scenario: Reject schema violations with field-level details
    Given an order payload with an empty orderId, currency "EURO", a negative quantity, and a 3-letter countryCode
    When the partner submits the order
    Then the API responds with 400 Bad Request
    And the response body contains errorCode "VALIDATION_ERROR"
    And the response body lists field-level details for each violation

  # Covered by: tests/submitOrder.test.ts > "propagates incoming x-correlation-id header for operational tracing"
  Scenario: Propagate the incoming correlation id for operational tracing
    Given the request includes the header "x-correlation-id: partner-trace-999"
    When the partner submits the order
    Then the response header "X-Correlation-Id" is "partner-trace-999"
    And the response body contains correlationId "partner-trace-999"

  # Covered by: tests/submitOrder.test.ts > "returns 500 Internal Server Error without leaking internals when storage fails"
  Scenario: Sanitize unexpected storage failures
    Given the storage backend throws an unexpected error
    When the partner submits the order
    Then the API responds with 500 Internal Server Error
    And the response body contains errorCode "INTERNAL_SERVER_ERROR"
    And the response body does not expose internal error messages
    And the response body contains a correlationId

  # Covered by: tests/submitOrder.test.ts > "blocks path traversal attempts in orderId and partnerId (400 Bad Request)"
  Scenario: Reject path traversal attempts in identifiers
    Given an order payload with orderId "../../etc/passwd" and partnerId "../PARTNER-B"
    When the partner submits the order
    Then the API responds with 400 Bad Request
    And the response body contains errorCode "VALIDATION_ERROR"
    And the validation details report both "orderId" and "partnerId"

  # Covered by: tests/submitOrder.test.ts > "rejects empty items array, fractional/zero quantities, and whitespace-only strings"
  Scenario: Reject empty item lists and invalid item boundaries
    When the partner submits an order with an empty items array
    Then the API responds with 400 Bad Request
    And the response body contains errorCode "VALIDATION_ERROR"
    When the partner submits an order with a whitespace-only sku, a fractional quantity, a zero quantity, and a negative unitPrice
    Then the API responds with 400 Bad Request
    And the response body lists field-level details for each violation

  # Covered by: tests/submitOrder.test.ts > "normalizes surrounding whitespace so padded retries remain idempotent (200 OK)"
  Scenario: Normalize surrounding whitespace so padded retries remain idempotent
    Given the order has already been accepted with 201 Created
    When the partner retries with orderId "  ORD-1001  ", partnerId "  PARTNER-A  ", and currency " usd "
    Then the trimmed values are normalized before comparison
    And the API responds with 200 OK
    And the response body contains duplicate true and orderId "ORD-1001"

  # Covered by: tests/submitOrder.test.ts > "strips unexpected fields from persisted payload and rejects invalid ISO timestamps"
  Scenario: Reject invalid timestamps and strip unexpected fields from the persisted payload
    When the partner submits an order with submittedAt "2026-99-99"
    Then the API responds with 400 Bad Request
    When the partner submits a valid order that includes unexpected fields "status" and "internalOverride"
    Then the API responds with 201 Created
    And the persisted order does not contain "status" or "internalOverride"
