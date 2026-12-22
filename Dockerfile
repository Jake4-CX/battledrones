# The game and its server in one image (ONLINE.md "Running it"):
#   docker compose up --build -d      then open http://<this machine>:8080
FROM node:24-alpine AS build
WORKDIR /game
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm run build:server

FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 ROOT=/game/dist
WORKDIR /game
COPY --from=build /game/dist-server/server.mjs ./
COPY --from=build /game/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/play/health || exit 1
CMD ["node", "server.mjs"]
