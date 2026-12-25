FROM node:26-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tools/build-validators.mjs tools/
COPY tools/schemas tools/schemas
COPY tsconfig.base.json ./
COPY common ./common
COPY apps/web ./apps/web
COPY tools/swagger.mjs tools/swagger.mjs
COPY tools/release ./tools/release
COPY docs ./docs
COPY LICENSE CHANGELOG.md ./
RUN npm run docs:build

EXPOSE 5173

CMD ["npm", "run", "dev:web"]
