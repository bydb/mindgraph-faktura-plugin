# Faktura — Rechnungs-Plugin für MindGraph Notes

Externes, signiertes Plugin (ID `mindgraph-faktura`). Host-Vertrag: Plugin-API 0.2.3 von `bydb/mindgraph-notes` (`app/packages/plugin-api`), hier als schmale Kopie in `src/host.ts`. Host-Seite dokumentiert in `mindgraph-notes/.claude/rules/plugin-workspace-tabs.md`.

## Aufbau
- `src/model.ts` (Rechnen, Nummern, Pflichtangaben, Platzhalter) und `src/store.ts` (Zustandsübergänge) sind rein und getestet. `src/template.ts` erzeugt das HTML für PDF und Vorschau, jede Eingabe läuft durch `esc()`.
- `src/main/index.ts` ist der **einzige Schreiber** der Belegdatei: lesen → genau ein Übergang aus `store.ts` → schreiben, alle Actions in einer Warteschlange (sonst vergeben zwei schnelle Klicks dieselbe Nummer). Keine Node-Built-ins — der Build verbietet sie, Vault und PDF kommen vom Host.
- `src/renderer/` ist eigenes React in einer eigenen Root (Single-File-ESM). Kein Zugriff auf App-Interna: Aktionen über `host.invoke`, Mail über `host.composeMail`, PDF öffnen über `host.openLink`.
- Ablage: `<Ordner>/rechnungsdaten.json`, PDFs `<Ordner>/JJJJ/`, Angebote `<Ordner>/Angebote/JJJJ/`. Ordner je Rechner in `localStorage` (`mindgraph-faktura:folder`), Standard `Rechnungen`.
- Belegdatei über `host.vault.writeBytes`, nicht `vault.write`: nur der Binärweg legt den Ordner an, sichert die Vorfassung unter `.mindgraph/backups` und schreibt über eine Zwischendatei. `vault.write` scheiterte beim ersten Speichern mit ENOENT.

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
- Zahlungserinnerungen, Logo im Briefkopf, Teilzahlungen.
- Zwei Geräte über den Sync könnten dieselbe Nummer vergeben — Rechnungen nur auf einem Gerät schreiben, bis es eine Sperre gibt.
