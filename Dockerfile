FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --chown=node:node src ./src
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node migrations ./migrations
COPY --from=build --chown=node:node /app/ui/build ./ui/build
RUN mkdir /app/auth && chown node:node /app/auth && chmod 700 /app/auth
USER node
EXPOSE 3000
CMD ["node", "src/main.js"]
