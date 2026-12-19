# Serverless Order Intake API

A lightweight serverless MVP built with **Node.js, TypeScript, AWS Lambda, API Gateway, S3, and AWS CDK** for receiving, validating, deduplicating, and persisting partner orders.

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
Covers the Lambda handler behaviour (`tests/submitOrder.test.ts`) and the synthesized CDK template via `aws-cdk-lib/assertions` (`tests/infra.test.ts`), including S3 bucket encryption and the `POST /orders` API Gateway route.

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

### 4. Synthesize AWS CDK template (optional)
```bash
npm run cdk:synth
```
The stack currently targets the `nodejs20.x` Lambda runtime, so CDK may print deprecation warnings for the runtime and `logRetention` during synth; these do not affect the local Quick Start steps above.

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

---

## Design Choices & Trade-Offs

- **Repository Pattern (`OrderRepository`):** Storage is abstracted behind an interface with `S3OrderRepository` (production) and `LocalFileOrderRepository` (local/test). This keeps business logic clean and 100% testable without AWS credentials.
- **S3-Only Storage for MVP:** Keeping state in S3 (`orders/{partnerId}/{orderId}.json`) minimizes infrastructure complexity for an MVP. The trade-off is that S3 `GetObject` + `PutObject` is not strictly atomic under simultaneous millisecond-level concurrent retries (see Known Limitations).
- **Structured Logging:** `pino` produces CloudWatch-ready JSON logs with minimal runtime overhead.

---

## Known Limitations & What to Improve Next

- **Concurrency / Race Conditions:** For high-throughput production workloads, introduce **DynamoDB** with conditional writes (`attribute_not_exists`) or S3 conditional `If-None-Match: *` headers to guarantee strict atomicity on simultaneous duplicate requests.
- **Authentication & Rate Limiting:** Add API Gateway API Keys / Usage Plans or IAM/JWT authorizers per partner.
- **Alerting & Downstream Triggers:** Attach S3 Event Notifications (to SQS/EventBridge) for downstream order fulfillment and CloudWatch Alarms on `5xx` errors or `ORDER_CONFLICT` spikes.


*** Copyright © 2026 [Adın Soyadın]. All rights reserved. Shared for evaluation purposes only.