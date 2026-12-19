flowchart TD
    partner["Partner Client - POST /orders"] -->|"HTTPS JSON"| apigw["API Gateway REST API - stage v1"]
    apigw -->|"Lambda Proxy"| corr["Resolve correlationId and init pino child logger"]
    corr --> logReq["Log REQUEST_RECEIVED - info"]
    logReq --> chkBody{"Request body present?"}

    chkBody -->|"No"| logEmpty["Log EMPTY_REQUEST_BODY - warn"]
    logEmpty --> res400Empty["HTTP 400 - EMPTY_BODY"]

    chkBody -->|"Yes"| parseJson{"Valid JSON?"}
    parseJson -->|"No"| logJson["Log INVALID_JSON - warn"]
    logJson --> res400Json["HTTP 400 - INVALID_JSON"]

    parseJson -->|"Yes"| zodVal{"Zod OrderRequestSchema valid?"}
    zodVal -->|"No"| logValFail["Log ORDER_VALIDATION_FAILED - warn"]
    logValFail --> res400Val["HTTP 400 - VALIDATION_ERROR with details"]

    zodVal -->|"Yes"| hash["Normalize and compute canonical SHA-256 hash"]
    hash --> logValOk["Log ORDER_VALIDATED - info"]
    logValOk --> repoGet["repository.getOrder by partnerId and orderId"]

    repoGet -->|"Found"| chkHash{"payloadHash matches existing?"}
    repoGet -->|"Not Found"| repoSave["Build StoredOrder and repository.saveOrder"]
    repoGet -->|"Unexpected Error"| errCatch["Catch unexpected service or repository error"]

    chkHash -->|"Yes"| logDup["Log ORDER_DUPLICATE_IDEMPOTENT - info"]
    logDup --> res200["HTTP 200 - ACCEPTED duplicate true"]

    chkHash -->|"No"| logConf["Log ORDER_CONFLICT_DETECTED - warn"]
    logConf --> res409["HTTP 409 - ORDER_CONFLICT"]

    repoSave -->|"Saved"| logSave["Log ORDER_PERSISTED - info"]
    repoSave -->|"Unexpected Error"| errCatch
    logSave --> res201["HTTP 201 - ACCEPTED duplicate false"]

    errCatch --> logErr["Log UNHANDLED_ERROR - error"]
    logErr --> res500["HTTP 500 - INTERNAL_SERVER_ERROR"]

    res201 --> echoHdr["Return JSON response with X-Correlation-Id"]
    res200 --> echoHdr
    res400Empty --> echoHdr
    res400Json --> echoHdr
    res400Val --> echoHdr
    res409 --> echoHdr
    res500 --> echoHdr
