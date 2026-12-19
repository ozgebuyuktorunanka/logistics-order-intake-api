import fs from 'fs/promises';
import path from 'path';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { StoredOrder } from '../domain/order';

export interface OrderRepository {
  getOrder(partnerId: string, orderId: string): Promise<StoredOrder | null>;
  saveOrder(order: StoredOrder): Promise<void>;
}

/**
 * Production S3-backed repository.
 * Stores orders under: orders/{partnerId}/{orderId}.json
 */
export class S3OrderRepository implements OrderRepository {
  private readonly client: S3Client;
  private readonly bucketName: string;

  constructor(bucketName: string, client?: S3Client) {
    this.bucketName = bucketName;
    this.client = client ?? new S3Client({});
  }

  private getKey(partnerId: string, orderId: string): string {
    return `orders/${partnerId}/${orderId}.json`;
  }

  async getOrder(partnerId: string, orderId: string): Promise<StoredOrder | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucketName,
          Key: this.getKey(partnerId, orderId),
        })
      );

      if (!response.Body) {
        return null;
      }

      const content = await response.Body.transformToString('utf-8');
      return JSON.parse(content) as StoredOrder;
    } catch (error: unknown) {
      const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw error;
    }
  }

  async saveOrder(order: StoredOrder): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName,
        Key: this.getKey(order.partnerId, order.orderId),
        Body: JSON.stringify(order, null, 2),
        ContentType: 'application/json',
      })
    );
  }
}

/**
 * Local filesystem repository for local development and automated testing
 * without requiring AWS credentials or an S3 bucket.
 */
export class LocalFileOrderRepository implements OrderRepository {
  private readonly baseDir: string;

  constructor(baseDir: string = path.join(process.cwd(), 'local-orders')) {
    this.baseDir = baseDir;
  }

  private getFilePath(partnerId: string, orderId: string): string {
    return path.join(this.baseDir, partnerId, `${orderId}.json`);
  }

  async getOrder(partnerId: string, orderId: string): Promise<StoredOrder | null> {
    const filePath = this.getFilePath(partnerId, orderId);
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(content) as StoredOrder;
    } catch (error: unknown) {
      const err = error as NodeJS.ErrnoException;
      if (err?.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async saveOrder(order: StoredOrder): Promise<void> {
    const filePath = this.getFilePath(order.partnerId, order.orderId);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(order, null, 2), 'utf-8');
  }
}
