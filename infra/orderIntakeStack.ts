import path from 'path';
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as logs from 'aws-cdk-lib/aws-logs';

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

    // Lambda function handling POST /orders
    const submitOrderLambda = new lambdaNodejs.NodejsFunction(this, 'SubmitOrderLambda', {
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(__dirname, '../src/handlers/submitOrder.ts'),
      handler: 'handler',
      timeout: cdk.Duration.seconds(10),
      memorySize: 256,
      logRetention: logs.RetentionDays.ONE_MONTH,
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

    new cdk.CfnOutput(this, 'OrdersApiEndpoint', {
      value: `${api.url}orders`,
      description: 'POST endpoint for submitting partner orders',
    });

    new cdk.CfnOutput(this, 'OrdersBucketName', {
      value: ordersBucket.bucketName,
      description: 'S3 bucket storing accepted orders',
    });
  }
}
