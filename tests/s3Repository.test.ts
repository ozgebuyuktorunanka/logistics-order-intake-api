import { describe, expect, it, vi } from 'vitest';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { S3OrderRepository } from '../src/storage/orderRepository';
import { StoredOrder } from '../src/domain/order';

function createRepository(send: ReturnType<typeof vi.fn>) {
  // The repository accepts an injected S3Client, so a fake `send` keeps these
  // tests fast and hermetic without any AWS credentials or network access.
  const client = { send } as unknown as S3Client;
  return new S3OrderRepository('test-orders-bucket', client);
}

const storedOrder: StoredOrder = {
  orderId: 'ORD-1001',
  partnerId: 'PARTNER-A',
  status: 'ACCEPTED',
  receivedAt: '2026-01-15T10:30:00.000Z',
  payloadHash: 'abc123',
  order: {
    orderId: 'ORD-1001',
    partnerId: 'PARTNER-A',
    currency: 'USD',
    items: [{ sku: 'SKU-001', quantity: 2, unitPrice: 19.99 }],
    shippingAddress: {
      recipientName: 'Jane Doe',
      street: '123 Logistics Way',
      city: 'Berlin',
      postalCode: '10115',
      countryCode: 'DE',
    },
  },
};

describe('S3OrderRepository', () => {
  it('writes orders to orders/{partnerId}/{orderId}.json as JSON', async () => {
    const send = vi.fn().mockResolvedValue({});
    const repository = createRepository(send);

    await repository.saveOrder(storedOrder);

    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0][0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input.Bucket).toBe('test-orders-bucket');
    expect(command.input.Key).toBe('orders/PARTNER-A/ORD-1001.json');
    expect(command.input.ContentType).toBe('application/json');
    expect(JSON.parse(command.input.Body as string)).toEqual(storedOrder);
  });

  it('reads and parses an existing order stored under the expected key', async () => {
    const send = vi.fn().mockResolvedValue({
      Body: { transformToString: async () => JSON.stringify(storedOrder) },
    });
    const repository = createRepository(send);

    const result = await repository.getOrder('PARTNER-A', 'ORD-1001');

    expect(send).toHaveBeenCalledTimes(1);
    const command = send.mock.calls[0][0] as GetObjectCommand;
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input.Bucket).toBe('test-orders-bucket');
    expect(command.input.Key).toBe('orders/PARTNER-A/ORD-1001.json');
    expect(result).toEqual(storedOrder);
  });

  it('returns null when the order does not exist (NoSuchKey or HTTP 404)', async () => {
    const noSuchKey = Object.assign(new Error('The specified key does not exist.'), {
      name: 'NoSuchKey',
    });
    await expect(createRepository(vi.fn().mockRejectedValue(noSuchKey)).getOrder('PARTNER-A', 'MISSING')).resolves.toBeNull();

    const notFound = Object.assign(new Error('Not Found'), {
      name: 'NotFound',
      $metadata: { httpStatusCode: 404 },
    });
    await expect(createRepository(vi.fn().mockRejectedValue(notFound)).getOrder('PARTNER-A', 'MISSING')).resolves.toBeNull();
  });

  it('rethrows unexpected S3 failures so the handler can sanitize them into a 500', async () => {
    const accessDenied = Object.assign(new Error('Access Denied'), { name: 'AccessDenied' });
    const send = vi.fn().mockRejectedValue(accessDenied);

    await expect(createRepository(send).getOrder('PARTNER-A', 'ORD-1001')).rejects.toThrow('Access Denied');
  });
});
