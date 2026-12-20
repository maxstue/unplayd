# Unplayd

Persönlicher Game Tracker mit Nuxt-BFF und einer Go-API.

Die Projektdokumentation wird zentral in Linear gepflegt:

- [Unplayd Handbook](https://linear.app/justmax/document/unplayd-handbook-c507394f4486)
- [Getting Started](https://linear.app/justmax/document/unplayd-getting-started-1ffb4410c3d5)
- [Produktbrief](https://linear.app/justmax/document/unplayd-produktbrief-e05a8a5c9405)
- [Technische Architektur & Delivery](https://linear.app/justmax/document/unplayd-technische-architektur-and-delivery-90fd6acaa4f3)
- [Reference](https://linear.app/justmax/document/unplayd-reference-694738ede4dd)
- [Operations](https://linear.app/justmax/document/unplayd-operations-f5e082af98c2)

Alle Anwendungen liegen unter `apps/`: `web` und `api`. Die Umstellung von zwei Backends auf eine API beschreibt [docs/migration-single-go-api.md](./docs/migration-single-go-api.md).

## Tests

- Web-Unit-Tests (Vitest): `vp run @unplayd/web#test:unit`
- Vue-Komponenten in Chromium (Vitest mit Playwright-Provider): `vp run @unplayd/web#test:browser`
- Browserinteraktionen (Playwright): `vp run @unplayd/web#test:e2e`
- Browser installieren: `pnpm --filter @unplayd/web exec playwright install chromium`

Die E2E-Tests starten die echten Nuxt-Seiten und den BFF über eine separate Test-Layer. Clerk sowie User- und Catalog-HTTP-Services werden durch deterministische Test-Fixtures ersetzt. Die Go-Integrationssuiten prüfen die echten Serviceimplementierungen und Produktionsmigrationen gegen PostgreSQL-Testcontainer. Test-Fixtures aktivieren keinen Auth-Bypass in der Produktionsapp.

Bei der Auslieferung zuerst `vp run db:migrate` ausführen.

Der Nuxt-Proxy leitet `/api/*` an die API weiter (`NUXT_API_URL`). Token und API-Aufruf teilen sich standardmäßig fünf Sekunden (`NUXT_API_TIMEOUT_MS`). JSON-Bodies sind auf 64 KiB begrenzt, weil Notizen mit 10.000 Zeichen (gezählt als Unicode-Codepoints) in UTF-8 bis zu 40 KB belegen.

Der Katalog verwendet standardmäßig drei Sekunden Verbindungsaufbau, zwei Sekunden Statement- und eine Sekunde Lock-Timeout. Explizite PostgreSQL-URL-Parameter können diese Werte überschreiben. Migrationen verwenden ein getrenntes Budget für DDL (kein Statement-Timeout, zehn Sekunden Lock-Timeout). Ungültige Providerantworten bleiben wiederholbare Fehler. Such-Cursor speichern den Sortiertitel; bei außergewöhnlich langen Titeln bleibt der Cursor auf 512 Zeichen begrenzt und wird bei Änderungen des Grenztreffers mit 400 ungültig. Dann die Suche ab der ersten Seite neu starten.
