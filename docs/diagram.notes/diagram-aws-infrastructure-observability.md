flowchart LR
    partner["External Partner Client"]

    subgraph cdk["AWS CDK - OrderIntakeStack"]
        api["API Gateway REST API - POST /orders stage v1"]
        lambda["SubmitOrderLambda - Node.js 22.x 256MB 10s"]
        s3["S3 OrdersBucket - AES256 Versioned TLS-only RETAIN"]
        logs["CloudWatch LogGroup - 30-day retention RETAIN"]
        alarmApi["ApiServerErrorAlarm - 5XXError 5m Sum >= 1"]
        alarmLambda["LambdaErrorsAlarm - Errors 5m Sum >= 1"]
        sns["SNS Topic - OrderIntakeAlertsTopic"]
    end

    partner -->|"HTTPS POST /orders"| api
    api -->|"Lambda Proxy Integration"| lambda
    lambda -->|"IAM Least-Privilege Read and Write"| s3
    lambda -->|"pino JSON logs via stdout"| logs
    api -->|"5XXError metric"| alarmApi
    lambda -->|"Errors metric"| alarmLambda
    alarmApi -->|"Alarm alert"| sns
    alarmLambda -->|"Alarm alert"| sns
