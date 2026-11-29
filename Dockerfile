FROM oven/bun:1.4.2-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY migrations ./migrations
COPY config ./config
COPY scripts ./scripts
# El volumen de media se monta acá: Docker copia este dueño al crear un volumen nuevo, así el usuario bun puede escribir.
RUN mkdir -p /data/media && chown bun:bun /data/media
USER bun
EXPOSE 3000
CMD ["bun", "src/index.ts"]
