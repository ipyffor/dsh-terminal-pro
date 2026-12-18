// Host anchor for dsh-terminal-pro.
//
// The browser half uses DSH's built-in remote.terminal service (mounted by
// dsh-api-terminal-controller and dsh-api-remotes); it does not need a custom
// HTTP server or PTY implementation. This module exists only so the plugin has
// a resolvable host entry in the bundle patch.
export const name = 'dsh-terminal-pro';

export function apply() {
  // Intentionally empty: all terminal transport is provided by DSH itself.
}
