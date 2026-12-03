FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown node:node /app/data
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY .agents ./.agents
COPY docs ./docs
COPY test ./test
COPY README.md Dockerfile .dockerignore .gitignore .env.example ./
ENV NODE_ENV=production AGENT_LISTEN_HOST=0.0.0.0 PORT=4310 AGENT_MODE=demo
USER node
EXPOSE 4310
CMD ["node", "src/server/index.mjs"]
