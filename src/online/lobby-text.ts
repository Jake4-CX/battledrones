/** What the lobby says of its corners, as plain functions. */
import { SIDE_NAME } from "../game/side-style";
import { cleanTeams, teamOf } from "../sim/sides";
import type { Faction, Teams, World } from "../sim/types";
import type { EndWhy, SeatView } from "./protocol";
import type { CloseWhy } from "./socket";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** The corners that will play: somebody sits there, or an AI does. */
const playing = (seats: readonly SeatView[]) => seats.filter((s) => s.name !== null || s.fill);

/** "Ann + Bo vs Red + Purple", or that it's every side for itself; "" for two sides. */
export function teamsText(seats: readonly SeatView[]): string {
  const on = playing(seats);
  if (on.length < 3) return "";
  const sides = on.map((s) => s.side);
  const pick: Teams = {};
  for (const s of on) if (s.team) pick[s.side] = s.team;
  const teams = cleanTeams(sides, pick);
  if (!teams) return on.every((s) => s.team && s.team === on[0]!.team) ? "Everyone is on one team, so it's every side for itself" : "Every side for itself";
  const w = { sides, teams } as unknown as World;
  const name = (f: Faction) => on.find((s) => s.side === f)!.name ?? SIDE_NAME[f];
  return sides.filter((f) => teamOf(w, f)[0] === f).map((f) => teamOf(w, f).map(name).join(" + ")).join(" vs ");
}

/** "2 players, 1 AI": who the battle starts with. */
export function startText(seats: readonly SeatView[]): string {
  const people = seats.filter((s) => s.name !== null).length;
  const ais = playing(seats).length - people;
  return `${count(people, "player")}${ais ? `, ${count(ais, "AI")}` : ""}`;
}

/** Why the page isn't in the battle any more. */
export const END_TEXT: Readonly<Record<EndWhy | CloseWhy, string>> = {
  version: "This page and the battle's run different versions of the game. Reload it, then try again.",
  started: "That battle has started without you. If you were in it, try again in a few seconds.",
  full: "Every corner of that battle is taken.",
  gone: "That battle isn't there any more. (One that everybody has left is kept for 10 minutes.)",
  busy: "The game server is full. Try again in a few minutes.",
  split: "The battle went out of sync.",
  elsewhere: "You opened this battle in another tab or on another device.",
  ended: "The game server ended the connection.",
  flood: "The game server ended the connection.",
  nobody: "No game server answers here. Online battles need the game opened from its own server."
};
