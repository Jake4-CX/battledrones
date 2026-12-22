/** Tells lab.ts how the tests are getting on: files and tests done, and what failed. */
const name = (t) => (t.suite && t.suite.name && t.suite !== t.file ? `${name(t.suite)} > ${t.name}` : t.name);
const tests = (t) => (t.tasks ? t.tasks.flatMap(tests) : [t]);
const over = (t) => t.result?.state === "pass" || t.result?.state === "fail" || t.mode === "skip" || t.mode === "todo";

export default class {
  onInit(ctx) {
    this.ctx = ctx;
    if (!process.send) return;
    process.on("disconnect", () => process.exit(1));
    process.channel.unref(); // (or it would keep Vitest from ending)
  }
  onPathsCollected(paths = []) {
    this.of = paths.length;
    this.tell();
  }
  onTaskUpdate() {
    if (Date.now() - (this.told ?? 0) > 500) this.tell();
  }
  onFinished(files = [], errors = []) {
    this.tell(files, errors.map((e) => `${e.name ?? "Error"}: ${e.message}`));
  }
  tell(files = this.ctx.state.getFiles(), broken = []) {
    this.told = Date.now();
    const all = files.flatMap(tests);
    const failed = [...files.filter((f) => f.result?.state === "fail" && !tests(f).some((t) => t.result?.state === "fail")), ...all.filter((t) => t.result?.state === "fail")];
    process.send?.({
      files: files.filter((f) => f.result?.state === "pass" || f.result?.state === "fail" || f.mode === "skip").length,
      of: Math.max(this.of ?? 0, files.length),
      passed: all.filter((t) => over(t) && t.result?.state === "pass").length,
      failed: [...failed.map((t) => `${t.file?.name ?? t.name}: ${name(t)}`), ...broken]
    });
  }
}
