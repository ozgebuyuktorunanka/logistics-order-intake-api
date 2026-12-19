# Project Summary — Serverless Order Intake API

## Overview
This repository implements a lightweight, production-minded **Serverless Order Intake API (MVP)** using **Node.js, TypeScript, AWS Lambda, API Gateway, S3, and AWS CDK**. It is designed to be fully understandable, runnable, and testable locally without requiring an AWS account.

## What Was Built
- **HTTP Intake Endpoint (`POST /orders`):** Validates incoming partner JSON payloads with `zod` and returns clear, structured responses (`201`, `200`, `400`, `409`, `500`).
- **Idempotency & Conflict Protection:** Differentiates between exact duplicate retries (`200 OK`, no overwrite) and conflicting payloads for the same order (`409 Conflict`).
- **Canonical Hashing:** Normalizes ISO codes and sorts JSON keys recursively before SHA-256 hashing, ensuring key-order differences never cause false conflicts.
- **Multi-Partner Isolation:** Persists orders under `orders/{partnerId}/{orderId}.json` so different partners never collide.
- **Operational Visibility:** Uses `pino` structured JSON logging with end-to-end `X-Correlation-Id` tracing, plus CloudWatch alarms (API Gateway `5XXError`, Lambda `Errors`) publishing to an SNS topic.
- **Clean Architecture & IaC:** Abstracts storage behind `OrderRepository` (`S3OrderRepository` for AWS, `LocalFileOrderRepository` for local/tests) and defines least-privilege AWS resources via AWS CDK.

## 30-Second Verification
```bash
npm install
npm test      # Runs 22 automated tests (handler, S3 adapter, edge cases & CDK assertions)
npm run dev   # Starts local server at http://localhost:3000/orders
```

## Documentation Map
- `README.md` — Setup instructions, requirements interpretation, assumptions, and next steps.
- `architecture_overview.md` — System diagram, request lifecycle, and production evolution trade-offs.
- `docs/order-intake.feature` — Acceptance criteria in BDD (Gherkin) format; automated directly with Vitest to keep the MVP simple.
- `AI_USAGE.md` — Transparent log of AI tools used, key prompts, and human review/corrections.