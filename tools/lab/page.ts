/** The test lab's page: /lab on the dev server, never in a build. It reads what lab.ts writes, and can start or stop nothing. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { ROOT } from "../arena/files";
import { diskFiles } from "./files";
import { forPage } from "./page-data";
import { Store } from "./store";

export function labPage(): Plugin {
  return {
    name: "test-lab-page",
    apply: "serve",
    configureServer(server) {
      const store = new Store(diskFiles);
      server.middlewares.use("/lab", (req, res, next) => {
        const path = (req.url ?? "").split("?")[0];
        const send = (type: string, body: string): void => {
          res.setHeader("Content-Type", type);
          res.setHeader("Cache-Control", "no-store");
          res.end(body);
        };
        if (req.method !== "GET") return next();
        if (path === "" || path === "/") return send("text/html; charset=utf-8", readFileSync(join(ROOT, "tools/lab/page.html"), "utf8"));
        if (path === "/state.json") return send("application/json", JSON.stringify(forPage(store.runs(), Date.now(), store.saved())));
        next();
      });
    }
  };
}
