FROM node:26-alpine

WORKDIR /app

COPY services/vagas-service/package*.json ./

RUN npm ci --omit=dev

COPY services/vagas-service ./services/vagas-service
COPY services/shared ./services/shared

EXPOSE 3002

CMD ["node", "services/vagas-service/index.js"]