export interface KitErrorJson {
  readonly code: string;
  readonly message: string;
  readonly status?: number;
  readonly retryAfterSeconds?: number;
  readonly details?: Readonly<Record<string, unknown>>;
}

interface KitErrorShape {
  readonly code: string;
  readonly toJSON: () => KitErrorJson;
}

function isKitError(error: unknown): error is KitErrorShape {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { code?: unknown; toJSON?: unknown };
  return typeof candidate.code === "string" && typeof candidate.toJSON === "function";
}

/** The kit error's JSON when `error` has a string `code` and a `toJSON()` function; otherwise undefined. */
export function kitErrorJson(error: unknown): KitErrorJson | undefined {
  return isKitError(error) ? error.toJSON() : undefined;
}

function kitErrorLine(json: KitErrorJson): string {
  const field = json.details?.field;
  const fieldPart = typeof field === "string" ? ` (field ${field})` : "";
  const retryPart =
    json.retryAfterSeconds === undefined ? "" : ` (retry after ${json.retryAfterSeconds} s)`;
  return `${json.code}: ${json.message}${fieldPart}${retryPart}`;
}

function oneLine(text: string): string {
  return text.replace(/\r?\n|\r/g, " ");
}

/** One console line for any thrown value. Only kit errors are known to carry no secret. */
export function describeError(error: unknown): string {
  const json = kitErrorJson(error);
  if (json !== undefined) return oneLine(kitErrorLine(json));
  if (error instanceof Error) return oneLine(`${error.name}: ${error.message}`);
  return oneLine(String(error));
}
