/** True only when both stdin and stdout are attached to a terminal. */
export function isInteractive(
  stdinIsTTY: boolean | undefined,
  stdoutIsTTY: boolean | undefined,
): boolean {
  return stdinIsTTY === true && stdoutIsTTY === true;
}
