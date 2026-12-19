import path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as sns from 'aws-cdk-lib/aws-sns';

export class OrderIntakeStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // S3 bucket to persist accepted orders for downstream processing
    const ordersBucket = new s3.Bucket(this, 'OrdersBucket', {
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Dedicated log group with explicit retention (replaces the deprecated logRetention helper).
    const submitOrderLogGroup = new logs.LogGroup(this, 'SubmitOrderLogs', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Lambda function handling POST /orders
    const submitOrderLambda = new lambdaNodejs.NodejsFunction(this, 'SubmitOrderLambda', {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.join(__dirname, '../src/handlers/submitOrder.ts'),
      handler: 'handler',
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logGroup: submitOrderLogGroup,
      environment: {
        ORDERS_BUCKET_NAME: ordersBucket.bucketName,
        LOG_LEVEL: 'info',
        NODE_ENV: 'production',
      },
      bundling: {
        minify: true,
        sourceMap: true,
      },
    });

    ordersBucket.grantReadWrite(submitOrderLambda);

    // API Gateway REST API
    const api = new apigateway.RestApi(this, 'OrderIntakeApi', {
      restApiName: 'Serverless Order Intake API',
      description: 'Receives and validates partner orders.',
      deployOptions: {
        stageName: 'v1',
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        metricsEnabled: true,
      },
    });

    const ordersResource = api.root.addResource('orders');
    ordersResource.addMethod('POST', new apigateway.LambdaIntegration(submitOrderLambda));

    // Operational alerting: publish 5xx / Lambda error alarms to an SNS topic.
    const alertsTopic = new sns.Topic(this, 'OrderIntakeAlertsTopic', {
      displayName: 'Serverless Order Intake API Alerts',
    });

    const apiServerErrorAlarm = new cloudwatch.Alarm(this, 'ApiServerErrorAlarm', {
      alarmDescription: 'POST /orders returned one or more 5xx responses within a 5-minute window',
      metric: api.metricServerError({
        period: cdk.Duration.minutes(5),
        statistic: cloudwatch.Stats.SUM,
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    apiServerErrorAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));

    const lambdaErrorsAlarm = new cloudwatch.Alarm(this, 'LambdaErrorsAlarm', {
      alarmDescription: 'The submit-order Lambda recorded one or more errors within a 5-minute window',
      metric: submitOrderLambda.metricErrors({
        period: cdk.Duration.minutes(5),
        statistic: cloudwatch.Stats.SUM,
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    lambdaErrorsAlarm.addAlarmAction(new cloudwatchActions.SnsAction(alertsTopic));

    new cdk.CfnOutput(this, 'OrdersApiEndpoint', {
      value: `${api.url}orders`,
      description: 'POST endpoint for submitting partner orders',
    });

    new cdk.CfnOutput(this, 'AlertsTopicArn', {
      value: alertsTopic.topicArn,
      description: 'SNS topic receiving CloudWatch alarm notifications',
    });

    new cdk.CfnOutput(this, 'OrdersBucketName', {
      value: ordersBucket.bucketName,
      description: 'S3 bucket storing accepted orders',
    });
  }
}
