import http from 'http';
import { APIGatewayProxyEvent } from 'aws-lambda';
import { createSubmitOrderHandler } from '../handlers/submitOrder';
import { LocalFileOrderRepository } from '../storage/orderRepository';
import { logger } from '../utils/logger';

const PORT = Number(process.env.PORT) || 3000;
const repository = new LocalFileOrderRepository();
const lambdaHandler = createSubmitOrderHandler(repository);

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/orders') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not Found. Use POST /orders' }));
    return;
  }

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });

  req.on('end', async () => {
    const event = {
      httpMethod: req.method,
      path: req.url,
      headers: req.headers as Record<string, string>,
      body: body || null,
      requestContext: {},
    } as unknown as APIGatewayProxyEvent;

    const result = await lambdaHandler(event);
    res.writeHead(result.statusCode, result.headers as Record<string, string>);
    res.end(result.body);
  });
});

server.listen(PORT, () => {
  logger.info({ event: 'LOCAL_SERVER_STARTED', port: PORT }, `Local Order Intake API listening on http://localhost:${PORT}/orders`);
});
