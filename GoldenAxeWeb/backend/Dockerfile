# The high score service. Build from the GoldenAxeWeb folder: docker build -f backend/Dockerfile -t battle-axe-scores .
FROM node:24-slim
ENV NODE_ENV=production NODE_OPTIONS=--disable-warning=ExperimentalWarning HOST=0.0.0.0 PORT=8090 DATABASE_FILE=/data/scores.db
WORKDIR /app
COPY backend/server.mjs backend/service.mjs backend/store.mjs backend/admin.mjs backend/
COPY src/playerName.js src/
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8090
CMD ["node", "backend/server.mjs"]
