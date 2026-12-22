/** Online battles on the dev server, at /play as on the real one, so `npm run dev` is enough to play online at home. Never in a build. */
import type { Server } from "node:http";
import type { Plugin } from "vite";
import type { BattleHost } from "./serve";

export function devBattles(): Plugin {
  return {
    name: "online-battles",
    apply: "serve",
    async configureServer(server) {
      if (!server.httpServer) return; // (Vitest: no server at all)
      // (loaded through Vite, not by the config: a change to the game's rules doesn't restart the dev server.
      // A change to src/online does need a restart to reach the server's side)
      const { attachBattles } = (await server.ssrLoadModule("/server/serve.ts")) as typeof import("./serve");
      const host: BattleHost = attachBattles(server.httpServer as Server);
      server.httpServer.once("close", () => host.close());
      server.middlewares.use((req, res, next) => {
        if (!host.answer(req, res)) next();
      });
    }
  };
}
