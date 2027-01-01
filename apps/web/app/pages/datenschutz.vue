<script setup lang="ts">
useSeoMeta({
  title: "Datenschutzerklärung · Unplayd",
  description: "Wie Unplayd personenbezogene Daten verarbeitet und welche Rechte du hast.",
});
</script>

<template>
  <article
    class="mx-auto w-full max-w-176 space-y-8 text-base/relaxed [&_a]:underline [&_a]:underline-offset-4 [&_h2]:mb-3 [&_h2]:text-xl [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-lg [&_p+p]:mt-3"
  >
    <header>
      <h1>Datenschutzerklärung</h1>
      <p class="mt-2 text-sm text-muted-foreground">
        Stand <time datetime="2027-01-01">1. Januar 2027</time>
      </p>
    </header>
    <ClientOnly><ConsentSettings /></ClientOnly>

    <section>
      <h2>Wer für deine Daten verantwortlich ist</h2>
      <address class="not-italic">
        Maximilian Stümpfl<br />
        Schubertstr. 15<br />
        75045 Walzbachtal, Deutschland<br />
        <a href="mailto:dev@justmax.xyz">dev@justmax.xyz</a>
      </address>
      <p class="mt-3">
        Wenn du uns per E-Mail kontaktierst, verwenden wir deine Adresse und den Inhalt deiner
        Nachricht, um dein Anliegen zu beantworten. Wir speichern die Korrespondenz so lange, wie
        wir sie für die Bearbeitung und gegebenenfalls für gesetzliche Aufbewahrungspflichten
        benötigen (Art. 6 Abs. 1 lit. f bzw. lit. c DSGVO).
      </p>
    </section>

    <section>
      <h2>Konto, Bibliothek und geteilte Listen</h2>
      <p>
        Für ein Konto brauchst du eine E-Mail-Adresse. Clerk, Inc. verarbeitet die E-Mail-Adresse,
        Anmeldedaten und Sitzungskennungen. Clerk wickelt auch Bestätigungscodes und das
        Zurücksetzen des Passworts ab. Unplayd speichert die Clerk-Kennung, um dein Konto deiner
        Bibliothek zuzuordnen. Damit kannst du deine Spiele, Spielstatus, Bewertungen,
        Tagebucheinträge, Notizen und Listen speichern. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b
        DSGVO.
      </p>
      <p>
        Wenn du eine Liste freigibst, kann jede Person mit dem Link den Listennamen, die
        Beschreibung und die veröffentlichten Einträge sehen. Auch die Vorschau eines Messengers
        kann Inhalte der Liste abrufen. Du kannst die Freigabe in der Liste beenden.
      </p>
      <p>
        Wir speichern Kontodaten und Inhalte, bis du die Inhalte oder dein Konto löschst. Unter
        <NuxtLink to="/account">Konto</NuxtLink> kannst du dein Konto löschen. Dabei werden deine
        persönlichen Inhalte aus der Anwendungsdatenbank und dein Nutzerkonto bei Clerk gelöscht.
        Eine befristete Löschmarkierung verhindert, dass eine noch gültige Sitzung das Konto neu
        anlegt.
      </p>
      <p>
        <a href="https://clerk.com/legal/privacy">Datenschutzerklärung von Clerk</a>
      </p>
    </section>

    <section>
      <h2>Spieldaten und Suche</h2>
      <p>
        Wenn der lokale Spielekatalog eine Suche nicht ausreichend beantworten kann, sendet unser
        Server den Suchbegriff und die gewählten Filter an IGDB. Suchanfragen können ohne
        Kontozuordnung im Katalog zwischengespeichert werden, damit wiederholte Suchen schneller
        sind. Beim direkten Laden von Covern und Spielbildern erhält der Bilderdienst von IGDB deine
        IP-Adresse und technische Browserdaten. Wir verarbeiten diese Daten, um die angeforderte
        Suche und Spielansicht bereitzustellen (Art. 6 Abs. 1 lit. b DSGVO).
      </p>
    </section>

    <section>
      <h2>Hosting, Betrieb und Sicherungskopien</h2>
      <p>
        Cloudflare, Inc. liefert die Website aus und schützt sie vor Angriffen. Railway Corporation
        betreibt die Anwendung, die Datenbank und die Sicherungskopien. Bei der Auslieferung
        verarbeiten die Dienste IP-Adressen und technische Anfragedaten. Betriebsprotokolle können
        Zeitpunkte, aufgerufene Pfade, Statuscodes und Fehlerkennungen enthalten. Wir nutzen diese
        Daten für einen sicheren, verfügbaren Dienst und zur Fehlersuche (Art. 6 Abs. 1 lit. f
        DSGVO). Die Protokolle laufen nach der jeweiligen Hosting- und Sicherheitseinstellung ab.
      </p>
      <p>
        Wir sichern die Datenbank monatlich. Sicherungskopien können bereits gelöschte Inhalte
        enthalten. Zweimal im Jahr entfernt ein automatischer Lauf Sicherungen, die älter als 183
        Tage sind. Mindestens die jüngste Sicherung bleibt zur Wiederherstellung erhalten.
      </p>
      <p>
        <a href="https://www.cloudflare.com/privacypolicy/">Datenschutzerklärung von Cloudflare</a>
        · <a href="https://railway.com/legal/privacy">Datenschutzerklärung von Railway</a>
      </p>
    </section>

    <section>
      <h2>PostHog für Fehlerdiagnose und Nutzungsstatistik</h2>
      <h3>Serverbetrieb</h3>
      <p>
        Um Unplayd stabil zu betreiben, nutzen wir PostHog Cloud in der EU für technische
        Server-Logs, Fehlerberichte, Stacktraces, Statuscodes, Laufzeiten, Metriken und Kennungen
        für zusammengehörige Anfragen. Dazu gehören auch zusammengefasste Zähler für Funktionen wie
        das Hinzufügen von Spielen. Diese Verarbeitung läuft unabhängig von deiner Browserauswahl
        (Art. 6 Abs. 1 lit. f DSGVO).
      </p>
      <p>
        Zur Fehlersuche können Berichte auch Programmversion, Betriebsumgebung, Dateinamen und
        Zeilennummern sowie technische Datenbank- und Netzwerkfehlercodes enthalten.
      </p>
      <h3>Freiwillige Browserdaten</h3>
      <p>
        Nur mit deiner jeweiligen Einwilligung (Art. 6 Abs. 1 lit. a DSGVO) sendet dein Browser
        Daten für einen oder beide Zwecke an PostHog Cloud in der EU.
      </p>
      <p>
        <strong>Fehlerdiagnose.</strong> Um Browserfehler nachzuvollziehen, erfassen wir Fehlertyp,
        feste Meldungen oder allgemeine Kurzbeschreibungen, Stacktrace, Seitenmuster, Fehlerquelle
        und den gemeldeten Online-Status.
      </p>
      <p>
        <strong>Nutzungsstatistik.</strong> Um Funktionen zu verbessern, zählen wir Seitenaufrufe
        und ausgewählte Aktionen, etwa die Nutzung der Suche.
      </p>
      <p>
        Bei beiden Zwecken leitet unser Server die IP-Adresse und den User-Agent an PostHog weiter.
        PostHog bildet mit weiteren technischen Angaben eine täglich wechselnde Besucherkennung. Wir
        verknüpfen sie nicht mit deinem Konto und nutzen keine Analyse-Cookies oder
        Sitzungsaufzeichnungen.
      </p>
      <p>
        Deine Auswahl und den Zeitpunkt der letzten Entscheidung speichern wir in diesem Browser,
        bis du sie änderst oder die Website-Daten löschst. Im Konto oder oben auf dieser Seite
        kannst du jede Einwilligung jederzeit für die Zukunft widerrufen. Die bisherige Verarbeitung
        bleibt davon unberührt.
      </p>
      <p>
        Für PostHog-Ereignisse wie Seitenaufrufe und Fehlerereignisse gilt eine Frist von 24
        Monaten. PostHog speichert Logs standardmäßig 14 Tage. Für Traces und Metriken gelten die
        Aufbewahrungsfristen des verwendeten Tarifs.
      </p>
      <p>
        <a href="https://posthog.com/privacy">Datenschutzerklärung von PostHog</a>
        · <a href="https://posthog.com/docs/privacy/data-storage">PostHog-Aufbewahrungsfristen</a>
      </p>
    </section>

    <section>
      <h2>Cookies und Browser-Speicher</h2>
      <p>
        Clerk speichert Sitzungsinformationen in deinem Browser, damit du dich anmelden und
        angemeldet bleiben kannst. Die Dauer hängt von der jeweiligen Sitzung ab. Wenn du die
        Einstellung für Einzeltasten-Kürzel änderst, speichert Unplayd deine Auswahl lokal, bis du
        sie änderst oder die Website-Daten löschst. Diese Speicherung dient den von dir
        angeforderten Funktionen (§ 25 Abs. 2 Nr. 2 TDDDG).
      </p>
    </section>

    <section>
      <h2>Verarbeitung außerhalb des Europäischen Wirtschaftsraums</h2>
      <p>
        Auch bei Hosting in der EU können Anbieter oder ihre Unterauftragsverarbeiter Daten in
        anderen Ländern verarbeiten, etwa für Support oder Anmeldung. Für erforderliche
        Drittlandübermittlungen nutzen wir einen anwendbaren Angemessenheitsbeschluss, etwa das
        EU-US Data Privacy Framework bei zertifizierten Empfängern, oder geeignete Garantien wie die
        EU-Standardvertragsklauseln. Über die Kontaktadresse oben kannst du Informationen zu den für
        die jeweilige Übermittlung verwendeten Garantien anfordern.
      </p>
    </section>

    <section>
      <h2>Deine Rechte</h2>
      <p>
        Du kannst Auskunft, Berichtigung, Löschung oder Einschränkung der Verarbeitung verlangen.
        Soweit die Voraussetzungen erfüllt sind, hast du außerdem das Recht auf
        Datenübertragbarkeit. Wenn wir Daten auf Grundlage berechtigter Interessen verarbeiten,
        kannst du aus Gründen, die sich aus deiner besonderen Situation ergeben, widersprechen (Art.
        21 DSGVO). Schreib uns dafür an
        <a href="mailto:dev@justmax.xyz">dev@justmax.xyz</a>.
      </p>
      <p>
        Du kannst dich bei einer Datenschutzaufsichtsbehörde beschweren, zum Beispiel beim
        <a href="https://www.baden-wuerttemberg.datenschutz.de/beschwerde/">
          Landesbeauftragten für den Datenschutz und die Informationsfreiheit Baden-Württemberg </a
        >.
      </p>
    </section>
  </article>
</template>
