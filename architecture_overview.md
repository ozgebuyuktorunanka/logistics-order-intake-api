# Architecture Overview — Serverless Order Intake API

This document describes the architecture, data flow, design patterns, and operational decisions behind the **Serverless Order Intake API** MVP.

---

## 1. High-Level System Architecture

The system follows a lightweight, event-ready serverless architecture on AWS, provisioned via **AWS CDK (TypeScript)**.

```text
+-------------------+        HTTPS (JSON)        +---------------------+
| External Partner  | -------------------------> | Amazon API Gateway  |
|   (API Client)    | <------------------------- |   (POST /orders)    |
+-------------------+     201 / 200 / 400 /      +----------+----------+
                           409 / 500 +                      |
                        X-Correlation-Id                    v
                                                 +---------------------+
                                                 |     AWS Lambda      |
                                                 |  (Node.js 22 / TS)  |
                                                 +----+-----------+----+
                                                      |           |
                                     Structured JSON  |           | GetObject / PutObject
                                           Logs       |           | (Repository Pattern)
                                                      v           v
                                            +-------------+  +----------------+
                                            | CloudWatch  |  |   Amazon S3    |
                                            |    Logs     |  | (OrdersBucket) |
                                            +-------------+  +----------------+
```

Operational alerting is handled by two CloudWatch alarms (API Gateway `5XXError` and Lambda `Errors`) that publish to an SNS topic (`OrderIntakeAlertsTopic`).

---

## 2. Layered Application Design

The codebase is organized into clear, decoupled layers to separate HTTP transport, business rules, domain validation, and storage concerns:

| Layer | Path | Responsibility |
| :--- | :--- | :--- |
| **Transport / Handler** | `src/handlers/submitOrder.ts` | Parses API Gateway events, manages `X-Correlation-Id`, maps domain outcomes to HTTP status codes, and handles unexpected errors safely. |
| **Application Service** | `src/service/orderService.ts` | Orchestrates validation, duplicate detection, conflict resolution, and persistence. |
| **Domain** | `src/domain/order.ts` | Defines the Zod validation schema, input normalization (e.g., ISO uppercase), and recursive canonical SHA-256 hashing. |
| **Storage (Repository)** | `src/storage/orderRepository.ts` | Abstracts persistence behind the `OrderRepository` interface with `S3OrderRepository` (AWS) and `LocalFileOrderRepository` (local/test). |
| **Observability** | `src/utils/logger.ts` | Configures `pino` for structured JSON logging with per-request child loggers bound to `correlationId`. |
| **Infrastructure (IaC)** | `infra/orderIntakeStack.ts` | Defines the S3 bucket, Lambda function, IAM least-privilege grants, API Gateway REST API, and SNS-backed CloudWatch alarms. |

---

## 3. Request Lifecycle & Idempotency Flow

Every `POST /orders` request passes through a deterministic pipeline:

1. **Correlation & Logging:** Extracts `X-Correlation-Id` from request headers (or generates a UUID) and attaches it to all logs and the HTTP response.
2. **Parsing & Schema Validation:**
   - Missing or malformed JSON → `400 Bad Request` (`EMPTY_BODY` / `INVALID_JSON`).
   - Zod schema validation failure → `400 Bad Request` (`VALIDATION_ERROR`) with field-level details.
3. **Canonical Hashing:**
   - Validated payloads are normalized (trimmed strings, uppercased `currency` and `countryCode`) and recursively sorted by object keys before computing a **SHA-256** hash.
   - This guarantees that semantically identical payloads produce the same hash regardless of JSON key ordering.
4. **Deduplication & Conflict Check:**
   - Looks up existing order by composite key `(partnerId, orderId)`.
   - **Not Found:** Persists the order and returns `201 Created`.
   - **Found + Same Hash:** Returns `200 OK` with `"duplicate": true` (idempotent retry, no overwrite).
   - **Found + Different Hash:** Rejects with `409 Conflict` (`ORDER_CONFLICT`) to prevent silent data corruption.
5. **Failure Handling:**
   - Unhandled storage or runtime errors are logged with full context and return a sanitized `500 Internal Server Error` with the `correlationId` for support tracing.

---

## 4. Storage Design

Orders are isolated per partner using a predictable key structure:

```text
orders/{partnerId}/{orderId}.json
```

* **Multi-Tenancy:** Different partners can safely submit the same `orderId` without collisions.
* **Local Parity:** `LocalFileOrderRepository` mirrors the exact same directory structure under `./local-orders/`, allowing full end-to-end testing without an AWS account.

---

## 5. Security & Infrastructure Highlights (AWS CDK)

* **Data Protection:** S3 bucket enforces `S3_MANAGED` encryption, versioning, SSL-only transport (`enforceSSL: true`), and `BLOCK_ALL` public access.
* **Least Privilege:** The Lambda execution role is granted read/write access strictly to `OrdersBucket` via `ordersBucket.grantReadWrite(...)`.
* **Operational Hygiene:** The Lambda runs on `nodejs22.x` with a dedicated CloudWatch log group (1-month retention via `RetentionDays.ONE_MONTH`), and API Gateway has CloudWatch metrics and `INFO` logging enabled.
* **Alerting:** Two CloudWatch alarms — API Gateway `5XXError` and Lambda `Errors` (5-minute sum ≥ 1) — publish to the `OrderIntakeAlertsTopic` SNS topic, whose ARN is exported as a stack output.

---

## 6. Key Trade-Offs & Production Evolution

| Area | MVP Choice | Production Next Step |
| :--- | :--- | :--- |
| **Concurrency** | S3 `GetObject` + `PutObject` keeps the MVP simple with minimal services. | Introduce **DynamoDB** conditional writes (`attribute_not_exists`) or S3 conditional `If-None-Match: *` to prevent race conditions on simultaneous retries. |
| **Authentication** | Open endpoint for MVP simplicity. | Add API Gateway API Keys / Usage Plans, IAM, or JWT authorizers per partner. |
| **Downstream Processing** | Persisting to S3 completes the intake boundary. | Trigger **SQS** or **EventBridge** via S3 Event Notifications for asynchronous fulfillment. |
| **Alerting** | CloudWatch alarms on API Gateway `5XXError` and Lambda `Errors` publish to an SNS topic; structured JSON logs in CloudWatch. | Subscribe on-call channels (e-mail/Slack/PagerDuty) to the SNS topic and add a metric-filter alarm on `ORDER_CONFLICT` spikes. |