import { type BotMode } from "./config.js";
export type BotStatus = "stopped" | "running" | "paused";
export declare function getBotRuntimeState(): {
    status: BotStatus;
    mode: BotMode;
    strategyType: import("./config.js").StrategyType;
    launchesSeen: number;
    entriesAttempted: number;
    openPositions: number;
    walletReconcilePaused: boolean;
    walletReconcileReason: string | null;
    sessionMode: string;
    walletState: "UNKNOWN" | "READY";
    cooldownUntil: number;
    sessionState: string;
    buyAttempted: boolean;
    sessionDone: boolean;
    stopReason: string | null;
    lastEventAt: null;
    walletBalanceSol: null;
    mature: {
        analyses: number;
        edgePasses: number;
        rejects: number;
        subscribed: number;
        scanner: {
            scans: number;
            candidates: number;
            subscribed: number;
            lastScanAt: number;
        } | {
            scans: number;
            migrations: number;
            candidates: number;
            subscribed: number;
        };
        cashbackVerified: boolean;
        paper: import("./strategy/paper_tracker.js").PaperStats;
        quoteConfirmed: {
            paperCandidates: number;
            quoteOkCount: number;
            signalPassCount: number;
            signalRejectCount: number;
            paperBuys: number;
            paperSells: number;
            paperWins: number;
            paperLosses: number;
            paperNetPnlSol: number;
        } | null;
        liveAllowed: boolean;
        jupiter: {
            ok: boolean;
            at: number;
            error: string;
        };
    };
};
export declare function startBot(mode?: BotMode): Promise<void>;
export declare function stopBot(): Promise<void>;
export declare function pauseBot(): void;
export declare function resumeBot(): void;
export declare function getFullStatus(): {
    risk: {
        halted: boolean;
        haltReason: string | null;
        tradesThisHour: number;
        maxTradesPerHour: number;
        dailyPnlSol: number;
        maxDailyLossSol: number;
        consecutiveLosses: number;
        maxConsecutiveLosses: number;
        recentFailedTx: number;
    };
    ws: {
        connected: boolean;
        subscribedTokens: number;
        tradingPaused: boolean;
        tradeStreamAvailable: boolean;
    } | {
        connected: false;
    };
    trackedTokens: number;
    status: BotStatus;
    mode: BotMode;
    strategyType: import("./config.js").StrategyType;
    launchesSeen: number;
    entriesAttempted: number;
    openPositions: number;
    walletReconcilePaused: boolean;
    walletReconcileReason: string | null;
    sessionMode: string;
    walletState: "UNKNOWN" | "READY";
    cooldownUntil: number;
    sessionState: string;
    buyAttempted: boolean;
    sessionDone: boolean;
    stopReason: string | null;
    lastEventAt: null;
    walletBalanceSol: null;
    mature: {
        analyses: number;
        edgePasses: number;
        rejects: number;
        subscribed: number;
        scanner: {
            scans: number;
            candidates: number;
            subscribed: number;
            lastScanAt: number;
        } | {
            scans: number;
            migrations: number;
            candidates: number;
            subscribed: number;
        };
        cashbackVerified: boolean;
        paper: import("./strategy/paper_tracker.js").PaperStats;
        quoteConfirmed: {
            paperCandidates: number;
            quoteOkCount: number;
            signalPassCount: number;
            signalRejectCount: number;
            paperBuys: number;
            paperSells: number;
            paperWins: number;
            paperLosses: number;
            paperNetPnlSol: number;
        } | null;
        liveAllowed: boolean;
        jupiter: {
            ok: boolean;
            at: number;
            error: string;
        };
    };
};
