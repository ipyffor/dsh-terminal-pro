/**
 * dsh-terminal-pro — public cross-plugin API types.
 *
 * The runtime service is provided on Cordis as `ctx.terminalPro`.
 */

export interface SendToInputOptions {
  /** Submit the composer after the text was appended. Default: false. */
  submit?: boolean;
  /** Focus the composer after appending. Default: false. */
  focus?: boolean;
}

export type SendToInputResult =
  | {
      ok: true;
      result: 'applied';
      submitted: boolean;
      reason?: 'submit-failed' | 'submit-unavailable';
    }
  | {
      ok: false;
      result: 'preserved' | 'blocked' | 'invalid' | 'unavailable';
      reason?:
        | 'invalid-session'
        | 'session-unavailable'
        | 'invalid-text'
        | 'blocked'
        | 'missing-service'
        | 'internal';
      submitted: false;
    };

export interface TerminalProApi {
  /**
   * Append plain text to the chat composer of a retained DSH session.
   * Text is appended as plain prose (no quote block); `submit` controls
   * whether the composer is submitted after insertion.
   */
  sendToInput(
    sessionId: string,
    text: string,
    options?: SendToInputOptions,
  ): SendToInputResult;
}

export const name: string;
export const inject: string[];
export function apply(ctx: unknown): void;

declare module '@deepseek-ai/cordis' {
  interface Context {
    terminalPro: TerminalProApi;
  }
}
