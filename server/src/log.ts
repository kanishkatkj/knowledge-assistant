/** Logs only the message and stack. Database errors also carry the values, which are users' data. */
export function logError(what: string, err: unknown) {
  console.error(what, err instanceof Error ? (err.stack ?? err.message) : typeof err);
}
