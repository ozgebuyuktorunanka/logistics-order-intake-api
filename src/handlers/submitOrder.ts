import crypto from 'crypto';
import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { OrderService } from '../service/orderService';
import {
  LocalFileOrderRepository,
  OrderRepository,
  S3OrderRepository,
} from '../storage/orderRepository';
import { createRequestLogger } from '../utils/logger';

function buildResponse(
  statusCode: number,
  body: Record<string, unknown>,
  correlationId: string
): APIGatewayProxyResult {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'X-Correlation-Id': correlationId,
    },
    body: JSON.stringify(body),
  };
}

export function createSubmitOrderHandler(repository: OrderRepository) {
  const service = new OrderService(repository);

  return async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const headerCorrelationId =
      event.headers?.['x-correlation-id'] || event.headers?.['X-Correlation-Id'];
    const correlationId =
      headerCorrelationId || event.requestContext?.requestId || crypto.randomUUID();

    const log = createRequestLogger(correlationId);
    log.info(
      {
        event: 'REQUEST_RECEIVED',
        httpMethod: event.httpMethod,
        path: event.path,
      },
      'Order intake request received'
    );

    if (!event.body) {
      log.warn({ event: 'EMPTY_REQUEST_BODY' }, 'Request rejected: request body is missing');
      return buildResponse(
        400,
        {
          status: 'REJECTED',
          errorCode: 'EMPTY_BODY',
          message: 'Request body is required and must be valid JSON.',
          correlationId,
        },
        correlationId
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(event.body);
    } catch {
      log.warn({ event: 'INVALID_JSON' }, 'Request rejected: malformed JSON body');
      return buildResponse(
        400,
        {
          status: 'REJECTED',
          errorCode: 'INVALID_JSON',
          message: 'Request body must be valid JSON.',
          correlationId,
        },
        correlationId
      );
    }

    try {
      const result = await service.submitOrder(parsedBody, log);

      switch (result.outcome) {
        case 'CREATED':
          return buildResponse(
            201,
            {
              status: 'ACCEPTED',
              duplicate: false,
              orderId: result.order.orderId,
              partnerId: result.order.partnerId,
              receivedAt: result.order.receivedAt,
              correlationId,
            },
            correlationId
          );

        case 'DUPLICATE_ACCEPTED':
          return buildResponse(
            200,
            {
              status: 'ACCEPTED',
              duplicate: true,
              message: 'Order was already received previously with identical payload.',
              orderId: result.order.orderId,
              partnerId: result.order.partnerId,
              receivedAt: result.order.receivedAt,
              correlationId,
            },
            correlationId
          );

        case 'CONFLICT':
          return buildResponse(
            409,
            {
              status: 'REJECTED',
              errorCode: 'ORDER_CONFLICT',
              message: result.message,
              orderId: result.orderId,
              partnerId: result.partnerId,
              correlationId,
            },
            correlationId
          );

        case 'VALIDATION_ERROR':
          return buildResponse(
            400,
            {
              status: 'REJECTED',
              errorCode: 'VALIDATION_ERROR',
              message: 'Order payload failed validation.',
              details: result.errors,
              correlationId,
            },
            correlationId
          );
      }
    } catch (error: unknown) {
      log.error(
        {
          event: 'UNHANDLED_ERROR',
          err: error instanceof Error ? { name: error.name, message: error.message } : error,
        },
        'Unexpected error while processing order — returning sanitized 500 response'
      );

      return buildResponse(
        500,
        {
          status: 'ERROR',
          errorCode: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected error occurred while processing your order. Please retry or contact support.',
          correlationId,
        },
        correlationId
      );
    }
  };
}

// Default Lambda entrypoint
const defaultRepository: OrderRepository = process.env.ORDERS_BUCKET_NAME
  ? new S3OrderRepository(process.env.ORDERS_BUCKET_NAME)
  : new LocalFileOrderRepository();

export const handler = createSubmitOrderHandler(defaultRepository);
