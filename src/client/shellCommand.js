/**
 * dsh-send shell command support.
 *
 * The plugin cannot modify argv/env of spawned terminals (Host hardcodes
 * shellPath + ['-i']), so we type a one-liner after the terminal connects:
 * write a base64 script to a temp file and source it.  The sourced script
 * registers a `dsh-send` shell function that emits an OSC 7777 sequence
 * carrying a per-terminal random token; the xterm parser hands it back to
 * the client, which validates the token and calls the chat composer API.
 */

export const OSC_CODE = 7777;

/** Random 16-hex-char token (64 bits) — unique per terminal instance. */
export function randomToken() {
  try {
    const bytes = globalThis.crypto?.getRandomValues?.(new Uint8Array(8));
    if (bytes !== undefined) {
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* fall through */ }
  return Math.random().toString(16).slice(2, 18).padEnd(16, '0');
}

/** POSIX shell script (sh/bash/zsh) defining dsh-send. */
export const POSIX_SCRIPT = `# dsh-terminal-pro: dsh-send <text> | dsh-send -s <text> | cmd | dsh-send
# Appends text (or stdin) to the DSH chat input box.
dsh-send() {
  local submit=0 text
  if [ "$1" = "-s" ] || [ "$1" = "--send" ]; then submit=1; shift; fi
  if [ $# -gt 0 ]; then text="$*"; else text=$(cat); fi
  [ -z "$text" ] && return 0
  printf '\\033]7777;%s;%s;'%s'\\007' \\
    "$DSH_TP_TOKEN" \\
    "$submit" \\
    "$(printf '%s' "$text" | base64 | tr -d '\\n')" > /dev/tty
}
`;

/** Fish shell script defining dsh-send. */
export const FISH_SCRIPT = `# dsh-terminal-pro: dsh-send <text> | dsh-send -s <text> | cmd | dsh-send
function dsh-send
  set -l submit 0
  if test (count $argv) -gt 0; and contains -- $argv[1] -s --send
    set submit 1
    set -e argv[1]
  end
  set -l text
  if test (count $argv) -gt 0
    set text (string join ' ' -- $argv)
  else
    set text (cat)
  end
  test -z "$text"; and return 0
  printf '\\033]7777;%s;%s;'%s'\\007' \\
    "$DSH_TP_TOKEN" \\
    "$submit" \\
    (printf '%s' "$text" | base64 | string replace -a \\n '') > /dev/tty
end
`;

/** Pick the script for a shell path. Returns undefined for unsupported shells. */
export function scriptFor(shellPath) {
  if (typeof shellPath !== 'string') return undefined;
  const name = shellPath.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (name === 'fish') return { kind: 'fish', content: FISH_SCRIPT };
  if (/^(ba|da|k|z)?sh$/.test(name)) return { kind: 'posix', content: POSIX_SCRIPT };
  if (name === 'bash' || name === 'zsh' || name === 'sh') return { kind: 'posix', content: POSIX_SCRIPT };
  return undefined;
}

/**
 * Build the single line the client types into the terminal.
 * `token` becomes the DSH_TP_TOKEN env var; `clear` appends && clear for fresh spawns.
 * The script is base64'd so no quoting issues exist across shells.
 */
export function buildSourceLine({ shellPath, token, clear }) {
  const script = scriptFor(shellPath);
  if (script === undefined) return undefined;
  const b64 = Buffer.from(script.content, 'utf8').toString('base64');
  const tmp = `"${'TMPDIR' in globalThis ? '$TMPDIR' : '/tmp'}/dsh-tp-$(id -u)-${script.kind}.sh"`;
  const write = `printf %s '${b64}' | base64 -d > ${tmp}`;
  const source = script.kind === 'fish'
    ? `set -gx DSH_TP_TOKEN ${token}; source ${tmp}`
    : `DSH_TP_TOKEN=${token} . ${tmp}`;
  return clear ? `${write} && ${source} && clear` : `${write} && ${source}`;
}

/** Encode the payload carried by OSC 7777. */
export function encodePayload({ token, submit, text }) {
  const b64 = Buffer.from(text, 'utf8').toString('base64');
  return `${token};${submit ? 1 : 0};${b64}`;
}

/**
 * Parse an OSC 7777 payload. Returns undefined when malformed.
 * Expected: `<token>;<submit>;<base64-text>`.
 */
export function parsePayload(data) {
  if (typeof data !== 'string') return undefined;
  const parts = data.split(';');
  if (parts.length !== 3) return undefined;
  const [token, submit, b64] = parts;
  if (token.length === 0 || (submit !== '0' && submit !== '1')) return undefined;
  // Node.js base64 decoder is lenient: it silently produces garbage for
  // invalid input.  Enforce strict validation by round-tripping.
  const buf = Buffer.from(b64, 'base64');
  if (buf.toString('base64') !== b64) return undefined;
  try {
    const text = buf.toString('utf8');
    return { token, submit: submit === '1', text };
  } catch {
    return undefined;
  }
}
