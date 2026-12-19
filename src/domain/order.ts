import crypto from 'crypto';
import { z } from 'zod';

export const OrderItemSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(64),
  quantity: z.number().int('Quantity must be an integer').positive('Quantity must be greater than 0'),
  unitPrice: z.number().nonnegative('Unit price cannot be negative'),
});

export const ShippingAddressSchema = z.object({
  recipientName: z.string().trim().min(1, 'Recipient name is required').max(120),
  street: z.string().trim().min(1, 'Street is required').max(200),
  city: z.string().trim().min(1, 'City is required').max(100),
  postalCode: z.string().trim().min(1, 'Postal code is required').max(20),
  countryCode: z
    .string()
    .trim()
    .length(2, 'Country code must be a 2-letter ISO code')
    .transform((v) => v.toUpperCase()),
});

export const OrderRequestSchema = z.object({
  orderId: z
    .string()
    .trim()
    .min(1, 'orderId is required')
    .max(100)
    .regex(/^[a-zA-Z0-9_-]+$/, 'orderId may only contain letters, numbers, hyphens, and underscores'),
  partnerId: z
    .string()
    .trim()
    .min(1, 'partnerId is required')
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'partnerId may only contain letters, numbers, hyphens, and underscores'),
  currency: z
    .string()
    .trim()
    .length(3, 'Currency must be a 3-letter ISO code')
    .transform((v) => v.toUpperCase()),
  items: z.array(OrderItemSchema).min(1, 'Order must contain at least one item'),
  shippingAddress: ShippingAddressSchema,
  submittedAt: z.string().datetime({ message: 'submittedAt must be a valid ISO 8601 datetime' }).optional(),
});

export type OrderRequest = z.infer<typeof OrderRequestSchema>;

export interface StoredOrder {
  orderId: string;
  partnerId: string;
  status: 'ACCEPTED';
  receivedAt: string;
  payloadHash: string;
  order: OrderRequest;
}

/**
 * Recursively sorts object keys so semantically identical JSON payloads
 * always produce the exact same SHA-256 hash regardless of key ordering.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function computeOrderHash(order: OrderRequest): string {
  const canonicalJson = JSON.stringify(canonicalize(order));
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}
