FROM node:24-bookworm-slim AS frontend-build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY frontend ./frontend
COPY public ./public
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY LICENSE ./
COPY public ./public
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
USER node
CMD ["node", "src/server.mjs"]
