FROM golang:1.27.5-bookworm AS build
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -o /api ./cmd/api

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /api /api
ENV PORT=8445
EXPOSE 8445
# "/api migrate" applies the migrations, for example as Railway's pre-deploy command.
ENTRYPOINT ["/api"]
