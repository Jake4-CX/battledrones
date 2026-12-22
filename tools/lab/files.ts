/** The lab's files on disk (store.ts Files), by their path in the project. */
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "../arena/files";
import type { Files } from "./store";

export const diskFiles: Files = {
  read(path) {
    try {
      return readFileSync(join(ROOT, path), "utf8");
    } catch {
      return null;
    }
  },
  write(path, text) {
    const to = join(ROOT, path), part = `${to}.part`;
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(part, text);
    // (Windows won't replace a file while someone reads it: the page does, for a moment)
    for (let i = 0; ; i++)
      try {
        return renameSync(part, to);
      } catch (e) {
        if (i === 20) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
  },
  list(dir) {
    try {
      return readdirSync(join(ROOT, dir));
    } catch {
      return [];
    }
  },
  remove(path) {
    try {
      unlinkSync(join(ROOT, path));
    } catch {
      // (gone already)
    }
  }
};
