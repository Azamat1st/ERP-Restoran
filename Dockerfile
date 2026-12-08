# Образ ERP: сборка Next.js и запуск с миграциями при старте.
# Собирается на сервере из docker-compose.yml; секреты приходят окружением, в образ не попадают.
FROM node:22-bookworm-slim

WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Миграции идемпотентны: повторный старт ничего не меняет.
CMD ["sh", "-c", "npm run db:migrate && exec npm start"]
