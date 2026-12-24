/** The lab's command line. Anything it doesn't know is refused: an option passed over in silence would answer another question than the one asked. */
import type { Tune } from "../tune";

export interface Args {
  what: "ask" | "check" | "speed" | "save" | undefined;
  /** The question asked, or the run to save. */
  which?: string;
  map?: string;
  tune?: Tune;
  jobs?: number;
  all: boolean;
  full: boolean;
}

const VALUES = ["--map", "--tune", "--jobs"], FLAGS = ["--all", "--full"];
/** What each command takes. */
const TAKES: Record<string, readonly string[]> = { ask: ["--map", "--tune", "--jobs", "--all"], check: ["--full", "--jobs"], speed: [], save: [], "": [] };

export function readArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>>): Args {
  // (npm keeps `--full` in `npm run lab check --full` for itself, and leaves only this behind)
  const kept = ["map", "tune", "full"].filter((n) => env[`npm_config_${n}`] !== undefined);
  if (kept.length) throw new Error(`npm took --${kept.join(" and --")} for itself: write npm run lab -- ${argv[0] ?? "ask"} … --${kept[0]}`);
  const words: string[] = [], got = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const [name, ...rest] = argv[i]!.split("="), value = rest.length ? rest.join("=") : undefined;
    if (!argv[i]!.startsWith("--")) words.push(argv[i]!);
    else if (FLAGS.includes(name!) && value === undefined) got.set(name!, "");
    else if (VALUES.includes(name!)) {
      const v = value ?? argv[++i];
      if (!v || v.startsWith("--")) throw new Error(`${name} needs a value`);
      got.set(name!, v);
    } else throw new Error(`no such option: ${argv[i]}`);
  }
  const [what, which, extra] = words;
  if (what !== undefined && !(what in TAKES)) throw new Error(`no such command: ${what} (there are ask, check, speed and save)`);
  if (extra !== undefined || ((what === "check" || what === "speed") && which !== undefined)) throw new Error(`what is "${extra ?? which}"?`);
  if (what === "ask" && which === undefined) throw new Error("ask what? npm run lab lists the questions");
  for (const name of got.keys()) if (!TAKES[what ?? ""]!.includes(name)) throw new Error(`${name} is not for ${what ?? "that"}`);

  const map = got.get("--map"), jobs = got.get("--jobs") ?? env.LAB_JOBS, tune = got.get("--tune");
  if (jobs && !(Number.isInteger(Number(jobs)) && Number(jobs) > 0)) throw new Error(`how many jobs is "${jobs}"?`);
  return {
    what: what as Args["what"], all: got.has("--all"), full: got.has("--full"),
    ...(which === undefined ? {} : { which }), ...(map === undefined ? {} : { map }), ...(jobs ? { jobs: Number(jobs) } : {}), ...(tune === undefined ? {} : { tune: readTune(tune) })
  };
}

function readTune(json: string): Tune {
  let t: unknown;
  try {
    t = JSON.parse(json);
  } catch {
    throw new Error(`--tune is not JSON: ${json}`);
  }
  if (typeof t !== "object" || t === null || Array.isArray(t) || !Object.keys(t).length) throw new Error(`--tune changes nothing: ${json}`);
  return t as Tune;
}
