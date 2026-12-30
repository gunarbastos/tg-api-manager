FROM rust:1.100.1-bookworm AS validator
WORKDIR /app
RUN rustup target add wasm32-unknown-unknown
COPY tools/build-xsd.sh tools/
COPY common/engine/browser common/engine/browser
COPY common/engine/schema.rs common/engine/
RUN bash tools/build-xsd.sh

FROM node:26-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tools/build-validators.mjs tools/build-xsd.sh tools/
COPY tools/schemas tools/schemas
COPY tsconfig.base.json ./
COPY common ./common
COPY apps/web ./apps/web
COPY --from=validator /app/apps/web/public/xsd.wasm apps/web/public/
ENV TGAM_XSD_PREBUILT=1
COPY tools/swagger.mjs tools/swagger.mjs
COPY tools/release ./tools/release
COPY docs ./docs
COPY LICENSE CHANGELOG.md ./
RUN npm run docs:build

EXPOSE 5173

CMD ["npm", "run", "dev:web"]
