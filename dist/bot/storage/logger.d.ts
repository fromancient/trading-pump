import pino from "pino";
export declare const logger: pino.Logger<never, boolean>;
export type LogEntry = {
    ts: string;
    level: string;
    msg: string;
    data?: Record<string, unknown>;
};
export declare function pushLog(level: string, msg: string, data?: Record<string, unknown>): void;
export declare function getRecentLogs(since?: number): {
    logs: LogEntry[];
    total: number;
};
