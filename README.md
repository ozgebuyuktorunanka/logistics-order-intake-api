# Serverless Order Intake API

A lightweight serverless MVP built with **Node.js, TypeScript, AWS Lambda, API Gateway, S3, and AWS CDK** for receiving, validating, deduplicating, and persisting partner orders.

📊 For a visual overview of the system, see [`diagram.md`](diagram.md), which contains three diagrams: the end-to-end request flow, a sequence diagram of a successful submission and duplicate retry, and the AWS infrastructure and observability setup.

## Quick Start (Local Development & Testing)

No AWS account is required to run or test this project locally.

### Prerequisites
- Node.js 20+
- npm 9+

### 1. Install dependencies
```bash
npm install
```
`package-lock.json` is committed, so `npm ci` can be used instead for a clean, lockfile-exact install.

### 2. Run automated tests
```bash
npm test
```
Covers the Lambda handler behaviour (`tests/submitOrder.test.ts`), the production S3 adapter (`tests/s3Repository.test.ts`), and the synthesized CDK template via `aws-cdk-lib/assertions` (`tests/infra.test.ts`), including S3 bucket encryption/versioning, the `POST /orders` API Gateway route, least-privilege IAM, and the CloudWatch alarms.

Acceptance criteria are documented in BDD (Gherkin) format in `docs/order-intake.feature`; to keep the MVP simple, those scenarios are automated directly with Vitest rather than a separate BDD runner.

Prefer `npm run build` for a type-check-only pass (`tsc --noEmit`) and `npm run test:watch` for watch mode while developing.

### 3. Run the API locally
Starts a local HTTP server wrapping the exact same Lambda handler, persisting orders to `./local-orders/`:
```bash
npm run dev
```
Local logs are rendered in color and human-readable via `pino-pretty` (wrapped by `src/utils/prettyTransport.cjs`), with per-event icons such as 📥 for incoming requests, ✅ for validation, 💾 for persistence, ⚠️ for conflicts and 💥 for unexpected errors. Set `LOG_LEVEL` (default `info`) to change log verbosity, and `LOG_PRETTY=false` to see the raw JSON log lines locally; production (and test runs) always emit raw JSON with the same structured fields.

Send a sample order using `curl`:
```bash
curl -X POST http://localhost:3000/orders \
  -H "Content-Type: application/json" \
  -H "X-Correlation-Id: demo-trace-001" \
  -d '{
    "orderId": "ORD-1001",
    "partnerId": "PARTNER-A",
    "currency": "USD",
    "items": [
      { "sku": "SKU-001", "quantity": 2, "unitPrice": 19.99 }
    ],
    "shippingAddress": {
      "recipientName": "Jane Doe",
      "street": "123 Logistics Way",
      "city": "Berlin",
      "postalCode": "10115",
      "countryCode": "DE"
    }
  }'
```

#### Order payload shape

| Field | Type | Rules |
| :--- | :--- | :--- |
| `orderId` | string | Required. 1–100 chars matching `^[a-zA-Z0-9_-]+$`; trimmed. |
| `partnerId` | string | Required. 1–64 chars matching `^[a-zA-Z0-9_-]+$`; trimmed. |
| `currency` | string | Required. 3-letter ISO code; trimmed and upper-cased. |
| `items` | array | Required, at least 1 item. Each item: `sku` (1–64 chars, trimmed), `quantity` (positive integer), `unitPrice` (number ≥ 0). |
| `shippingAddress` | object | Required. `recipientName` (1–120), `street` (1–200), `city` (1–100), `postalCode` (1–20) are required trimmed strings; `countryCode` is a 2-letter ISO code, upper-cased. |
| `submittedAt` | string | Optional. Must be a valid ISO-8601 datetime. |

Unknown/extra fields are stripped by the schema, so they are never persisted or included in the idempotency hash.

### 4. Synthesize AWS CDK template (optional)
```bash
npm run cdk:synth
```
The stack targets the `nodejs22.x` Lambda runtime and declares an explicit CloudWatch log group (1-month retention) instead of the deprecated `logRetention` helper, so `cdk synth` runs without deprecation warnings.

---

## Requirements Interpretation & Key Assumptions

Because the product requirements were intentionally open-ended, the following decisions were made:

1. **Order Identity & Multi-Tenancy:**
   - Orders are uniquely identified by the composite key `(partnerId, orderId)`.
   - Two different partners can safely use the same `orderId` without colliding.
2. **Duplicate Handling (Idempotency vs. Conflict):**
   - Incoming payloads are validated, normalized (e.g., uppercase ISO currency/country codes), canonicalized (key-order independent), and hashed with SHA-256.
   - **Exact duplicate** (same `partnerId + orderId` and identical hash) → returns `200 OK` with `"duplicate": true` without overwriting the original record.
   - **Conflicting duplicate** (same `partnerId + orderId` but different content) → returns `409 Conflict` with `errorCode: "ORDER_CONFLICT"` to prevent silent data corruption.
3. **Validation & Error Feedback:**
   - Schema validation is enforced via `zod`. Invalid payloads return `400 Bad Request` with field-level error details so partners can self-diagnose integration issues.
4. **Operational Visibility:**
   - Structured JSON logging (`pino`) is used across all request stages with a `correlationId` (`X-Correlation-Id` header or auto-generated UUID) returned in every response for end-to-end traceability.
   - CloudWatch alarms on API Gateway `5XXError` and Lambda `Errors` publish to an SNS topic so the team is notified when something goes wrong.

---

## Implementation Status (Implemented vs. Deferred)

| Area | Implemented in this MVP | Deferred / proposed |
| :--- | :--- | :--- |
| HTTP intake | `POST /orders` on API Gateway (Lambda proxy integration) plus a local dev server | API versioning/deprecation strategy, request size limits |
| Validation | `zod` schema, normalization (trim + upper-cased ISO codes), field-level `400 VALIDATION_ERROR` details, `EMPTY_BODY` / `INVALID_JSON` handling | Partner-specific schemas, business rules such as cut-off dates |
| Duplicate handling | Exact retry → `200 OK` (`duplicate: true`, no overwrite); different payload for the same `(partnerId, orderId)` → `409 ORDER_CONFLICT`; canonical SHA-256 payload hash | Strict atomicity under concurrent retries (S3 `If-None-Match: *` or DynamoDB conditional writes) |
| Persistence | `S3OrderRepository` (`orders/{partnerId}/{orderId}.json`), encrypted, versioned, SSL-only bucket; `LocalFileOrderRepository` for local and tests | Downstream fulfillment via S3 Event Notifications → SQS/EventBridge; lifecycle and archival policies |
| Responses & errors | Structured `201`/`200`/`400`/`409`/`500` bodies with `errorCode` and `correlationId`; sanitized `500` responses | `Retry-After` / rate-limit headers, client-supplied idempotency keys |
| Security | Path-traversal-safe identifier allowlist, strict schema stripping, least-privilege IAM, private bucket | Authentication (API keys / JWT / IAM), per-partner authorization, WAF, rate limiting |
| Observability | Structured JSON logs, correlation IDs, API Gateway metrics + `INFO` logging, 1-month log retention, CloudWatch alarms (API Gateway `5XXError`, Lambda `Errors`) → SNS topic | Subscribing e-mail/Slack/PagerDuty to the SNS topic, `ORDER_CONFLICT` metric-filter alarm, dashboards |
| Infrastructure & DX | AWS CDK stack (TypeScript), 22 automated tests, BDD acceptance criteria, local server, `architecture_overview.md`, `project_summary.md` | CI pipeline, `cdk deploy` from CI, OpenAPI contract, load tests |

---

## Design Choices & Trade-Offs

- **Repository Pattern (`OrderRepository`):** Storage is abstracted behind an interface with `S3OrderRepository` (production) and `LocalFileOrderRepository` (local/test). This keeps business logic clean and 100% testable without AWS credentials.
- **S3-Only Storage for MVP:** Keeping state in S3 (`orders/{partnerId}/{orderId}.json`) minimizes infrastructure complexity for an MVP. The trade-off is that S3 `GetObject` + `PutObject` is not strictly atomic under simultaneous millisecond-level concurrent retries (see Known Limitations).
- **Structured Logging:** `pino` produces CloudWatch-ready JSON logs with minimal runtime overhead.

---

## Logging & Observability

The service is designed to be debuggable in production without exposing partner data or internal details:

- **Structured, single-line JSON logs:** `pino` writes one JSON object per event, ready for CloudWatch Logs Insights queries. Every line carries stable `service`, `env`, `event`, and `correlationId` fields.
- **Stable event vocabulary:** `REQUEST_RECEIVED`, `EMPTY_REQUEST_BODY`, `INVALID_JSON`, `ORDER_VALIDATION_FAILED`, `ORDER_VALIDATED`, `ORDER_DUPLICATE_IDEMPOTENT`, `ORDER_CONFLICT_DETECTED`, `ORDER_PERSISTED`, `UNHANDLED_ERROR`. Log-based metrics and alarms can target these names without parsing free-text messages.
- **Log level policy:** `info` for the normal request lifecycle, `warn` for partner-caused rejections (validation errors, conflicts, malformed bodies), and `error` for unexpected failures. `LOG_LEVEL` adjusts verbosity in every environment.
- **Correlation IDs:** each request gets a `correlationId` from the `X-Correlation-Id` header, falling back to the API Gateway `requestId`, then a generated UUID. It is attached to every log line for that request and echoed in the `X-Correlation-Id` response header so partners and support can trace a single submission end-to-end.
- **No PII or payloads in logs:** only identifiers and derived values (`partnerId`, `orderId`, `receivedAt`, `payloadHash`) are logged. Request bodies, addresses, and item contents never reach the log stream; `5xx` responses are sanitized (`INTERNAL_SERVER_ERROR`) while the detailed error is logged server-side.
- **Local vs. production formatting:** production and tests always emit raw JSON to stdout. Locally, a dev-only transport (`src/utils/prettyTransport.cjs`, backed by the `pino-pretty` devDependency) renders colored, icon-prefixed lines; set `LOG_PRETTY=false` to see raw JSON locally. The Lambda bundle never includes `pino-pretty`.
- **Alarms and retention:** the CDK stack provisions an SNS topic with CloudWatch alarms on API Gateway `5XXError` and Lambda `Errors` (5-minute sum ≥ 1), keeps API Gateway `INFO` logging and metrics enabled, and retains Lambda logs for one month.

---

## Known Limitations & What to Improve Next

- **Concurrency / Race Conditions:** For high-throughput production workloads, introduce **DynamoDB** with conditional writes (`attribute_not_exists`) or S3 conditional `If-None-Match: *` headers to guarantee strict atomicity on simultaneous duplicate requests.
- **Authentication & Rate Limiting:** Add API Gateway API Keys / Usage Plans or IAM/JWT authorizers per partner.
- **Alerting Channels & Downstream Triggers:** CloudWatch alarms for API Gateway `5xx` errors and Lambda errors already publish to an SNS topic. Next steps are subscribing on-call channels (e-mail/Slack/PagerDuty), adding a metric-filter alarm on `ORDER_CONFLICT` log events, and attaching S3 Event Notifications (to SQS/EventBridge) for downstream order fulfillment.


*** Copyright © 2026 Özge Büyüktorun. All rights reserved. Shared for evaluation purposes only.