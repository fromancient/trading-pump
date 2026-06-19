export declare class HeliusWs {
    start(): void;
    stop(): void;
    getStatus(): {
        connected: boolean;
        stub: boolean;
    };
}
