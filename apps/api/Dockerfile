FROM rust:1.100.1-bookworm AS wasm
WORKDIR /app
COPY tools/build-engine.sh tools/
COPY common/engine/bridge.c common/engine/
RUN bash tools/build-engine.sh

FROM node:26-bookworm-slim AS deps

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tools/build-guest.mjs tools/
COPY common/api common/api
RUN node tools/build-guest.mjs

FROM wasm AS worker
COPY --from=deps /app/dist/scripts/guest.js /app/dist/scripts/modules.bin dist/scripts/
COPY common/engine common/engine
RUN cargo build --manifest-path common/engine/Cargo.toml --locked --release

FROM deps
COPY --from=worker /app/common/engine/target/release/tgam-script common/engine/target/release/tgam-script
COPY tools/build-validators.mjs tools/
COPY tools/schemas tools/schemas
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
COPY tools/copy-api-assets.mjs ./tools/copy-api-assets.mjs

RUN npm run build:api

EXPOSE 3000

CMD ["npm", "run", "start:api"]
