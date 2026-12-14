# Faktura — Rechnungs-Plugin für MindGraph Notes

Externes, signiertes Plugin (ID `mindgraph-faktura`). Host-Vertrag: Plugin-API 0.2.4 von `bydb/mindgraph-notes` (`app/packages/plugin-api`), hier als schmale Kopie in `src/host.ts`. Host-Seite dokumentiert in `mindgraph-notes/.claude/rules/plugin-workspace-tabs.md`.

## Aufbau
- `src/model.ts` (Rechnen, Nummern, Pflichtangaben, Platzhalter) und `src/store.ts` (Zustandsübergänge) sind rein und getestet. `src/template.ts` erzeugt das HTML für PDF und Vorschau, jede Eingabe läuft durch `esc()`.
- `src/main/index.ts` ist der **einzige Schreiber** der Belegdatei: lesen → genau ein Übergang aus `store.ts` → schreiben, alle Actions in einer Warteschlange (sonst vergeben zwei schnelle Klicks dieselbe Nummer). Keine Node-Built-ins — der Build verbietet sie, Vault und PDF kommen vom Host.
- `src/renderer/` ist eigenes React in einer eigenen Root (Single-File-ESM). Kein Zugriff auf App-Interna: Aktionen über `host.invoke`, Mail über `host.composeMail`, PDF öffnen über `host.openLink`.
- Ablage: `<Ordner>/rechnungsdaten.json`, PDFs `<Ordner>/JJJJ/`, Angebote `<Ordner>/Angebote/JJJJ/`. Ordner je Rechner in `localStorage` (`mindgraph-faktura:folder`), Standard `Rechnungen`.
- Belegdatei über `host.vault.writeBytes`, nicht `vault.write`: nur der Binärweg legt den Ordner an, sichert die Vorfassung unter `.mindgraph/backups` und schreibt über eine Zwischendatei. `vault.write` scheiterte beim ersten Speichern mit ENOENT.
- **Kundendaten suchen** (`src/companyLookup.ts`, rein und getestet; Actions `searchCompany`/`extractCompany`, schreiben nichts): Zuerst die Websuche der App (`host.web`, API 0.2.4): „<Name> Impressum“, höchstens drei Seiten (`pickPages`: Impressum zuerst, eine je Website, ohne soziale Netzwerke), Ausschnitt um die Anschrift, KI-Auslese gegen die Seite geprüft, Treffer nur bei ≥ 50 % Suchwörtern in Name/Titel/Adresse, mit Quellen-Link. Ergänzend OpenStreetMap (Nominatim, einziger Host in `http.allowedHosts`, höchstens 1 Anfrage/s über die Warteschlange in `main/index.ts`, beschreibender User-Agent ohne Personendaten). Die KI schlägt bei null Treffern nur andere Suchbegriffe vor, sie liefert nie selbst eine Anschrift. Beim eingefügten Text bleibt jedes KI-Feld nur, wenn es wörtlich im Text steht (`groundFields`); feste Muster füllen Lücken und laufen auch ohne Modell. `llm.generate` ohne `allowCloud` — Kundendaten nie an Cloud-Modelle. Grenze: Viele Medienzentren und kleine Firmen fehlen in OSM (zwei Kreismedienzentren geprüft am 16.11.2026: kein Eintrag) — dafür der Weg „Text einfügen“. Mit OSM-Daten kommt die Pflicht zur Quellenangabe (ODbL), steht unter der Trefferliste.

- **Zentrale Rechnungsstelle mit anderem Auftraggeber** (öffentliche Hand): Kunde trägt `addressExtra` (Zusatzzeilen, damit darf die Straße fehlen — Großkunden-PLZ), der Beleg `subject`, `references` (freie Kopfangaben wie Akkreditierungs-Nr.) und `ordererId`. Der Auftraggeber ist ein zweiter Kunde, wird beim Festschreiben als `orderer` kopiert und ist danach nicht löschbar. Anschriftzeilen nur über `addressLines()` aus `model.ts`. „Als neuen Entwurf kopieren“ (`buildDuplicate`) lässt das Leistungsdatum absichtlich leer.

## Regeln, die nicht aufweichen
- **Festgeschrieben bleibt festgeschrieben (GoBD).** Nur Entwürfe sind änderbar oder löschbar; `saveDraft` wirft bei gestellten Belegen und entfernt Nummer, Kopien und Status aus jedem eingehenden Entwurf. Korrektur nur per Stornorechnung (eigene Nummer im selben Kreis, negative Mengen, `refersToId`).
- Beim Festschreiben werden Verkäufer- und Kundendaten in den Beleg kopiert; PDF und Ansicht nutzen die Kopie. Kunden mit Belegen sind nicht löschbar.
- Erst das PDF, dann die Nummer in der Datei: scheitert das PDF, bleibt der Entwurf ein Entwurf.
- **Beträge in Cent, gerundet mit `roundCents`** (symmetrisch um null). `Math.round(-2707.5)` ergibt −2707 — ein Storno zeigte so real −969,57 statt −969,58 € (Test „centgenau“). Steuer je Satz auf die Netto-Summe, nicht je Zeile.
- Rechnungen ohne Leistungsdatum lassen sich nicht festschreiben, auch nicht aus einem Angebot ohne Datum (beabsichtigt).
- Mail wird nur vorbereitet, nie verschickt.

## Prüfen
`npm test`, `npm run typecheck`, `npm run build` (prüft das Renderer-Bundle auf Importe, eval, import.meta). In der App: Testprofil `~/dev/mindgraph-test`, nie der Produktiv-Vault; Installation des Dev-Pakets über „Plugin installieren“ mit `MINDGRAPH_PLUGIN_DEV_KEYRING_PATH`.

## Offen
- XRechnung (UBL/CII) für die öffentliche Hand; Datenmodell trägt Leitweg-ID, UN/ECE-Einheiten, Steuerkategorien S/E. Danach ZUGFeRD.
- Zahlungserinnerungen, Teilzahlungen.
- Zwei Geräte über den Sync könnten dieselbe Nummer vergeben — Rechnungen nur auf einem Gerät schreiben, bis es eine Sperre gibt.
