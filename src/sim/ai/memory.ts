/**
 * What the AI's modules keep beside an AiState: a drop under way, a Goliath's
 * plans, who guards which Uplink. All of it lives here, by name, so that a
 * copy of a battle carries it too (REJOIN.md): an AI put down in another page
 * without it plays differently within seconds.
 */
import type { AiState } from "./commander";

export interface SideMemory<T> {
  get(s: AiState): T | undefined;
  set(s: AiState, value: T): void;
  has(s: AiState): boolean;
}

const kept = new Map<string, WeakMap<AiState, unknown>>();

/** A module's own memory of each AI. Its name is what a copy calls it. */
export function sideMemory<T>(name: string): SideMemory<T> {
  const of = kept.get(name) ?? new WeakMap<AiState, unknown>();
  kept.set(name, of);
  return of as unknown as WeakMap<AiState, T & object>;
}

/** Everything kept of this AI, by module (the very objects, not copies). */
export function memoryOf(s: AiState): Record<string, unknown> {
  return Object.fromEntries([...kept].filter(([, of]) => of.has(s)).map(([name, of]) => [name, of.get(s)]));
}

/** This AI has this memory from now on, and no other. */
export function giveMemory(s: AiState, memory: Readonly<Record<string, unknown>>): void {
  for (const [name, of] of kept) {
    if (Object.hasOwn(memory, name)) of.set(s, memory[name]);
    else of.delete(s);
  }
}
