import pino from "pino";
export const logger = pino({
    level: process.env.LOG_LEVEL || "info",
    transport: process.env.NODE_ENV === "production"
        ? undefined
        : { target: "pino-pretty", options: { colorize: true } },
});
const ringBuffer = [];
const MAX_LOGS = 500;
export function pushLog(level, msg, data) {
    const entry = { ts: new Date().toISOString(), level, msg, data };
    ringBuffer.push(entry);
    if (ringBuffer.length > MAX_LOGS)
        ringBuffer.shift();
}
export function getRecentLogs(since = 0) {
    return { logs: ringBuffer.slice(since), total: ringBuffer.length };
}
