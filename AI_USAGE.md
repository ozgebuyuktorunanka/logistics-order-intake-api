# AI-Assisted Development Log

## Tools Used
- **Gemini** — used as a collaborative engineering and QA thought partner for requirement analysis, TypeScript/AWS CDK scaffolding, test-case brainstorming, and documentation drafting.

## Where AI Helped Across the Workflow
1. **Requirement Ambiguity Analysis:** Translating the open-ended product owner brief into concrete API contracts, HTTP status codes (`201`, `200`, `400`, `409`, `500`), and explicit trade-offs.
2. **Project & IaC Scaffolding:** Accelerating the initial setup for AWS CDK (`OrderIntakeStack`), TypeScript configuration, `pino` structured logging, and the `LocalFileOrderRepository` abstraction so the service runs locally without AWS credentials.
3. **Test Suite Expansion:** Drafting Vitest test structures and validating failure-mode coverage (malformed JSON, simulated S3 outages, and correlation ID propagation).

## Meaningful Prompts & Outcomes
1. **Prompt:** *"Analyze this take-home assignment from a Product QA perspective and highlight the key product ambiguities, failure modes, and edge cases."*
   - **Outcome:** Surfaced the need to separate exact retries (`200 OK`, idempotent) from modified retries (`409 Conflict`), isolate `orderId` per `partnerId`, and return actionable field-level validation errors rather than generic `400` responses.
2. **Prompt:** *"Design a clean TypeScript serverless architecture using Node.js, AWS Lambda, S3, and CDK with structured logging and a local filesystem adapter so reviewers can run and test everything locally."*
   - **Outcome:** Produced the layered architecture (`handler -> service -> repository`) with `S3OrderRepository` for AWS and `LocalFileOrderRepository` + `src/local/server.ts` for zero-friction local execution.
3. **Prompt:** *"Add security and boundary QA tests covering path traversal, schema pollution, whitespace normalization, and invalid numeric/array boundaries."*
   - **Outcome:** Expanded `tests/submitOrder.test.ts` to 14 automated tests verifying both functional behavior and defensive input handling.
4. **Prompt:** *"Add CDK assertion tests that verify the synthesized stack's S3 encryption, public access blocks, IAM least-privilege grants, and API Gateway route definitions."*
   - **Outcome:** Added `tests/infra.test.ts` using `aws-cdk-lib/assertions` (`Template` + `Match`) to assert the encrypted/private orders bucket, the `POST /orders` Lambda-proxy route wired to the submit-order Lambda, and the handler's S3 read/write policy — so these infrastructure guarantees are re-checked on every `npm test` run.

## Suggestions Challenged, Corrected, or Rejected
1. **Rejected naive duplicate comparison (`JSON.stringify` equality):**
   - *Initial AI suggestion:* Compare raw JSON strings to detect duplicate vs. conflicting payloads.
   - *Why I challenged it:* In real partner integrations, JSON key order is not guaranteed, ISO codes may arrive in lowercase (`"usd"` vs. `"USD"`), and strings may carry accidental surrounding whitespace. A raw string diff would trigger false `409 Conflict` rejections on legitimate retries.
   - *Fix implemented:* Normalized inputs via Zod transforms/trimming, then recursively canonicalized object keys before computing a SHA-256 `payloadHash`.
2. **Tightened `orderId` / `partnerId` validation against path traversal:**
   - *Initial AI suggestion:* Validate `orderId` and `partnerId` only with `z.string().min(1)`.
   - *Why I challenged it:* Because these identifiers are interpolated directly into storage keys (`orders/{partnerId}/{orderId}.json`), allowing arbitrary characters creates a path traversal / key-injection risk (e.g., `../../etc/passwd`).
   - *Fix implemented:* Enforced a strict allowlist regex (`/^[a-zA-Z0-9_-]+$/`) and added dedicated security tests verifying rejection.

## What I Would Improve or Extend Next
- **Strict Concurrency Control:** Introduce S3 conditional writes (`If-None-Match: *`) or a lightweight DynamoDB idempotency table with conditional `PutItem` to eliminate race conditions under simultaneous millisecond-level retries.
- **Load & Contract Testing:** Add k6/Artillery concurrency tests and an OpenAPI 3.0 specification so partners can validate payloads against a formal contract before integrating.
