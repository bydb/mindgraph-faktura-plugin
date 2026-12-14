# Faktura für MindGraph Notes

Kunden, Leistungen, Angebote und Rechnungen direkt in MindGraph Notes. Rechnungen werden als PDF im Vault abgelegt und über den Mail-Client von MindGraph verschickt. Abgeschickt wird immer von Hand.

## Was das Plugin kann

- **Kunden**: Firma, Privatperson oder öffentliche Hand, mit Ansprechpartner, Rechnungs-Mail, USt-IdNr. und Leitweg-ID
- **Kundendaten suchen**: Name eingeben, die Anschrift kommt aus OpenStreetMap; oder Impressum, Signatur oder Briefkopf einfügen, die lokale KI trägt Name, Anschrift, Mail, Telefon und USt-IdNr. ein. Übernommen wird nur, was in der Quelle steht. Gespeichert wird erst nach Prüfung
- **Leistungen**: z. B. Beratung je Stunde oder Schulung je Tag, mit 19 %, 7 % oder steuerfrei samt Hinweistext
- **Angebote → Rechnungen**: fortlaufende Nummern je Jahr (`RE-2026-0001`, `AN-2026-0001`), Rechnung aus Angebot per Klick
- **Zentrale Rechnungsstellen**: Zusatzzeilen in der Anschrift (Buchungskreis, Dienststelle), abweichender Auftraggeber, Betreff und freie Angaben im Kopf (z. B. Akkreditierungs-Nr.); ein Beleg lässt sich als neuer Entwurf kopieren
- **Festschreiben**: Pflichtangaben nach § 14 UStG werden vorher geprüft; danach ist der Beleg gesperrt. Korrektur nur per Stornorechnung
- **PDF** nach DIN 5008 (Fensterkuvert), Kleinunternehmer-Hinweis nach § 19 UStG
- **Übersicht**: offene und überfällige Rechnungen, Jahresumsatz, Status bezahlt

Die Daten liegen im Vault unter `Rechnungen/` (Ordner einstellbar): `rechnungsdaten.json`, PDFs nach Jahr, Angebote unter `Angebote/`. Nichts verlässt den Rechner außer der Mail, die Sie selbst senden, und dem Suchbegriff einer Firmensuche (an den in MindGraph eingerichteten Suchanbieter und an OpenStreetMap; gefundene Seiten ruft MindGraph ab). Das Auslesen eingefügter Texte läuft über das lokale Modell der App; Cloud-Modelle sind dafür gesperrt.

> Keine Steuerberatung. Bitte die steuerlichen Angaben (Pflichtangaben, Steuerbefreiungen, E-Rechnungspflicht) mit Ihrer Steuerberatung abgleichen.

## Voraussetzungen

MindGraph Notes **1.4.1** oder neuer, also mit Plugin-API **0.2.4** (Arbeitsbereich-Tabs, `invoke`, `composeMail`, Websuche für Plugins). Ältere Versionen lehnen das Plugin bei der Installation ab. Für die Firmensuche im Netz muss in MindGraph das Modul Webrecherche eingeschaltet und ein Suchanbieter eingerichtet sein; ohne sie sucht das Plugin nur bei OpenStreetMap.

## Entwicklung

```bash
npm ci            # .npmrc setzt legacy-peer-deps (npm-Fehler „edgesOut“ beim Peer-Auflösen)
npm test          # Rechenlogik, Belegverwaltung, PDF-Vorlage
npm run typecheck
npm run build     # → dist/manifest.json, main.js, renderer.js, styles.css
```

Testpaket mit Entwicklungsschlüssel (liegt außerhalb des Repos, wird nie committet):

```bash
node scripts/pack.mjs ~/dev/.mindgraph-plugin-devkeys/<dev-key>.json releases/mindgraph-faktura-<v>-dev.mgxplugin
```

Die Dev-App akzeptiert es nur mit `MINDGRAPH_PLUGIN_DEV_KEYRING_PATH`. Offizielle Releases werden zentral im Workflow „Sign Plugin Release“ von `bydb/mindgraph-notes` gebaut und signiert; der Produktionsschlüssel ist diesem Repo nie zugänglich.

## Release

1. Version in `package.json` **und** `manifest.json` gleich setzen (der Build bricht sonst ab)
2. Commit, Tag `v<version>`, pushen
3. In `bydb/mindgraph-notes`: `gh workflow run plugin-release-sign.yml -f repo=bydb/mindgraph-faktura-plugin -f tag=v<version> -f commit_sha=<sha>` (wartet auf Freigabe im Environment `release-signing`)
4. Signiertes Artefakt herunterladen und als `mindgraph-faktura-<version>.mgxplugin` an das GitHub-Release hängen
