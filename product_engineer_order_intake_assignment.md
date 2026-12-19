# Product Engineer Take-Home Assignment: Serverless Order Intake API

## Background

A logistics company needs a lightweight API for receiving orders from external partners. Partners submit orders as JSON. The company needs to store accepted orders for downstream processing and give partners clear feedback on whether their submissions were accepted or rejected.

The product owner has described the need as follows:

> We need a simple API where our partners can send orders. Sometimes they send the same order more than once, and we don’t want duplicates.
>
> Orders should be stored so we can process them later.
>
> Partners need to know whether their order was accepted or rejected.
>
> We’d also like to know when something goes wrong.
>
> This is an MVP, so keep it simple, but make sure it can handle real-world scenarios.

These requirements are intentionally incomplete. You are expected to identify ambiguities, make reasonable assumptions, and document your decisions. You may clarify the requirements you consider important, but you should also be comfortable moving forward with explicitly stated assumptions.

## Your Task

Build a small serverless application that:

1. Exposes an HTTP endpoint for submitting orders in JSON format.
2. Validates incoming submissions.
3. Handles repeated submissions of the same order.
4. Persists accepted orders for subsequent processing.
5. Returns meaningful HTTP responses to the submitting partner.
6. Provides basic error handling and operational visibility.

Decide what an order looks like, how duplicates are identified, what happens when a repeated order differs from the original, and how failures should be reported. Explain your choices.

## Technology Stack

Use the following technologies:

- **Runtime:** Node.js with TypeScript
- **Compute:** AWS Lambda
- **API:** Amazon API Gateway
- **Storage:** Amazon S3
- **Infrastructure as Code:** AWS CDK

You may introduce additional AWS services or libraries where there is a clear reason to do so. Keep the implementation focused and avoid unnecessary complexity.

## AI-Assisted Development

Use **GitHub Copilot, Claude Code, or a comparable AI coding assistant** as part of your engineering workflow.

You are encouraged to use AI for requirement interpretation, design exploration, implementation, testing, debugging, and documentation. Review and validate its suggestions rather than accepting them without scrutiny.

Include an `AI_USAGE.md` describing:

- Which AI tools you used.
- Where and how they helped across the development workflow.
- Two or three meaningful prompts and what resulted from them.
- One suggestion or generated result you challenged, corrected, or rejected, and why.
- What you would improve or extend next.

You do not need to provide a full chat transcript. Please do not include secrets or credentials in the repository or AI usage examples.

## What to Submit

Provide a zip file containing:

- TypeScript source code for the Lambda implementation.
- AWS CDK infrastructure definitions.
- Automated tests for core behavior and relevant edge cases.
- A `README.md` with:
  - Setup and local test instructions.
  - Your interpretation of the requirements and key assumptions.
  - Important design choices and trade-offs.
  - Known limitations and what you would improve next.
- The `AI_USAGE.md` described above.

A deployed AWS environment is not required. The solution should be understandable and testable locally without requiring access to an AWS account.

## Notes

- No frontend is required.
- You do not need to implement downstream order processing. Persisting accepted orders (for example, to the local file system) is sufficient.
- Prefer a small, coherent, working solution over a broad but incomplete one.
- Make it clear which behaviors are implemented and which are proposed or deferred.

We are interested in how you turn a loosely defined product need into working software, including the decisions you make and how you use AI to support your engineering work.
