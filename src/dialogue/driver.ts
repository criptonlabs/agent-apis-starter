import { step } from "./machine.ts";
import type { DialogueContext, DialogueEffect, DialogueEvent, DialogueState } from "./machine.ts";

/** What performs the machine's effects for a run (D1): the agent's printing, reading, resolving and plans. */
export interface Performer {
  /** Performs one effect; the event it reports (a line read, a menu result, a resolution, a plan's end), if any. */
  readonly perform: (effect: DialogueEffect) => Promise<DialogueEvent | undefined>;
  /** Reads the next line at the chat prompt: the line, or the end of input. */
  readonly nextLine: () => Promise<DialogueEvent>;
}

/** The machine as a run drives it (D1, D2): its state now, and the events that come while an effect runs. */
export interface Dialogue {
  /** The state the machine is in now: the one whose effects run, or whose event is awaited. */
  readonly state: () => DialogueState;
  /**
   * Feeds at once an event that comes while an effect runs, and gives its effects, to perform there.
   * Only for an event whose row keeps the state's kind (`modelAsked`, an interrupt while busy), so the
   * event that the running effect reports is still fed to the state it was meant for.
   */
  readonly feedNow: (event: DialogueEvent) => readonly DialogueEffect[];
  /** Feeds the machine from its state, starting with `event` when given, until it ends; the exit code. */
  readonly drive: (event: DialogueEvent | undefined, performer: Performer) => Promise<number>;
}

/** Performs the effects in order; when one reports an event, the rest of the batch is discarded (D1). */
async function performBatch(
  effects: readonly DialogueEffect[],
  performer: Performer,
): Promise<DialogueEvent | undefined> {
  for (const effect of effects) {
    const event = await performer.perform(effect);
    if (event !== undefined) return event;
  }
  return undefined;
}

/** The event to feed: the one an effect reported, else the next chat line when idle. */
function nextEvent(
  state: DialogueState,
  reported: DialogueEvent | undefined,
  performer: Performer,
): Promise<DialogueEvent> {
  if (reported !== undefined) return Promise.resolve(reported);
  if (state.kind === "idle") return performer.nextLine();
  // Every state but idle gets its event from its own effects: a read, a menu, a resolution or a plan.
  throw new Error(`The dialogue has no event to feed in the state ${state.kind}.`);
}

/** The machine of one run, from `state`, with the run's context. */
export function dialogueOf(state: DialogueState, context: DialogueContext): Dialogue {
  let current = state;
  const feedNow = (event: DialogueEvent): readonly DialogueEffect[] => {
    const next = step(current, event, context);
    current = next.state;
    return next.effects;
  };
  const drive = async (event: DialogueEvent | undefined, performer: Performer): Promise<number> => {
    let reported = event;
    while (current.kind !== "ended") {
      const effects = feedNow(await nextEvent(current, reported, performer));
      reported = await performBatch(effects, performer);
    }
    return current.code;
  };
  return { state: () => current, feedNow, drive };
}
