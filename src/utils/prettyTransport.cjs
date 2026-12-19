'use strict';

/**
 * Local-only pino transport that wraps pino-pretty with a custom message
 * formatter, adding per-event icons and a highlighted event label so local
 * development logs are easy to scan in a terminal.
 *
 * src/utils/logger.ts references this file by absolute path and only when
 * pretty logs are enabled (local / development). Production and test runs
 * never load this module; they keep emitting raw single-line JSON, so the
 * Lambda bundle has no runtime dependency on pino-pretty.
 */

const EVENT_ICONS = {
  REQUEST_RECEIVED: '📥',
  ORDER_VALIDATED: '✅',
  ORDER_PERSISTED: '💾',
  ORDER_DUPLICATE_IDEMPOTENT: '♻️',
  ORDER_CONFLICT_DETECTED: '⚠️',
  ORDER_VALIDATION_FAILED: '❌',
  EMPTY_REQUEST_BODY: '🚫',
  INVALID_JSON: '🚫',
  UNHANDLED_ERROR: '💥',
  LOCAL_SERVER_STARTED: '🚀',
};

const LEVEL_ICONS = {
  10: '🔍', // trace
  20: '🐛', // debug
  30: 'ℹ️', // info
  40: '⚠️', // warn
  50: '❌', // error
  60: '💀', // fatal
};

function resolveIcon(log) {
  if (typeof log.event === 'string') {
    if (log.event.startsWith('TEST_')) return '🧪';
    if (EVENT_ICONS[log.event]) return EVENT_ICONS[log.event];
  }
  return LEVEL_ICONS[log.level] || '•';
}

module.exports = function prettyTransport(options = {}) {
  // Required lazily: this is the single place that touches pino-pretty, and it
  // only ever runs in local/development processes.
  const pretty = require('pino-pretty');

  return pretty({
    ...options,
    messageFormat: (log, messageKey, _levelLabel, { colors }) => {
      const icon = resolveIcon(log);
      const eventTag =
        typeof log.event === 'string'
          ? ` ${colors.gray('[')}${colors.magenta(log.event)}${colors.gray(']')}`
          : '';
      const message = log[messageKey] || '';
      return `${icon}${eventTag}  ${colors.bold(message)}`;
    },
  });
};
