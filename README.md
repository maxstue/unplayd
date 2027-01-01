# Unplayd

Persönlicher Game Tracker mit Nuxt-BFF und einer Go-API.

Die Projektdokumentation wird zentral in Linear gepflegt:

- [Unplayd Handbook](https://linear.app/justmax/document/unplayd-handbook-c507394f4486)
- [Getting Started](https://linear.app/justmax/document/unplayd-getting-started-1ffb4410c3d5)
- [Produktbrief](https://linear.app/justmax/document/unplayd-produktbrief-e05a8a5c9405)
- [Technische Architektur & Delivery](https://linear.app/justmax/document/unplayd-technische-architektur-and-delivery-90fd6acaa4f3)
- [Reference](https://linear.app/justmax/document/unplayd-reference-694738ede4dd)
- [Operations](https://linear.app/justmax/document/unplayd-operations-f5e082af98c2)

Alle Anwendungen liegen unter `apps/`: `web` und `api`.

## Tests

- Web-Unit-Tests (Vitest): `vp run @unplayd/web#test:unit`
- Vue-Komponenten in Chromium (Vitest mit Playwright-Provider): `vp run @unplayd/web#test:browser`
- Browserinteraktionen (Playwright): `vp run @unplayd/web#test:e2e`
- Browser installieren: `pnpm --filter @unplayd/web exec playwright install chromium`

Die E2E-Tests starten die echten Nuxt-Seiten und den BFF über eine separate Test-Layer. Clerk sowie User- und Catalog-HTTP-Services werden durch deterministische Test-Fixtures ersetzt. Die Go-Integrationssuiten prüfen die echten Serviceimplementierungen und Produktionsmigrationen gegen PostgreSQL-Testcontainer. Test-Fixtures aktivieren keinen Auth-Bypass in der Produktionsapp.

Bei der Auslieferung zuerst `vp run db:migrate` ausführen.

Der Nuxt-Proxy leitet `/api/*` an die API weiter (`NUXT_API_URL`). Token und API-Aufruf teilen sich standardmäßig fünf Sekunden (`NUXT_API_TIMEOUT_MS`). JSON-Bodies sind auf 64 KiB begrenzt, weil Notizen mit 10.000 Zeichen (gezählt als Unicode-Codepoints) in UTF-8 bis zu 40 KB belegen.

Der Katalog verwendet standardmäßig drei Sekunden Verbindungsaufbau, zwei Sekunden Statement- und eine Sekunde Lock-Timeout. Explizite PostgreSQL-URL-Parameter können diese Werte überschreiben. Migrationen verwenden ein getrenntes Budget für DDL (kein Statement-Timeout, zehn Sekunden Lock-Timeout). Ungültige Providerantworten bleiben wiederholbare Fehler. Such-Cursor speichern den Sortiertitel; bei außergewöhnlich langen Titeln bleibt der Cursor auf 512 Zeichen begrenzt und wird bei Änderungen des Grenztreffers mit 400 ungültig. Dann die Suche ab der ersten Seite neu starten.

## Telemetrie

Ohne die folgenden Variablen verlässt nichts die Anwendung. Lokal startet `vp run dev:otel` das Aspire Dashboard (<http://localhost:18888>) und dann `vp run dev` mit Export dorthin. `vp run db:down` beendet auch das Dashboard.

| Variable                                            | App      | Wirkung                                                                                         |
| --------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------- |
| `POSTHOG_PROJECT_TOKEN`                             | API      | Fehler-Logs und Panics gehen an PostHog Error Tracking. `POSTHOG_HOST` ersetzt die EU-Region.   |
| `NUXT_PUBLIC_POSTHOG_KEY`                           | Web      | Seitenaufrufe, Produktereignisse und Fehler aus Browser und Nuxt-Server gehen an PostHog (EU).  |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                       | API, Web | Schaltet den OTLP-Export ein. Für PostHog: `https://eu.i.posthog.com/i`.                        |
| `OTEL_EXPORTER_OTLP_HEADERS`                        | API, Web | Für PostHog: `Authorization=Bearer%20<Projekt-Token>`.                                          |
| `OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE` | API, Web | `delta`, sonst gehen auch ohne Anfragen jede Minute Metriken raus und die Dienste schlafen nie. |
| `OTEL_METRICS_EXPORTER`                             | API, Web | `none` schaltet nur die Metriken ab.                                                            |
| `POSTHOG_PERSONAL_API_KEY`                          | Web      | Nur beim Build: lädt die Sourcemaps des Browsers zu PostHog hoch.                               |

Railway baut Web mit [Railpack](https://railpack.com) aus GitHub, ohne Dockerfile. `POSTHOG_PERSONAL_API_KEY` ist ein persönlicher PostHog-Schlüssel, der nur `error_tracking:write` darf. Schlägt der Upload fehl, bricht der Build ab und die alte Version bleibt online.

Der Browser sendet Ereignisse nur an die eigene Domain (`/ingest/e/`); der Nuxt-Server leitet sie ohne Cookies weiter. Erst nach Zustimmung lädt der Browser PostHog. Fehlerdiagnose und Nutzungsstatistik sind separat widerrufbar. Die Auswahl mit Entscheidungszeitpunkt liegt unter `unplayd-consent-v1` im lokalen Speicher. PostHog ignoriert im Modus `cookieless_mode: "always"` die SDK-Methoden für Opt-in und Opt-out. Daher prüft die App die Auswahl zusätzlich vor dem Versand in `before_send`. Es gibt keine Analytics-Cookies und keine Personenprofile. Suchbegriffe, Notizen und Seitentitel werden nicht übertragen. Im PostHog-Projekt muss „Cookieless server hash mode“ eingeschaltet sein, sonst verwirft PostHog die Browser-Ereignisse.

### Einrichtung

1. PostHog-Projekt in der EU-Region anlegen und „Cookieless server hash mode“ einschalten.
2. Projekt-Token in Railway eintragen: `POSTHOG_PROJECT_TOKEN` (API), `NUXT_PUBLIC_POSTHOG_KEY` (Web) und `OTEL_EXPORTER_OTLP_HEADERS` (beide). Dazu `OTEL_EXPORTER_OTLP_ENDPOINT` für beide setzen.
3. In PostHog einen persönlichen Schlüssel mit dem Recht `error_tracking:write` anlegen und in Railway bei Web als `POSTHOG_PERSONAL_API_KEY` eintragen.

### Fehler nachverfolgen

- **Error Tracking** zeigt Fehler aus Browser, Nuxt-Server (`service: web`) und API (`service: api`). Server-Fehler tragen `requestId` und `traceId`.
- **Traces:** Mit der `traceId` findet man die ganze Anfrage: Nuxt, API, Datenbank und IGDB-Aufrufe sind eigene Spans.
- **Logs** tragen dieselbe `requestId` und `traceId`. Die `requestId` steht auch in jeder Fehlerantwort und im Header `X-Request-ID`.
- **Metrics** zeigen Anzahl, Dauer und Statuscodes der Anfragen je Route (`http.server.request.duration`), der IGDB-Aufrufe (`http.client.request.duration`) und der Datenbankabfragen (`db.client.operation.duration`). Sie gehen höchstens einmal pro Minute raus und nur nach Aktivität, damit Railway die Dienste schlafen legen kann.
- **Nutzung** zählt die API ebenfalls unter Metrics, ohne Nutzer und Spiel. Anders als die ähnlichen Produktereignisse aus dem Browser hängen diese Zahlen nicht von Blockern ab:
  - `unplayd.next_game.draws`: Würfe, mit `found` (Spiel gefunden) und `redraw` (statt des gezogenen Spiels ein anderes gewünscht)
  - `unplayd.library.games_added`: hinzugefügte Spiele nach `ownership`
  - `unplayd.library.status_changes`: Statuswechsel nach neuem `status`
  - `unplayd.library.evenings_logged`: Tagebucheinträge, mit `note` (mit Notiz)
  - `unplayd.lists.created` und `unplayd.lists.shared`: angelegte und per Link freigegebene Listen
- **Railway-Logs** erfassen stdout und stderr der Dienste. Logs, Traces und Metriken aus dem OTLP-Export gehen direkt an den konfigurierten PostHog-Endpunkt.

Eigene Webfehler verwenden `diagnosticError` mit festem Text ohne Variablen. Keine Nutzereingaben oder Geheimnisse in Fehlermeldungen schreiben. Bei fremden Fehlern bleibt nur ein bekannter technischer Präfix oder ein Hinweis auf Route oder Fehlerquelle. Für Browserfehler kommen Routenmuster, Fehlerquelle und Online-Status hinzu. Die API verwendet die feste Log-Meldung. API-Logs erfassen für die Diagnose Fehlertypen, PostgreSQL-Fehlercodes oder den Status des Spieleanbieters. Die API schreibt dabei keine rohen Exception- und Panic-Texte in die Anwendungslogs. API-Traces lassen Query-Strings, Fehlertexte und Client- sowie Peer-IP-Adressen weg. Die Telemetrie maskiert die geheimen IDs in Freigabelinks. Aktiviere in PostHog unter **Settings → Logs** die Option **Scrub PII in Logs at ingestion**. PostHog maskiert damit bekannte sensible Muster in den eingehenden Logs vor dem Speichern.

### Kosten

Freikontingent pro Monat und Organisation ([Preise](https://posthog.com/pricing), Stand 24.12.2026): 100.000 Fehler, 10 GB Logs und 1 Mio. Analytics-Ereignisse. Logs bleiben standardmäßig 14 Tage gespeichert. Für Traces nennt die Preisseite kein eigenes Kontingent.

### Datenschutzprüfung der Telemetrie

- **Serverbetrieb.** Ziel ist es, Ausfälle, fehlerhafte Deployments und langsame Abhängigkeiten zu erkennen. Reine Zähler reichen zur Zuordnung einzelner Ausfälle nicht aus. Request- und Trace-IDs verbinden die beteiligten Dienste. Die Kennungen und Zeitstempel können eine Zuordnung ermöglichen. Das Risiko begrenzen wir durch feste Meldungen, reduzierte Stacktraces und den Verzicht auf Kontokennungen und Anfrageinhalte in den Diagnosefeldern. Für die Interessenabwägung sind insbesondere Zugriffsrechte, Löschfristen und die Erforderlichkeit der separaten Funktionszähler zu überprüfen.
- **Diagnose.** Railway liefert Commit und Umgebung über `RAILWAY_GIT_COMMIT_SHA` und `RAILWAY_ENVIRONMENT_NAME`. Bei der Web-App müssen sie auch beim Build gesetzt sein. API-Fehler enthalten je nach Ursache SQLSTATE, Schemaobjektnamen, Netzwerkoperation und Timeout-Status. Bei unerwarteten API-Fehlern zeigt der Trace die Aufrufkette am Fehlerhandler als Dateinamen und Zeilen.
- **Einwilligung.** Die Version steht im Speicherschlüssel. Bei geänderten Zwecken Version erhöhen. Der lokale Zeitstempel ist löschbar und kein zentraler Einwilligungsnachweis. Browserdiagnose und Statistik bleiben unabhängig. Session Replay bleibt deaktiviert.
- **Aufbewahrung.** Im EU-Projekt 413474 gilt für Events die [Standardfrist](https://posthog.com/docs/data/events-retention) von 24 Monaten. Vor Freigabe mit dem tatsächlichen Bedarf abgleichen. Effektive Fristen für Logs, Traces, Metriken und Railway separat prüfen. Beim Deployment einen Testfehler ohne Nutzerdaten über die Trace-ID bis zum Log verfolgen und die exportierten Felder kontrollieren.
