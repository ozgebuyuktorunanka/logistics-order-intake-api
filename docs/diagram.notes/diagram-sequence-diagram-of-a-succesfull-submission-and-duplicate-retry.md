
sequenceDiagram
    participant Partner
    participant APIGW as API Gateway
    participant Handler as Lambda Handler
    participant Service as OrderService
    participant Repo as OrderRepository
    participant S3 as S3 OrdersBucket
    participant CW as CloudWatch Logs

    Partner->>APIGW: POST /orders (new order JSON)
    APIGW->>Handler: Invoke Lambda proxy event
    Note over Handler: Resolve correlationId from header or requestId or UUID
    Handler->>CW: REQUEST_RECEIVED (info)
    Handler->>Service: submitOrder(parsedBody, log)
    Service->>CW: ORDER_VALIDATED (info)
    Service->>Repo: getOrder(partnerId, orderId)
    Repo->>S3: GetObject orders/partnerId/orderId.json
    S3-->>Repo: 404 NoSuchKey
    Repo-->>Service: null
    Service->>Repo: saveOrder(storedOrder)
    Repo->>S3: PutObject orders/partnerId/orderId.json
    S3-->>Repo: 200 OK
    Service->>CW: ORDER_PERSISTED (info)
    Service-->>Handler: CREATED
    Handler-->>APIGW: 201 Created with X-Correlation-Id
    APIGW-->>Partner: 201 ACCEPTED duplicate false

    Partner->>APIGW: POST /orders (retry same orderId)
    APIGW->>Handler: Invoke Lambda proxy event
    Handler->>CW: REQUEST_RECEIVED (info)
    Handler->>Service: submitOrder(parsedBody, log)
    Service->>CW: ORDER_VALIDATED (info)
    Service->>Repo: getOrder(partnerId, orderId)
    Repo->>S3: GetObject orders/partnerId/orderId.json
    S3-->>Repo: StoredOrder JSON
    Repo-->>Service: existing StoredOrder

    alt Identical payloadHash
        Note over Service: Do not overwrite existing S3 object
        Service->>CW: ORDER_DUPLICATE_IDEMPOTENT (info)
        Service-->>Handler: DUPLICATE_ACCEPTED
        Handler-->>APIGW: 200 OK with X-Correlation-Id
        APIGW-->>Partner: 200 ACCEPTED duplicate true
    else Different payloadHash
        Service->>CW: ORDER_CONFLICT_DETECTED (warn)
        Service-->>Handler: CONFLICT
        Handler-->>APIGW: 409 Conflict with X-Correlation-Id
        APIGW-->>Partner: 409 REJECTED ORDER_CONFLICT
    end
