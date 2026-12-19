import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { OrderIntakeStack } from '../infra/orderIntakeStack';
import { logger } from '../src/utils/logger';

// Note: CDK `Match` helpers only work with CDK's own assertions
// (e.g. hasResourceProperties / findResources), not inside vitest `toMatchObject`.

describe('OrderIntakeStack (CDK infrastructure)', () => {
  let template: Template;

  // Synthesizing bundles the Lambda with esbuild, so allow a generous timeout.
  beforeAll(() => {
    logger.info({ event: 'TEST_SETUP_CDK_SYNTH_STARTED', stackName: 'TestOrderIntakeStack' }, 'Synthesizing CDK stack for tests');
    const app = new App();
    const stack = new OrderIntakeStack(app, 'TestOrderIntakeStack');
    template = Template.fromStack(stack);
    logger.info({ event: 'TEST_SETUP_CDK_SYNTH_COMPLETED', stackName: 'TestOrderIntakeStack' }, 'CDK stack synthesized successfully');
  }, 60_000);

  it('creates the orders bucket with server-side encryption enabled', () => {
    // Info log: verify the orders bucket is encrypted and not publicly accessible.
    logger.info({ event: 'TEST_START_BUCKET_ENCRYPTION' }, 'Running: S3 bucket has SSE and public access block');
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          {
            ServerSideEncryptionByDefault: {
              SSEAlgorithm: 'AES256',
            },
          },
        ],
      },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      VersioningConfiguration: {
        Status: 'Enabled',
      },
    });

    // enforceSSL adds a bucket policy that denies non-TLS requests.
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('exposes POST /orders on API Gateway wired to the submit-order Lambda', () => {
    // Info log: verify the POST /orders route and its Lambda proxy wiring.
    logger.info({ event: 'TEST_START_API_GATEWAY_ROUTE' }, 'Running: POST /orders is wired to the submit-order Lambda');
    // REST API + the "orders" resource parented on its root.
    const restApis = Object.keys(template.findResources('AWS::ApiGateway::RestApi'));
    expect(restApis).toHaveLength(1);
    const apiId = restApis[0];

    const ordersResources = template.findResources('AWS::ApiGateway::Resource', {
      Properties: {
        PathPart: 'orders',
        RestApiId: { Ref: apiId },
        ParentId: { 'Fn::GetAtt': [apiId, 'RootResourceId'] },
      },
    });
    const ordersResourceIds = Object.keys(ordersResources);
    expect(ordersResourceIds).toHaveLength(1);

    // Pick the submit-order Lambda by its handler and orders bucket environment variable.
    const lambdas = template.findResources('AWS::Lambda::Function');
    const submitOrderLambdas = Object.entries(lambdas).filter(
      ([, lambda]) =>
        lambda.Properties?.Handler === 'index.handler' &&
        lambda.Properties?.Environment?.Variables?.ORDERS_BUCKET_NAME
    );
    expect(submitOrderLambdas).toHaveLength(1);
    const [lambdaId, submitOrderLambda] = submitOrderLambdas[0];

    expect(submitOrderLambda.Properties.Runtime).toBe('nodejs22.x');
    expect(submitOrderLambda.Properties.Handler).toBe('index.handler');

    // The handler is pointed at the orders bucket and logs raw JSON in AWS.
    const buckets = template.findResources('AWS::S3::Bucket');
    const bucketIds = Object.keys(buckets);
    expect(bucketIds).toHaveLength(1);

    const envVariables = submitOrderLambda.Properties.Environment.Variables;
    expect(envVariables.NODE_ENV).toBe('production');
    expect(envVariables.ORDERS_BUCKET_NAME).toEqual({ Ref: bucketIds[0] });

    // POST method on the "orders" resource using a Lambda proxy integration.
    const methods = template.findResources('AWS::ApiGateway::Method', {
      Properties: {
        HttpMethod: 'POST',
        RestApiId: { Ref: apiId },
        ResourceId: { Ref: ordersResourceIds[0] },
        AuthorizationType: 'NONE',
        Integration: {
          Type: 'AWS_PROXY',
          IntegrationHttpMethod: 'POST',
        },
      },
    });
    const methodIds = Object.keys(methods);
    expect(methodIds).toHaveLength(1);

    // ...and the integration URI points at the submit-order Lambda's ARN.
    const integrationUri = JSON.stringify(methods[methodIds[0]].Properties.Integration.Uri);
    expect(integrationUri).toContain(lambdaId);
    expect(integrationUri).toContain('arn:');
    expect(integrationUri).toContain('/invocations');
  });

  it('grants the order handler read/write access to the orders bucket', () => {
    // Info log: verify least-privilege S3 permissions on the handler role.
    logger.info({ event: 'TEST_START_IAM_BUCKET_ACCESS' }, 'Running: IAM policy grants read/write to orders bucket');
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith([
              's3:GetObject*',
              's3:GetBucket*',
              's3:List*',
              's3:DeleteObject*',
              's3:PutObject',
              's3:Abort*',
            ]),
            Effect: 'Allow',
            Resource: Match.anyValue(),
          }),
        ]),
      },
    });
  });

  it('creates CloudWatch alarms for API 5xx errors and Lambda errors wired to the alerts SNS topic', () => {
    // Info log: verify the operational alarms and their SNS alarm action.
    logger.info({ event: 'TEST_START_CLOUDWATCH_ALARMS' }, 'Running: CloudWatch alarms exist for API 5xx and Lambda errors');
    const topics = template.findResources('AWS::SNS::Topic');
    const topicLogicalIds = Object.keys(topics);
    expect(topicLogicalIds).toHaveLength(1);

    const alarms = Object.values(template.findResources('AWS::CloudWatch::Alarm')).map(
      (alarm) => alarm.Properties
    );
    expect(alarms).toHaveLength(2);
    expect(
      alarms.some((props) => props.MetricName === '5XXError' && props.Namespace === 'AWS/ApiGateway')
    ).toBe(true);
    expect(
      alarms.some((props) => props.MetricName === 'Errors' && props.Namespace === 'AWS/Lambda')
    ).toBe(true);

    for (const props of alarms) {
      expect(props.Threshold).toBe(1);
      expect(props.ComparisonOperator).toBe('GreaterThanOrEqualToThreshold');
      expect(props.TreatMissingData).toBe('notBreaching');
      expect(JSON.stringify(props.AlarmActions)).toContain(topicLogicalIds[0]);
    }
  });
});
