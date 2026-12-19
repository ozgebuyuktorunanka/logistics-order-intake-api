import path from 'path';
import pino from 'pino';

const nodeEnv = process.env.NODE_ENV || 'local';

/**
 * Human-friendly colored logs are only enabled for local development.
 * Production (and test runs) keep raw single-line JSON so CloudWatch Logs
 * Insights and any log pipeline can parse the fields without extra work.
 * Set LOG_PRETTY=false to force raw JSON locally, or LOG_PRETTY=true to opt in.
 * Pretty output adds level colors and per-event icons from prettyTransport.cjs;
 * none of that touches the structured JSON emitted in production or tests.
 */
const usePrettyLogs =
  process.env.LOG_PRETTY === 'true' ||
  (process.env.LOG_PRETTY !== 'false' && (nodeEnv === 'local' || nodeEnv === 'development'));

export const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: {
    service: 'order-intake-api',
    env: nodeEnv,
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  ...(usePrettyLogs
    ? {
        transport: {
          // Wrapped in a local-only module so the pretty formatter can use a
          // function (per-event icons) while production/test keep raw JSON.
          target: path.join(__dirname, 'prettyTransport.cjs'),
          options: {
            colorize: true,
            levelFirst: true,
            translateTime: 'SYS:HH:MM:ss.l',
            // Constant base fields and the event label (already rendered in the
            // pretty message) are hidden from pretty output only; JSON keeps them.
            ignore: 'service,env,event',
            customColors: 'info:cyan,warn:yellow,error:red',
            useOnlyCustomProps: false,
          },
        },
      }
    : {}),
});

export function createRequestLogger(correlationId: string) {
  return logger.child({ correlationId });
}
