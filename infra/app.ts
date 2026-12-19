#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { OrderIntakeStack } from './orderIntakeStack';

const app = new cdk.App();

new OrderIntakeStack(app, 'OrderIntakeStack', {
  description: 'Serverless Order Intake API (API Gateway + Lambda + S3)',
});
