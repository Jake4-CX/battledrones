/** What can be asked of AI matches (TEST-LAB.md "Questions"): each with its matches, and the rules that settle it. */
import { DIFFICULTY, type StrategyName } from "../../src/sim/ai/commander";
import { MAPS, isKnownMapId, mapById } from "../../src/sim/maps";
import { OPENER_IDS, pickAiOpener } from "../../src/sim/openers";
import type { Faction } from "../../src/sim/types";
import type { Tune } from "../tune";
import type { Rule } from "./rules";
import type { MatchSpec, Result, Spec } from "./types";

export interface AskOptions {
  map?: string;
  tune?: Tune;
}
export interface Asked {
  asks: string;
  matches: { label: string; spec: Spec }[];
  rules: Rule<Result>[];
  /** What else the results say, a line each: only fair with every match in, so such a question is always played whole. */
  lines?(played: readonly { spec: Spec; result: Result }[]): string[];
}
interface Question {
  name: string;
  about: string;
  /** Asked about one map: it must be named, or may be. */
  perMap?: "must" | "may";
  /** Only a map for two will do. */
  forTwo?: true;
  make(map: string | undefined): Asked;
}

const STYLES: StrategyName[] = ["balanced", "boom", "ironclad", "airswarm", "skyforce", "rush"];
const CORNERS: Faction[] = ["blue", "green", "red", "purple"];
const TEAMS: MatchSpec["teams"] = { blue: "a", green: "a", red: "b", purple: "b" };
const isFour = (map: string): boolean => mapById(map).players === 4;
/** Every map an ordinary match is played on: Continent's take an hour, and have a question of their own. */
const ORDINARY = MAPS.map((m) => m.id).filter((id) => id !== "continent");
/** One side against one: on a map for four, two corners would stand there with nobody to play them, and still have to fall. */
const FOR_TWO = ORDINARY.filter((id) => !isFour(id));
const wonBy = (side: Faction) => (r: Result): boolean => r.won.includes(side);
const share = (n: number, of: number): number => Math.ceil(n * of);

/** Four styles round the corners, moved on by the seed; `swap` gives each team the other's. */
const round = (seed: number, swap = false): MatchSpec["who"] => Object.fromEntries(CORNERS.map((f, i) => [f, STYLES[((swap ? i ^ 2 : i) + seed) % 6]!]));

/** "won Rush 40%, Boom 62%", for matches of one side against one. */
function styleLine(played: readonly { spec: Spec; result: Result }[]): string {
  const n = new Map<string, [number, number]>();
  for (const { spec, result } of played) {
    if (spec.play !== "styles") continue;
    for (const f of ["blue", "red"] as const) {
      const t = n.get(spec[f]) ?? [0, 0];
      n.set(spec[f], [t[0] + (result.won.includes(f) ? 1 : 0), t[1] + 1]);
    }
  }
  return "won: " + [...n].map(([s, [w, of]]) => `${s} ${Math.round((100 * w) / of)}%`).join(", ");
}

export const QUESTIONS: Question[] = [
  {
    name: "quick",
    about: "one match on every map but Continent: do they still end?",
    make: () => {
      const matches = ORDINARY.map((map, i): Asked["matches"][number] => {
        const spec: MatchSpec = isFour(map)
          ? { play: "match", map, seed: 40 + i, who: round(i), teams: TEAMS, minutes: 40 }
          : { play: "match", map, seed: 40 + i, who: { blue: STYLES[i % 6]!, red: STYLES[(i + 1) % 6]! }, minutes: 40 };
        return { label: mapById(map).name, spec };
      });
      return { asks: "Do ordinary matches still end by themselves?", matches, rules: [{ what: "matches ended within 40 minutes", is: (r) => r.ended === "won", min: matches.length - 2 }] };
    }
  },
  {
    name: "sides",
    about: "every style against itself on one map: is either end of it better?",
    perMap: "must",
    make: (m) => {
      const map = m!, matches: Asked["matches"] = [];
      for (const seed of [1, 2, 3])
        STYLES.forEach((x, i) => {
          const y = STYLES[(i + seed) % 6]!, a = pickAiOpener(x, seed, "blue"), b = pickAiOpener(y, seed, "green");
          matches.push(
            isFour(map)
              ? {
                  label: `${x} + ${y}, seed ${seed}`,
                  spec: {
                    play: "match", map, seed, teams: TEAMS, minutes: map === "continent" ? 65 : 40, who: { blue: x, red: x, green: y, purple: y },
                    openers: { blue: a, red: a, green: b, purple: b }, aiSeeds: { blue: seed, red: seed, green: seed + 9, purple: seed + 9 }
                  }
                }
              : { label: `${x}, seed ${seed}`, spec: { play: "match", map, seed, minutes: 40, who: { blue: x, red: x }, openers: { blue: a, red: a }, aiSeeds: { blue: seed, red: seed } } }
          );
        });
      // (18 tosses of a fair coin pass 13 of one kind about 1 time in 65)
      return {
        asks: `Are both ends of ${mapById(map).name} as good as each other?`,
        matches,
        rules: [{ what: "won from blue's end", is: wonBy("blue"), max: 13 }, { what: "won from red's end", is: wonBy("red"), max: 13 }]
      };
    }
  },
  {
    name: "styles",
    about: "every pair of styles on every map for two (or one, --map): the pacing panel",
    perMap: "may",
    forTwo: true,
    make: (m) => {
      const matches: Asked["matches"] = [];
      let job = 0;
      for (const map of m ? [m] : FOR_TWO)
        for (const blue of STYLES)
          for (const red of STYLES) {
            if (blue === red) continue;
            matches.push({ label: `${mapById(map).name}: ${blue} v ${red}`, spec: { play: "styles", map, blue, red, seed: 7000 + job * 13, aiSeed: 11 + job * 2 } });
            job++;
          }
      const most = share(matches.length, 0.6);
      return {
        asks: "Do blue and red win about as often, whatever the styles?",
        matches,
        rules: [{ what: "won by blue", is: wonBy("blue"), max: most }, { what: "won by red", is: wonBy("red"), max: most }],
        lines: (played) => [styleLine(played)]
      };
    }
  },
  {
    name: "beatable",
    about: "a scripted beginner on a phone against the Easy AI: do people win? (or one map, --map)",
    perMap: "may",
    forTwo: true,
    make: (m) => {
      const matches: Asked["matches"] = [];
      let job = 0;
      for (const map of m ? [m] : FOR_TWO)
        for (const ai of DIFFICULTY.easy.pool)
          for (const opener of OPENER_IDS)
            matches.push({ label: `${mapById(map).name}: ${opener} v ${ai}`, spec: { play: "beginner", map, player: "beginner", ai, level: "easy", opener, seed: 300 + ++job * 31 } });
      // (DESIGN.md "Difficulty on-ramp")
      return { asks: "Does a patient beginner beat the Easy AI?", matches, rules: [{ what: "won by the beginner", is: wonBy("blue"), min: share(matches.length, 0.85) }] };
    }
  },
  {
    name: "continent",
    about: "the 16 matches of CONTINENT.md: do they end, without either team favoured?",
    make: () => {
      const teams = ([[21, 0], [21, 1], [22, 1], [23, 1], [24, 1], [25, 0], [25, 1], [26, 0], [26, 1], [27, 0], [27, 1], [28, 0], [28, 1]] as const).map(([seed, swap]) => ({
        label: `2v2 seed ${seed}${swap ? ", swapped" : ""}`,
        spec: { play: "match", map: "continent", seed, who: round(seed, !!swap), teams: TEAMS, minutes: 65 } as Spec
      }));
      const alone = [25, 26, 27].map((seed) => ({ label: `all for themselves, seed ${seed}`, spec: { play: "match", map: "continent", seed, who: round(seed), minutes: 65 } as Spec }));
      return {
        asks: "Do Continent's wars end by themselves, without either team favoured?",
        matches: [...teams, ...alone],
        rules: [
          { what: "matches ended within 65 minutes", is: (r) => r.ended === "won", min: 13 },
          { what: "won by blue and green", is: (r) => r.won.length === 2 && r.won.includes("blue"), max: 10 },
          { what: "won by red and purple", is: (r) => r.won.length === 2 && r.won.includes("red"), max: 10 }
        ]
      };
    }
  }
];

/** The matches and rules of a question. */
export function ask(name: string, o: AskOptions): Asked {
  const q = QUESTIONS.find((x) => x.name === name);
  if (!q) throw new Error(`no such question: ${name} (there are ${QUESTIONS.map((x) => x.name).join(", ")})`);
  if (o.map !== undefined && !q.perMap) throw new Error(`${name} has its own maps: leave out --map`);
  if (o.map === undefined && q.perMap === "must") throw new Error(`${name} is about one map: say which with --map`);
  if (o.map !== undefined && !isKnownMapId(o.map)) throw new Error(`no such map: ${o.map} (there are ${MAPS.map((m) => m.id).join(", ")})`);
  if (o.map !== undefined && q.forTwo && isFour(o.map)) throw new Error(`${o.map} is a map for four, and ${name} plays one against one`);
  const a = q.make(o.map);
  return o.tune ? { ...a, matches: a.matches.map((m) => ({ ...m, spec: { ...m.spec, tune: o.tune! } })) } : a;
}
