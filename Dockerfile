FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY *.mjs ./
COPY LICENSE ./
COPY public ./public
USER node
CMD ["node", "server.mjs"]
