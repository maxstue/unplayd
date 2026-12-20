# Migration: ein Go-Backend statt user-api + catalog-api

Stand: 19.12.2026 · Status: Entscheidungen 1–5 getroffen; offen ist nur noch das Telemetrie-Ziel in Produktion

## Ziel

Aus `apps/user-api` (Kotlin/Ktor) und `apps/catalog-api` (Go) wird **ein** Go-Service `apps/api`.
Dabei bauen wir den Service so, als würden wir heute neu anfangen. Wir übernehmen nur das, was fachlich nötig ist.
Alles, was nur wegen der Trennung in zwei Services nötig war, fällt weg.

**Ergebnis:** ein Binary, ein Deployment, eine Datenbankverbindung und ein OpenAPI-Vertrag. Der Nuxt-BFF reicht Anfragen nur noch weiter.

## Ausgangslage (Ist)

| Bereich            | Heute                                                                                                            | Grund dafür                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Services           | 2 Backends + Nuxt-BFF                                                                                            | historisch zwei Teams/Sprachen                |
| DB-Zugriff         | 2 Rollen (`user_api`, `catalog`), 2 Schemas, Rollenprüfung beim Connect, Credentials getrennt von `DATABASE_URL` | Isolation zwischen Services                   |
| Service-zu-Service | user-api → catalog-api per HTTP + `CATALOG_SERVICE_TOKEN`                                                        | getrennte Prozesse                            |
| Spiel-Snapshot     | `snapshot_title`/`snapshot_cover_url` in `library_entries`                                                       | user-api soll ohne catalog-api lesbar bleiben |
| BFF-Aggregation    | ~1.500 Zeilen in `apps/web/server` (Batch-Joins, Timeouts, Fallbacks auf Snapshots)                              | Daten aus zwei Services zusammenführen        |
| Persönliche Daten  | 4 Tabellen mit 1:1 zu `library_entries` (`game_statuses`, `favorites`, `ratings`, `notes`)                       | — (über-normalisiert)                         |
| Migrationen        | Flyway (2) + golang-migrate (9)                                                                                  | zwei Toolchains                               |
| CI/Build           | Gradle/JDK + Go                                                                                                  | zwei Toolchains                               |

Fast die ganze Komplexität im BFF, in der Konfiguration und im Datenmodell kommt nur daher, dass es zwei Services gibt. Sobald es einen Prozess und eine Datenbank gibt, wird sie überflüssig.

## Grundsatzentscheidungen

1. **Framework: Go-Standardbibliothek (`net/http`), nicht Laravel Go.**
   Laravel Go ist seit dem 02.12.2026 in der Beta, und die APIs können sich bis 1.0 noch ändern. Es bringt eigene Konventionen für ORM, Auth und Queues mit, die wir hier nicht brauchen.
   Der `ServiceMux` von Go 1.22+ deckt das Routing ab. Weil Laravel Go auch auf `net/http` aufbaut, bleibt ein späterer Umstieg möglich. **Nach Laravel Go 1.0 neu bewerten.**
2. **Datenbank: eine Rolle `app` (kein Superuser), ein Schema (`public`), eine Migrationshistorie.** Die Trennung nach Schemas und Rollen schützt nichts mehr, wenn beide Teile im selben Prozess laufen. Eine eigene Rolle statt des Railway-Superusers kostet nur ein paar Zeilen Bootstrap (siehe [Datenbank-Bootstrap](#datenbank-bootstrap)).
3. **Library verweist per Fremdschlüssel auf den Katalog.** `library_entries.game_id REFERENCES games(id)`. Spiele werden nie gelöscht, nur deaktiviert. Snapshots und die Fallback-Logik fallen weg.
4. **Die gesamte Aggregation passiert im Go-Service per SQL-Join.** Der BFF wird zu einem dünnen, authentifizierten Proxy. Der Browser spricht die API nie direkt an: Sie bleibt privat, ohne öffentliche Domain, ohne CORS und ohne Tokens im Browser.
5. **SQL statt ORM, mit sqlc.** Abfragen stehen als normales SQL in `.sql`-Dateien. sqlc erzeugt daraus typsichere Go-Funktionen, so fallen falsche Spalten und Typen beim Generieren auf und nicht erst zur Laufzeit. Nur die dynamische Katalogsuche bleibt handgeschriebenes pgx (siehe [Datenzugriff mit sqlc](#datenzugriff-mit-sqlc)).
6. **`users`-Tabelle bleibt.** Ein Upsert pro Request entkoppelt die Daten von Clerk-IDs, falls der Auth-Anbieter einmal wechselt.
7. **Bibliotheken nur dort, wo sie Standard sind und eigenen Code ersetzen.** Kein ORM, kein DI-Container, kein Codegen für die HTTP-Schicht.

### Abhängigkeiten (Soll)

| Zweck                 | Wahl                                                                                                               | Ersetzt                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| HTTP                  | `net/http` (stdlib)                                                                                                | Ktor, Netty                                        |
| Postgres              | `github.com/jackc/pgx/v5` + `pgxpool`                                                                              | `database/sql`-Wrapper, JDBC, Hikari               |
| Abfragen              | `sqlc` (Dev-Tool, `sql_package: pgx/v5`); erzeugter Code wird committet                                            | manuelles Scannen, JDBC-`PreparedStatement`s       |
| Migrationen           | `github.com/pressly/goose/v3` mit `embed.FS`, als Subcommand `api migrate`                                         | Flyway, golang-migrate, separates `migrate`-Binary |
| Clerk-JWT             | `github.com/clerk/clerk-sdk-go/v2` (`jwt.Verify` mit JWKS-Cache, `azp`-Prüfung)                                    | auth0 java-jwt + eigener RSA-Key-Provider          |
| IGDB-Token            | `golang.org/x/oauth2/clientcredentials` (Token-Cache und -Erneuerung)                                              | eigener `accessToken`/`invalidate`-Code            |
| IGDB-Rate-Limit       | `golang.org/x/time/rate` (4 req/s) + Semaphore für gleichzeitige Requests                                          | eigener `limiter`                                  |
| Dedup gleicher Suchen | `golang.org/x/sync/singleflight` (`DoChan`)                                                                        | eigene `refreshCall`-Verwaltung                    |
| Logging               | `log/slog` JSON (wie heute)                                                                                        | logback                                            |
| Telemetrie            | OpenTelemetry Go SDK + `otelhttp`, `github.com/exaring/otelpgx`, `otelslog`-Bridge (siehe Abschnitt Observability) | — (heute keine Traces)                             |
| Tests                 | `testing` + testcontainers-go (wie heute)                                                                          | JUnit, Kotest                                      |

Absichtlich **nicht** dabei: GORM/Ent/Bun, oapi-codegen, Viper/envconfig, Chi/Echo/Gin, River. Für etwa 20 Endpunkte und 10 Tabellen kosten sie mehr, als sie bringen. Die Abfragen nutzen viele Postgres-Eigenheiten (Trigram-Index, `SKIP LOCKED`, `ON CONFLICT … RETURNING`, `DISTINCT ON`, Keyset-Cursor). Ein ORM würde dort ohnehin rohes SQL brauchen.

## Zielarchitektur

```
apps/api/
  cmd/api/main.go            # `api` startet den Server, `api migrate` migriert
  sqlc.yaml
  internal/
    config/config.go         # ein Struct, os.Getenv, fail-fast; keine Origin-/Rollen-Paranoia
    db/
      db.go                  # pgxpool mit Timeouts (statement/lock) über RuntimeParams, otelpgx
      migrations/00001_init.sql
    telemetry/telemetry.go   # OpenTelemetry-Setup (siehe Observability)
    auth/                    # Clerk-Middleware → User-ID im Context
      queries.sql            # Upsert users
      authdb/                # von sqlc erzeugt
    catalog/                 # Spiele, Suche, Import, Refresh-Worker
      queries.sql            # statische Abfragen (Import, Detail, Refresh-Jobs, Such-Cache)
      search.go              # dynamische Suche, handgeschrieben mit pgx
      catalogdb/             # von sqlc erzeugt
    igdb/                    # Provider-Client (implementiert catalog.Source)
    library/                 # Bibliothek, Status, Favorit, Rating, Notiz, Next-Game
      queries.sql
      librarydb/             # von sqlc erzeugt
    httpapi/                 # Router, Handler, Middleware, Fehler-Envelope
  Dockerfile                 # distroless/static, ein Binary
```

Regeln:

- `catalog` und `library` sind Fach-Packages mit Typen, SQL und Logik. `httpapi` kennt beide, die Fach-Packages kennen `httpapi` nicht.
- Die von sqlc erzeugten Packages (`*db`) benutzt nur ihr Fach-Package. `httpapi` sieht nur die Domänentypen, nie die erzeugten Row-Structs.
- `library` liest Spielinformationen per SQL-Join aus `games`, nicht über `catalog`-Methoden. Beide liegen in derselben Datenbank, ein Join ist der einfachste Weg.
- Interfaces nur an echten Grenzen: `catalog.Source` (IGDB, in Tests ersetzbar). Stores sind konkrete Typen und werden gegen Testcontainers getestet.
- Kein globaler Zustand außer `slog.SetDefault`.

### Datenmodell (eine Init-Migration)

Alles liegt im Schema `public`. Dazu kommt die Versionstabelle `goose_db_version`, die goose selbst anlegt.

```sql
-- Katalog (fachlich unverändert, Namen ohne Schema-Präfix)
games(id uuid pk, title, kind, parent_id → games, cover_url, is_active, created_at, updated_at)
  -- Index (lower(title), id) WHERE is_active; GIN-Trigram-Index auf title WHERE is_active;
  -- Index (parent_id, kind) WHERE parent_id IS NOT NULL
platforms(id uuid pk, name)
game_platforms(game_id → games, platform_id → platforms, pk (game_id, platform_id))
game_external_ids(source, external_id, game_id → games, pk (source, external_id))  -- war external_game_ids
  -- Index (game_id)
platform_external_ids(source, external_id, platform_id → platforms, pk (source, external_id))
  -- Index (platform_id)
search_queries(query_key pk, refreshed_at)
  -- Index (refreshed_at) für die Bereinigung
search_query_games(query_key → search_queries ON DELETE CASCADE, game_id → games, pk (query_key, game_id))
  -- Index (game_id)
game_refresh_jobs(game_id pk → games, next_run_at, attempts, last_error, last_success_at, source_updated_at)
  -- Index (next_run_at)

-- Nutzer
users(id uuid pk, clerk_id text unique, created_at)
library_entries(
  id uuid pk, user_id → users ON DELETE CASCADE, game_id → games,
  platform_id → platforms NULL, ownership text CHECK (...),
  status text NOT NULL DEFAULT 'backlog' CHECK (...),
  favorite boolean NOT NULL DEFAULT false,
  rating smallint NULL CHECK (rating BETWEEN 1 AND 10),
  note text NULL CHECK (length(note) BETWEEN 1 AND 10000),
  created_at, updated_at,
  UNIQUE (user_id, game_id)
)
  -- Index (user_id, created_at DESC, id DESC) für die Paginierung
  -- Index (user_id, status) für Statusfilter und Next-Game
  -- Index (user_id, ownership, platform_id) für die übrigen Filter
```

Vereinfachungen gegenüber heute:

- **`game_statuses`, `favorites`, `ratings`, `notes` werden zu Spalten.** Setzen und Entfernen ist jeweils ein `UPDATE`. Die Hilfsfunktionen `writePersonal`/`removePersonal` und die Locking-Sonderfälle in `LibraryStore` entfallen.
- **Snapshot-Spalten entfallen**, ersetzt durch den Fremdschlüssel auf `games`.
- **`platform_id` bekommt einen Fremdschlüssel auf `platforms`.** Plattformnamen kommen per Join, die BFF-Schleife über `/games/batch` entfällt.
- **Refresh-Jobs ohne Lease-Token und Zustandsautomat:** Ein Job wird mit `UPDATE … SET next_run_at = now() + lease WHERE game_id IN (SELECT … WHERE next_run_at <= now() ORDER BY next_run_at LIMIT n FOR UPDATE SKIP LOCKED) RETURNING …` übernommen. Das ist das übliche Postgres-Queue-Muster. Bricht ein Lauf ab, wird der Job nach Ablauf der Lease automatisch wieder fällig. „Endgültig fehlgeschlagen“ heißt `next_run_at = 'infinity'`. Die Spalten `state`, `lease_until` und `lease_token` sowie die CHECK-Constraints dazu entfallen.
- **Trigger:** Der Hierarchie-Trigger (höchstens eine Ebene) bleibt, weil er eine echte Invariante schützt. Der Lösch-Trigger `prevent_game_delete` entfällt. Die Fremdschlüssel aus `library_entries` und `game_refresh_jobs` mit `RESTRICT` verhindern das Löschen bereits, und die App löscht keine Spiele.
- **`pg_trgm`** liegt in `public` und wird vom Bootstrap angelegt, nicht von der Migration. Die Rolle `app` darf keine Extensions anlegen.

### Datenbank-Bootstrap

`infra/postgres/init.sh` schrumpft auf eine Rolle und eine Extension. Es läuft einmalig als Superuser, lokal über `docker-entrypoint-initdb.d`, in Railway einmalig von Hand (Runbook):

```sql
-- Rolle app anlegen, falls nicht vorhanden; Passwort aus APP_DB_PASSWORD
ALTER ROLE app WITH LOGIN PASSWORD :'app_password';
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO app;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
```

Danach legt `api migrate` alle Tabellen als `app` an. `app` ist damit Besitzer der Tabellen, aber kein Superuser und darf weder Rollen noch Extensions anlegen. Die App verbindet sich über eine normale `DATABASE_URL` mit Zugangsdaten (`postgresql://app:…@host/db`). Rollenprüfung beim Verbinden und Credential-Verbot fallen weg.

### Datenzugriff mit sqlc

- **Konfiguration:** ein `sqlc.yaml` mit je einem Eintrag pro Fach-Package (`auth`, `catalog`, `library`). Als Schema liest sqlc direkt `internal/db/migrations/` (goose-Dateien versteht es). Einstellungen: `engine: postgresql`, `sql_package: pgx/v5`, `emit_pointers_for_null_types: true`, Overrides `uuid` → `github.com/google/uuid.UUID` und `timestamptz` → `time.Time`. So entstehen normale Go-Typen statt `pgtype.*`.
- **Tool:** sqlc über die `tool`-Direktive in `go.mod` (`go get -tool github.com/sqlc-dev/sqlc/cmd/sqlc`), aufgerufen mit `go tool sqlc generate`. Damit ist die Version wie jede andere Abhängigkeit gepinnt und Renovate pflegt sie. sqlc braucht zum Bauen cgo. Das ist auf macOS und den CI-Runnern vorhanden, im Docker-Build wird sqlc nicht gebraucht, weil der erzeugte Code committet ist.
- **CI:** `go tool sqlc diff` schlägt fehl, wenn der committete Code nicht zu SQL und Migrationen passt. `go tool sqlc vet` prüft die Abfragen zusätzlich gegen das Schema.
- **Was in sqlc landet:** alle festen Abfragen, also Upserts beim Import, Detail und Hierarchie, Refresh-Jobs (inklusive `SKIP LOCKED`-Claim), Such-Cache, User-Upsert und die ganze Library. Optionale Filter der Library-Liste über `sqlc.narg` mit `(sqlc.narg('status')::text IS NULL OR status = sqlc.narg('status'))`. Mengen über `= ANY(@ids::uuid[])`.
- **Was handgeschrieben bleibt:** die Katalogsuche in `catalog/search.go`. Kategorien, Plattform, Cursor und Match-Varianten ergeben einen dynamischen CTE, den sqlc nur mit vielen Hilfskonstrukten abbilden könnte. Sie nutzt pgx direkt und `pgx.CollectRows(rows, pgx.RowToStructByName[T])`, ist auf eine Datei begrenzt und durch die bestehenden Testcontainers-Tests abgedeckt.
- **Transaktionen:** Die erzeugten `Queries` werden mit `WithTx(tx)` an eine `pgx.Tx` gebunden. Ein kleiner Helfer `db.InTx(ctx, pool, func(q *Queries) error)` reicht. Unit-of-Work- oder Repository-Schichten darüber gibt es nicht.

### API (ein Vertrag)

Alle Routen außer `/health/*` verlangen ein Clerk-Session-JWT. Den Service-Token gibt es nicht mehr.

| Methode      | Pfad                                                         | Hinweis                                                                                                                                             |
| ------------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET          | `/health/live`, `/health/ready`                              | ready prüft nur die DB                                                                                                                              |
| GET          | `/me`                                                        |                                                                                                                                                     |
| GET          | `/games?query&kind&platformId&limit&cursor`                  | Treffer enthalten `libraryEntry` (oder `null`), dadurch entfällt der Lookup im BFF                                                                  |
| GET          | `/games/suggestions?query`                                   |                                                                                                                                                     |
| GET          | `/games/{gameId}`                                            | inkl. `libraryEntry`                                                                                                                                |
| GET          | `/library?status&ownership&platformId&favorite&limit&cursor` | Einträge enthalten das aktuelle `game` per Join                                                                                                     |
| POST         | `/library`                                                   | `{gameId, ownership, platformId?}`                                                                                                                  |
| GET / DELETE | `/library/{gameId}`                                          |                                                                                                                                                     |
| PATCH        | `/library/{gameId}`                                          | `{status?, favorite?, rating?, note?}`. `null` entfernt einen Wert. Legt bei Bedarf einen Eintrag an (heutiges Verhalten von Favorit/Rating/Notiz). |
| GET          | `/library/overview`                                          |                                                                                                                                                     |
| GET          | `/library/platforms`                                         | inkl. Plattformnamen                                                                                                                                |
| GET          | `/library/next-game?platformId&excludeGameId`                | `ORDER BY random() LIMIT 1` statt Zählen und Offset in einer `REPEATABLE READ`-Transaktion                                                          |

Entfallen: `POST /games/batch` und `POST /library/lookup` (nur für die BFF-Joins da) sowie `PUT/DELETE /favorites|ratings|notes/{gameId}` und `PUT /library/{gameId}/status`, die im `PATCH` aufgehen.

Fehler-Envelope wie heute: `{"error": {"code", "message", "requestId"}}`.
`contracts/` enthält danach nur noch `api.openapi.json`. Die TS-Typen für den BFF werden weiterhin mit `openapi-typescript` erzeugt.

### Was aus dem heutigen Code übernommen wird

- **Übernehmen (umziehen, leicht anpassen):** Suche mit Cursor und Trigram-Index, Such-Cache, Import samt Hierarchie (`catalog.Importer`), IGDB-Mapping, Request-ID- und Logging-Middleware, Request-Timeout, Fehler-Mapping, Graceful Shutdown, Testcontainers-Setup.
- **Vereinfachen:** Konfiguration (eine Datei statt 4× `Load` mit `String()`/`GoString()`-Redaction), IGDB-Client (oauth2 + rate statt eigenem Token-, Limiter- und Retry-Code; Retries auf einfaches Backoff bei 429/5xx reduziert), Refresh-Worker (SKIP LOCKED), Such-Refresh (singleflight + Semaphore + Cooldown statt eigener Waiter-Verwaltung).
- **Streichen:** `CATALOG_SERVICE_TOKEN`, Bearer-Vergleich in konstanter Zeit, `CatalogClient`, Snapshots, Rollenprüfung `current_user`, Credential-Verbot in `DATABASE_URL` samt Redaction, Flyway, das zweite Binary, die Kotlin/Gradle-Toolchain, BFF-Aggregation und Fallbacks.

## Observability (OpenTelemetry)

Ziel: Für jeden Request ist ein Trace sichtbar, der den Weg Nuxt-Proxy → Go-API → SQL-Abfragen und IGDB-Aufrufe zeigt, und die Logs gehören erkennbar dazu. Konfiguriert wird nur über die Standard-Umgebungsvariablen `OTEL_*`, ohne eigene Config-Schalter.

### Go-API

- **Setup:** `internal/telemetry/telemetry.go` mit einer Funktion `Setup(ctx) (shutdown func(context.Context) error, err error)`. Sie richtet einen Tracer-, Meter- und Logger-Provider mit OTLP-Exporter ein, die Ressource kommt aus `OTEL_SERVICE_NAME`/`OTEL_RESOURCE_ATTRIBUTES`. `shutdown` läuft im bestehenden Graceful Shutdown mit.
- **HTTP-Server:** den Router in `otelhttp.NewHandler(mux, "api")` einpacken. Span-Namen per Route-Pattern (`r.Pattern`, z. B. `GET /games/{gameId}`), damit IDs nicht als Namen in den Traces landen.
- **HTTP-Client (IGDB):** `otelhttp.NewTransport` im `http.Client` des IGDB-Clients und im oauth2-Client.
- **Postgres:** `otelpgx.NewTracer()` als `ConnConfig.Tracer` im pgxpool. SQL-Text erscheint in den Spans, Parameterwerte nicht.
- **Hintergrundarbeit:** Refresh-Worker und Such-Refresh starten eigene Root-Spans (`catalog.refresh`, `catalog.search_refresh`), damit sie nicht an einem längst beendeten Request hängen.
- **Logs:** slog schreibt weiter JSON auf stdout (Railway liest stdout). Zusätzlich gehen die Logs über die `otelslog`-Bridge per OTLP raus. Beides läuft über einen Fan-out-Handler (in Go 1.26+ `slog.NewMultiHandler`, sonst ein paar Zeilen). In stdout-Logs stehen `traceId`/`spanId`, die aus dem Context ergänzt werden, so wie heute `requestId`.
- **Request-ID:** `X-Request-ID` und `requestId` im Fehler-Envelope bleiben wie im Vertrag. Die Request-ID wird zusätzlich als Span-Attribut gesetzt, damit man von einer Fehlermeldung direkt zum Trace kommt.
- **Metriken:** vorerst nur, was `otelhttp` und das Runtime-Paket von selbst liefern (Request-Dauer, Statuscodes, Go-Runtime). Eigene Metriken erst, wenn eine konkrete Frage sie braucht.
- **Health-Routen** nicht tracen (Filter in `otelhttp`), sonst füllen Railway-Probes die Traces.

### Nuxt

- Der Proxy gibt den Trace-Kontext per `traceparent` an die API weiter. Ohne eigenes SDK in Nuxt reicht das, um die Kette ab der API zu sehen.
- Optional später: OpenTelemetry Node SDK für den Nitro-Server, damit der Proxy-Span mit im Trace erscheint. Erst einbauen, wenn die API-Seite steht. Welche Integration mit Nitro und Vite+ sauber funktioniert, beim Umsetzen prüfen.

### Lokal: Aspire Dashboard

Das eigenständige Aspire Dashboard kommt als Service in `compose.yaml`. Es ist ein schlanker Container, hält die Daten nur im Speicher und zeigt Traces, Logs und Metriken verknüpft. Das LGTM-Image (`grafana/otel-lgtm`) ist bewusst nicht gewählt: Es ist schwerer, und seine Stärken (Grafana-Dashboards, Abfragen, Alerts) brauchen wir lokal nicht. Weil beide OTLP sprechen, ist ein späterer Wechsel nur eine Änderung in `compose.yaml`.

```yaml
otel:
  image: mcr.microsoft.com/dotnet/aspire-dashboard:<version> # pinnen, Renovate pflegt
  environment:
    DASHBOARD__FRONTEND__AUTHMODE: Unsecured # nur lokal; Ports binden auf 127.0.0.1
  ports:
    - "127.0.0.1:18888:18888" # UI
    - "127.0.0.1:4317:18889" # OTLP gRPC
    - "127.0.0.1:4318:18890" # OTLP HTTP
```

- `api` in compose: `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel:18889`, `OTEL_EXPORTER_OTLP_PROTOCOL=grpc`, `OTEL_SERVICE_NAME=api`.
- `go run` außerhalb von compose (`vp run dev`): Endpoint `http://localhost:4317` über die Infisical-Dev-Umgebung.
- Ohne gesetzten Endpoint bleibt die App lauffähig. Für Tests `OTEL_SDK_DISABLED=true` setzen, damit keine Exporter-Fehler im Log landen.

### Produktion

Bis Entscheidung 6 getroffen ist, steht in Railway `OTEL_SDK_DISABLED=true`. Die stdout-Logs mit `traceId` funktionieren trotzdem.

## Umsetzung in Schritten

Die alten Services und ihre Daten werden nicht weiterbetrieben. `apps/api` **ersetzt** beide Backends direkt, ohne Parallelbetrieb und ohne Datenübernahme. Die Datenbank wird geleert und neu aufgebaut. Der Katalog füllt sich bei den ersten Suchen wieder aus IGDB, die Bibliothek startet leer.

Gearbeitet wird auf **einem Branch** mit einem Commit pro Schritt und **einem PR** am Ende. Bis zum Merge laufen die alten Services in Railway unverändert weiter.

### Schritt 1 – Grundgerüst + Katalog

- `git mv apps/catalog-api apps/api`, damit die History erhalten bleibt, und den Code dort umbauen.
- `cmd/api` mit Subcommand `migrate`, `internal/config`, `internal/db` (pgxpool, goose), Init-Migration für alle Tabellen. Die alten golang-migrate-Dateien und das `migrate`-Binary fallen weg.
- sqlc einrichten: `sqlc.yaml`, `tool`-Direktive, Skript `generate` in `apps/api/package.json`.
- `catalog` + `igdb`: feste Abfragen als `catalog/queries.sql` mit sqlc, die Suche handgeschrieben mit pgx. Dazu neue Tabellennamen, SKIP-LOCKED-Worker, singleflight, oauth2/rate.
- `infra/postgres/init.sh` auf die Rolle `app` und `pg_trgm` kürzen (siehe Datenbank-Bootstrap).
- Routen `/health/*`, `/games*`, vorerst ohne Auth und ohne `libraryEntry`.
- OpenTelemetry von Anfang an: `internal/telemetry`, `otelhttp` für Server und IGDB-Client, `otelpgx`, slog-Fan-out mit Trace-IDs.
- `compose.yaml`: Service `otel` (Aspire Dashboard) ergänzen.
- Tests: bestehende Katalog-Tests mitnehmen (Unit + Testcontainers), lokal mit `go test -p 1` (Kiri).

### Schritt 2 – Auth + Library

- `auth`: Clerk-Session-JWTs werden mit `golang-jwt/jwt/v5` und `keyfunc/v3` gegen die JWKS des Issuers geprüft (RS256, `iss`, `azp`, `exp`/`nbf`/`iat`, `sub` = `user_…`, `sid` = `sess_…`, `sts` fehlt oder `active`). Das Clerk SDK bräuchte für die JWKS den Secret Key und prüft `sts` nicht; der direkte Weg ist kürzer und ohne Clerk-Backend-Zugang testbar. User-Lookup per sqlc, Insert mit `ON CONFLICT` nur beim ersten Request.
- `library`: alle Endpunkte aus der Tabelle oben mit sqlc. Cursor wie heute (Base64-JSON, an Filter gebunden). `PATCH` sperrt den Eintrag (`FOR UPDATE`) und legt ihn bei Bedarf als Wishlist-Eintrag an; ein Patch, der nur Werte entfernt, legt nichts an (404).
- `libraryEntry` in Such-, Vorschlags- und Detail-Antworten über eine zweite Abfrage (`game_id = ANY(...)`) statt eines Joins in der Katalogsuche, damit `catalog` keine Nutzer kennt.
- `GET /library/platforms` liefert `{items: [{id, name}]}`.
- Die Kotlin-Testfälle sind als Go-Tests nachgebaut; `apps/user-api` ist gelöscht.

### Schritt 3 – Vertrag + BFF (umgesetzt)

- `contracts/api.openapi.json` ersetzt `catalog-api`, `user-api` und `common.json`. `contracts:generate` schreibt die Typen nach `apps/web/shared/generated/api.d.ts`. Die Ansichtstypen in `shared/catalog.ts` und `shared/library.ts` sind daraus abgeleitet, Server und Browser nutzen also denselben Vertrag.
- Der BFF ist ein Proxy (`server/proxy.ts`, Route `server/api/[...path].ts`):
  - Eine Routentabelle lässt nur die Vertragsrouten mit ihren Methoden durch. Alles andere bekommt 404 oder 405.
  - Der Proxy prüft die Session (`requireSession` inklusive Origin-Check) und schickt das Clerk-Token, die Request-ID und ein gültiges `traceparent` mit.
  - JSON-Bodies sind auf 64 KiB begrenzt.
  - Ein Zeitbudget, `NUXT_API_TIMEOUT_MS` (Standard 5000), gilt für Token und API-Aufruf zusammen.
  - Fehler der API im Vertragsformat (400/401/404/409/503 samt `Retry-After`) gehen unverändert durch. Alles andere wird zu 503 ohne Details.
- Entfallen sind `bff/*`, `clients/*`, die Katalog-Anreicherung und das Service-Token. Eine einzige Einstellung bleibt: `NUXT_API_URL`.
- Seiten nutzen `game`/`platform` aus dem Eintrag. Aus `catalogStatus` wird `game.isActive`. Favorit, Bewertung, Notiz und Status laufen über `PATCH /api/library/{gameId}`. Suchtreffer und Detailseite tragen `libraryEntry`.
- Der E2E-Mock (`test/e2e/services.ts`) bildet nur noch die eine API nach.
- Offen für Schritt 4: `NUXT_API_URL` in Infisical `/Web` und auf Railway setzen und die alten `NUXT_*_API_URL`/`NUXT_CATALOG_SERVICE_TOKEN` entfernen.

### Schritt 4 – Infrastruktur, CI, Doku (im Repo umgesetzt)

- `compose.yaml`, CI (ein Job `api`), Root-`package.json` und `.env.example` waren schon mit Schritt 1 bis 3 umgestellt.
- `.railway/railway.ts`: Service `api` mit `preDeploy: "/api migrate"`, Healthcheck `/health/ready` und `sleepApplication`. `DATABASE_URL` wird aus der Rolle `app`, der Service-Variable `APP_DB_PASSWORD` und der privaten Postgres-Domain gebaut. Railway erzeugt `APP_DB_PASSWORD` beim ersten `apply` selbst (`${{secret(64, "abcdef0123456789")}}`) und behält den Wert danach; Hex bleibt in der URL ohne Kodierung gültig. `web` bekommt nur noch `NUXT_API_URL`; `watchPatterns` zeigen auf `apps/api/package.json`. `user-api` und `catalog-api` sind entfernt.
- Die Health-Routen sind schon seit Schritt 1 aus den otelhttp-Traces gefiltert (`httpapi/handler.go`).
- `railway config plan` gegen Produktion zeigt: `api` anlegen, `web.NUXT_API_URL` setzen, die drei alten `web`-Variablen löschen, `watchPatterns` ändern, `user-api` und `catalog-api` löschen.
- Offen: die Linear-Doku (Technische Architektur, Operations) erst nach dem Neuaufbau anpassen, damit sie nicht vorher einen Stand beschreibt, den Produktion noch nicht hat.

## Neuaufbau in Produktion (Runbook)

Erst nach dem Merge, wenn die CI grün ist. Zwischen Merge und Schritt 5 ist die App nicht nutzbar: `web` deployt den neuen Code, bevor `api` läuft. Für ein Hobbyprojekt ist das in Ordnung.

1. **Optional: letztes Backup.** Den Backup-Cron-Job einmal von Hand auslösen. Das kostet nichts und hält die alten Bibliotheksdaten für den Notfall fest.
2. **Secrets bereitlegen:** `CLERK_ISSUER`, `IGDB_CLIENT_ID` und `IGDB_CLIENT_SECRET` in Infisical `prod` unter `/API` ablegen (die Werte aus `/User_API` und `/Catalog_API`). `APP_DB_PASSWORD` erzeugt Railway selbst.
3. **Railway-Konfiguration anwenden:** `railway config plan` prüfen (erwartet wie oben), dann `railway config apply`. Dabei entsteht `api` mit generiertem `APP_DB_PASSWORD`. Der erste Deploy von `api` scheitert, weil es die Rolle `app` und die `preserve()`-Variablen noch nicht gibt.
4. **Alte Inhalte löschen und Bootstrap** (als Superuser, über den öffentlichen TCP-Proxy von Postgres). Der Postgres-Service selbst bleibt, damit Volume, Variablen und der Backup-Job unverändert bleiben:
   ```sql
   DROP SCHEMA user_data CASCADE;
   DROP SCHEMA catalog CASCADE;   -- entfernt auch pg_trgm, das dort lag
   DROP ROLE user_api;
   DROP ROLE catalog;
   ```
   Danach `infra/postgres/init.sh` ausführen, mit `APP_DB_PASSWORD` aus den Variablen von `api` (`railway variables --service api`). Das Skript nutzt `psql` mit `POSTGRES_USER` und `POSTGRES_DB`; Host, Port und Passwort kommen aus `PGHOST`, `PGPORT` und `PGPASSWORD` (Werte des TCP-Proxys).
5. **Variablen setzen und neu deployen:** auf `api` `CLERK_ISSUER`, `IGDB_CLIENT_ID` und `IGDB_CLIENT_SECRET` setzen und `api` neu deployen. `/api migrate` legt dabei die Tabellen an. Danach `web` neu deployen, damit es `NUXT_API_URL` hat.
6. **Smoke-Test:** Login, Suche (füllt den Katalog aus IGDB), Detailseite, Eintrag hinzufügen, ändern und entfernen, Next-Game.
7. **Aufräumen:** in Infisical (`dev` und `prod`) `/User_API` und `/Catalog_API` löschen, in `/Web` `NUXT_USER_API_URL`, `NUXT_CATALOG_API_URL` und `NUXT_CATALOG_SERVICE_TOKEN` entfernen und `NUXT_API_URL` setzen. Die Linear-Doku (Technische Architektur, Operations) auf den neuen Stand bringen.

Ein Rollback ist nicht vorgesehen. Im Notfall den letzten Commit vor dem Merge neu deployen und das Backup aus Schritt 1 einspielen.

## Entscheidungen

Getroffen am 19.12.2026:

1. **Datenbankrolle:** eigene Rolle `app` statt Railway-Superuser, angelegt durch das gekürzte `init.sh` (siehe Datenbank-Bootstrap).
2. **BFF:** dünner Proxy in Nuxt. Der Browser spricht die API nicht direkt an.
3. **`users`-Tabelle:** bleibt.
4. **Datenzugriff:** sqlc für alle festen Abfragen, handgeschriebenes pgx nur für die Katalogsuche.
5. **Neuaufbau statt Umzug:** Alte Services und Daten werden gelöscht, nicht übernommen. Hobbyprojekt, kein Parallelbetrieb, keine Datenübernahme.

Noch offen:

6. **Telemetrie in Produktion – wohin?** Railway-Tracing, Sentry (nimmt OTLP an) oder Grafana Cloud. Der App-Code ist bei allen gleich, nur `OTEL_EXPORTER_OTLP_ENDPOINT` und `OTEL_EXPORTER_OTLP_HEADERS` unterscheiden sich. Entscheidung nach dem Neuaufbau, wenn klar ist, welche Fragen in Produktion tatsächlich auftauchen. Wird Grafana Cloud gewählt, lohnt es, lokal auf `grafana/otel-lgtm` zu wechseln, damit Dashboards lokal entwickelt werden können.

## Aufwand (grob)

| Schritt                                                | Aufwand    |
| ------------------------------------------------------ | ---------- |
| 1 Grundgerüst + Katalog (inkl. OpenTelemetry und sqlc) | 2,5–3 Tage |
| 2 Auth + Library                                       | 1,5 Tage   |
| 3 Vertrag + BFF                                        | 1–1,5 Tage |
| 4 Infra, CI, Doku + Neuaufbau in Produktion            | 0,5 Tag    |

## Ergebnis in Zahlen (Erwartung)

- Services: 3 → 2 (`web`, `api`); Toolchains: Node + JVM + Go → Node + Go
- Secrets: `CATALOG_SERVICE_TOKEN`, 2 DB-Passwörter → 1 DB-Passwort (`app`), die API bekommt eine `DATABASE_URL`
- Tabellen: 14 → 10; Migrationen: 11 in 2 Tools → 1 in 1 Tool
- Kein Übernahme-Skript, kein Parallelbetrieb, kein Rollback-Pfad über alte Schemas
- Code: user-api (~1.700 Zeilen Kotlin) und der Großteil des BFF (~1.500 Zeilen TS) fallen weg. Der Go-Service wächst um geschätzt 800–1.000 Zeilen für die Library. Der Katalogcode wird durch die Standardbibliotheken für Token, Rate-Limit und Dedup kleiner.
