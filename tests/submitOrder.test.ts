import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { createSubmitOrderHandler } from '../src/handlers/submitOrder';
import { LocalFileOrderRepository, OrderRepository } from '../src/storage/orderRepository';

function buildEvent(body: string | null, headers: Record<string, string> = {}): APIGatewayProxyEvent {
  return {
    httpMethod: 'POST',
    path: '/orders',
    headers,
    body,
    requestContext: { requestId: 'test-req-id' },
  } as unknown as APIGatewayProxyEvent;
}

const validOrder = {
  orderId: 'ORD-1001',
  partnerId: 'PARTNER-A',
  currency: 'USD',
  items: [
    { sku: 'SKU-001', quantity: 2, unitPrice: 19.99 },
    { sku: 'SKU-002', quantity: 1, unitPrice: 49.5 },
  ],
  shippingAddress: {
    recipientName: 'Jane Doe',
    street: '123 Logistics Way',
    city: 'Berlin',
    postalCode: '10115',
    countryCode: 'DE',
  },
  submittedAt: '2026-01-15T10:30:00Z',
};

describe('Order Intake Lambda Handler', () => {
  let tempDir: string;
  let repository: LocalFileOrderRepository;
  let handler: ReturnType<typeof createSubmitOrderHandler>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'order-intake-test-'));
    repository = new LocalFileOrderRepository(tempDir);
    handler = createSubmitOrderHandler(repository);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('accepts a valid new order, persists it, and returns 201 Created', async () => {
    const res = await handler(buildEvent(JSON.stringify(validOrder)));
    const body = JSON.parse(res.body);

    expect(res.statusCode).toBe(201);
    expect(body.status).toBe('ACCEPTED');
    expect(body.duplicate).toBe(false);
    expect(body.orderId).toBe('ORD-1001');
    expect(body.partnerId).toBe('PARTNER-A');
    expect(res.headers?.['X-Correlation-Id']).toBeDefined();

    // Verify persistence
    const saved = await repository.getOrder('PARTNER-A', 'ORD-1001');
    expect(saved).not.toBeNull();
    expect(saved?.order.items).toHaveLength(2);
  });

  it('handles exact duplicate submission idempotently and returns 200 OK', async () => {
    const first = await handler(buildEvent(JSON.stringify(validOrder)));
    expect(first.statusCode).toBe(201);

    const second = await handler(buildEvent(JSON.stringify(validOrder)));
    const secondBody = JSON.parse(second.body);

    expect(second.statusCode).toBe(200);
    expect(secondBody.status).toBe('ACCEPTED');
    expect(secondBody.duplicate).toBe(true);
    expect(secondBody.receivedAt).toBe(JSON.parse(first.body).receivedAt);
  });

  it('treats identical payloads with different JSON key order as idempotent duplicates (200 OK)', async () => {
    await handler(buildEvent(JSON.stringify(validOrder)));

    const reorderedOrder = {
      shippingAddress: {
        countryCode: 'de', // lowercase normalized to DE
        postalCode: '10115',
        city: 'Berlin',
        street: '123 Logistics Way',
        recipientName: 'Jane Doe',
      },
      items: [
        { unitPrice: 19.99, quantity: 2, sku: 'SKU-001' },
        { unitPrice: 49.5, quantity: 1, sku: 'SKU-002' },
      ],
      currency: 'usd', // lowercase normalized to USD
      partnerId: 'PARTNER-A',
      orderId: 'ORD-1001',
      submittedAt: '2026-01-15T10:30:00Z',
    };

    const res = await handler(buildEvent(JSON.stringify(reorderedOrder)));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).duplicate).toBe(true);
  });

  it('rejects duplicate orderId with different payload and returns 409 Conflict', async () => {
    await handler(buildEvent(JSON.stringify(validOrder)));

    const modifiedOrder = {
      ...validOrder,
      items: [{ sku: 'SKU-001', quantity: 99, unitPrice: 19.99 }],
    };

    const res = await handler(buildEvent(JSON.stringify(modifiedOrder)));
    const body = JSON.parse(res.body);

    expect(res.statusCode).toBe(409);
    expect(body.status).toBe('REJECTED');
    expect(body.errorCode).toBe('ORDER_CONFLICT');
  });

  it('isolates orderIds across different partners (201 Created)', async () => {
    const first = await handler(buildEvent(JSON.stringify(validOrder)));
    expect(first.statusCode).toBe(201);

    const otherPartnerOrder = { ...validOrder, partnerId: 'PARTNER-B' };
    const second = await handler(buildEvent(JSON.stringify(otherPartnerOrder)));
    expect(second.statusCode).toBe(201);
  });

  it('returns 400 Bad Request when body is missing', async () => {
    const res = await handler(buildEvent(null));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).errorCode).toBe('EMPTY_BODY');
  });

  it('returns 400 Bad Request for malformed JSON', async () => {
    const res = await handler(buildEvent('{ "orderId": "ORD-1" '));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).errorCode).toBe('INVALID_JSON');
  });

  it('returns 400 Bad Request with field-level details for schema violations', async () => {
    const invalidOrder = {
      orderId: '',
      partnerId: 'PARTNER-A',
      currency: 'EURO',
      items: [{ sku: 'SKU-1', quantity: -3, unitPrice: 10 }],
      shippingAddress: {
        recipientName: 'Jane',
        street: '123 St',
        city: 'Berlin',
        postalCode: '10115',
        countryCode: 'DEU',
      },
    };

    const res = await handler(buildEvent(JSON.stringify(invalidOrder)));
    const body = JSON.parse(res.body);

    expect(res.statusCode).toBe(400);
    expect(body.errorCode).toBe('VALIDATION_ERROR');
    expect(Array.isArray(body.details)).toBe(true);
    expect(body.details.length).toBeGreaterThanOrEqual(4);
  });

  it('propagates incoming x-correlation-id header for operational tracing', async () => {
    const res = await handler(
      buildEvent(JSON.stringify(validOrder), { 'x-correlation-id': 'partner-trace-999' })
    );
    expect(res.headers?.['X-Correlation-Id']).toBe('partner-trace-999');
    expect(JSON.parse(res.body).correlationId).toBe('partner-trace-999');
  });

  it('returns 500 Internal Server Error without leaking internals when storage fails', async () => {
    const failingRepo: OrderRepository = {
      getOrder: async () => {
        throw new Error('Simulated S3 connection timeout');
      },
      saveOrder: async () => {
        throw new Error('Simulated S3 write failure');
      },
    };

    const failingHandler = createSubmitOrderHandler(failingRepo);
    const res = await failingHandler(buildEvent(JSON.stringify(validOrder)));
    const body = JSON.parse(res.body);

    expect(res.statusCode).toBe(500);
    expect(body.errorCode).toBe('INTERNAL_SERVER_ERROR');
    expect(body.message).not.toContain('Simulated S3');
    expect(body.correlationId).toBeDefined();
  });

  // --- Security & QA Edge-Case Tests ---

  it('blocks path traversal attempts in orderId and partnerId (400 Bad Request)', async () => {
    const maliciousOrder = {
      ...validOrder,
      orderId: '../../etc/passwd',
      partnerId: '../PARTNER-B',
    };

    const res = await handler(buildEvent(JSON.stringify(maliciousOrder)));
    const body = JSON.parse(res.body);

    expect(res.statusCode).toBe(400);
    expect(body.errorCode).toBe('VALIDATION_ERROR');
    expect(body.details.some((d: { field: string }) => d.field === 'orderId')).toBe(true);
    expect(body.details.some((d: { field: string }) => d.field === 'partnerId')).toBe(true);
  });

  it('rejects empty items array, fractional/zero quantities, and whitespace-only strings', async () => {
    const emptyItemsRes = await handler(
      buildEvent(JSON.stringify({ ...validOrder, items: [] }))
    );
    expect(emptyItemsRes.statusCode).toBe(400);

    const boundaryItemsRes = await handler(
      buildEvent(
        JSON.stringify({
          ...validOrder,
          items: [
            { sku: '   ', quantity: 1.5, unitPrice: 10 },
            { sku: 'SKU-2', quantity: 0, unitPrice: -0.01 },
          ],
        })
      )
    );
    const body = JSON.parse(boundaryItemsRes.body);
    expect(boundaryItemsRes.statusCode).toBe(400);
    expect(body.errorCode).toBe('VALIDATION_ERROR');
    expect(body.details.length).toBeGreaterThanOrEqual(4);
  });

  it('normalizes surrounding whitespace so padded retries remain idempotent (200 OK)', async () => {
    const first = await handler(buildEvent(JSON.stringify(validOrder)));
    expect(first.statusCode).toBe(201);

    const paddedRetry = {
      ...validOrder,
      orderId: '  ORD-1001  ',
      partnerId: '  PARTNER-A  ',
      currency: ' usd ',
    };

    const second = await handler(buildEvent(JSON.stringify(paddedRetry)));
    const body = JSON.parse(second.body);

    expect(second.statusCode).toBe(200);
    expect(body.duplicate).toBe(true);
    expect(body.orderId).toBe('ORD-1001');
  });

  it('strips unexpected fields from persisted payload and rejects invalid ISO timestamps', async () => {
    const invalidDateRes = await handler(
      buildEvent(JSON.stringify({ ...validOrder, submittedAt: '2026-99-99' }))
    );
    expect(invalidDateRes.statusCode).toBe(400);

    const pollutedPayload = {
      ...validOrder,
      orderId: 'ORD-STRIP-01',
      status: 'SHIPPED',
      internalOverride: true,
    };

    const res = await handler(buildEvent(JSON.stringify(pollutedPayload)));
    expect(res.statusCode).toBe(201);

    const saved = await repository.getOrder('PARTNER-A', 'ORD-STRIP-01');
    expect(saved).not.toBeNull();
    expect((saved?.order as Record<string, unknown>).internalOverride).toBeUndefined();
    expect((saved?.order as Record<string, unknown>).status).toBeUndefined();
  });
});
