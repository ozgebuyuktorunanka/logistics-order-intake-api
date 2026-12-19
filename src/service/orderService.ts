import { Logger } from 'pino';
import {
  OrderRequestSchema,
  StoredOrder,
  computeOrderHash,
} from '../domain/order';
import { OrderRepository } from '../storage/orderRepository';

export type OrderIntakeResult =
  | { outcome: 'CREATED'; order: StoredOrder }
  | { outcome: 'DUPLICATE_ACCEPTED'; order: StoredOrder }
  | { outcome: 'CONFLICT'; orderId: string; partnerId: string; message: string }
  | { outcome: 'VALIDATION_ERROR'; errors: Array<{ field: string; message: string }> };

export class OrderService {
  constructor(private readonly repository: OrderRepository) {}

  async submitOrder(rawInput: unknown, log: Logger): Promise<OrderIntakeResult> {
    const parsed = OrderRequestSchema.safeParse(rawInput);

    if (!parsed.success) {
      const errors = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'body',
        message: issue.message,
      }));

      log.warn({ event: 'ORDER_VALIDATION_FAILED', errors }, 'Order payload failed schema validation');
      return { outcome: 'VALIDATION_ERROR', errors };
    }

    const orderRequest = parsed.data;
    const { partnerId, orderId } = orderRequest;
    const incomingHash = computeOrderHash(orderRequest);

    log.info({ event: 'ORDER_VALIDATED', partnerId, orderId }, 'Order payload passed schema validation');

    const existing = await this.repository.getOrder(partnerId, orderId);

    if (existing) {
      if (existing.payloadHash === incomingHash) {
        log.info(
          { event: 'ORDER_DUPLICATE_IDEMPOTENT', partnerId, orderId },
          'Exact duplicate detected — returning idempotent success'
        );
        return { outcome: 'DUPLICATE_ACCEPTED', order: existing };
      }

      log.warn(
        {
          event: 'ORDER_CONFLICT_DETECTED',
          partnerId,
          orderId,
          existingHash: existing.payloadHash,
          incomingHash,
        },
        'Conflicting payload received for an existing order — returning 409 Conflict'
      );

      return {
        outcome: 'CONFLICT',
        orderId,
        partnerId,
        message: `Order '${orderId}' for partner '${partnerId}' already exists with different content.`,
      };
    }

    const storedOrder: StoredOrder = {
      orderId,
      partnerId,
      status: 'ACCEPTED',
      receivedAt: new Date().toISOString(),
      payloadHash: incomingHash,
      order: orderRequest,
    };

    await this.repository.saveOrder(storedOrder);

    log.info(
      { event: 'ORDER_PERSISTED', partnerId, orderId, receivedAt: storedOrder.receivedAt },
      'Order accepted and persisted successfully'
    );

    return { outcome: 'CREATED', order: storedOrder };
  }
}
