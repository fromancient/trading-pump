import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  transport:
    process.env.NODE_ENV === "production"
      ? undefined
      : { target: "pino-pretty", options: { colorize: true } },
});

export type LogEntry = {
  ts: string;
  level: string;
  msg: string;
  data?: Record<string, unknown>;
};

const ringBuffer: LogEntry[] = [];
const MAX_LOGS = 500;

export function pushLog(level: string, msg: string, data?: Record<string, unknown>) {
  const entry: LogEntry = { ts: new Date().toISOString(), level, msg, data };
  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_LOGS) ringBuffer.shift();
}

export function getRecentLogs(since = 0): { logs: LogEntry[]; total: number } {
  return { logs: ringBuffer.slice(since), total: ringBuffer.length };
}
