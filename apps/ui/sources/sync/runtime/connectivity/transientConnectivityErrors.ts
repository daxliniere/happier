import { isTerminalAuthError } from './authErrors';

export class RetryableServerResponseError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.name = 'RetryableServerResponseError';
        this.status = status;
    }
}

// Runtime-specific text of the TypeError fetch rejects with when no response arrives.
const FETCH_REJECTION_MESSAGE = /failed to fetch|network request failed|load failed|fetch failed|networkerror when attempting to fetch/i;

/** Whether fetch itself rejected, so no HTTP response was received on any supported runtime. */
export function isFetchRejectionError(error: unknown): boolean {
    return error instanceof TypeError && FETCH_REJECTION_MESSAGE.test(error.message);
}

export function isTransientConnectivityError(error: unknown): boolean {
    if (isTerminalAuthError(error)) {
        return false;
    }
    if (!(error instanceof Error)) {
        return false;
    }
    if (error instanceof RetryableServerResponseError || isFetchRejectionError(error)) {
        return true;
    }
    if (
        error.name === 'ServerFetchConnectivityTimeoutError'
        || error.name === 'ServerFetchAbortedForServerSwitchError'
        || error.name === 'ServerFetchWriteTimeoutError'
        || error.name === 'ServerFetchReadTimeoutError'
        || error.name === 'ServerFetchReadSupersededError'
    ) {
        return true;
    }
    const message = error.message.trim().toLowerCase();
    return message === 'failed to fetch'
        || message === 'socket connect timeout'
        || message.includes('connect_error');
}
