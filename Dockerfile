FROM node:24-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM golang:1.26-alpine AS api
WORKDIR /api
COPY backend/go.* ./
RUN go mod download
COPY backend/ .
RUN CGO_ENABLED=0 go build -tags=nomsgpack -o /pollwave .

FROM redis:7-alpine
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=api /pollwave .
COPY --from=ui /ui/dist ./dist
COPY start.sh .
USER 10001
ENV GIN_MODE=release COOKIE_SECURE=true
EXPOSE 8080
ENTRYPOINT ["/bin/sh", "./start.sh"]
