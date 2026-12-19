export type AcpPromptSubmissionPhase =
  | 'rejected_before_effect'
  | 'effect_may_have_occurred';

export class AcpPromptSubmissionPhaseError extends Error {
  readonly phase: AcpPromptSubmissionPhase;
  override readonly cause: unknown;

  constructor(phase: AcpPromptSubmissionPhase, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'AcpPromptSubmissionPhaseError';
    this.phase = phase;
    this.cause = cause;
  }
}

export function isAcpPromptRejectedBeforeEffect(error: unknown): boolean {
  return error instanceof AcpPromptSubmissionPhaseError && error.phase === 'rejected_before_effect';
}
