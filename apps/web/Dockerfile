FROM node:26-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tsconfig.base.json ./
COPY common ./common
COPY apps/web ./apps/web

EXPOSE 5173

CMD ["npm", "run", "dev:web"]
