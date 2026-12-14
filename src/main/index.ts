// Faktura — Main-Entry. Einziger Schreiber der Belegdatei.
//
// Jede Action: Datei lesen → genau ein Zustandsübergang aus store.ts → zurückschreiben.
// Die Actions laufen nacheinander (Warteschlange), damit zwei schnelle Klicks nicht dieselbe
// Nummer vergeben. Beim Festschreiben entsteht zuerst das PDF; erst wenn es im Vault liegt,
// wird die Nummer in der Datei verbraucht — schlägt das PDF fehl, bleibt der Entwurf Entwurf.
//
// Importiert NIE rohes fs/electron (der Build verbietet es): Vault und PDF laufen über den Host.

import { definePluginMain } from '../host'
import { type BusinessDoc, type Customer, type InvoiceData, type Product, type SellerSettings, LOGO_MAX_BYTES, detectLogoMime, isLogoFileName, logoFileName, pdfFileName, pdfRelPath } from '../model'
import { renderDocumentHtml } from '../template'
import * as store from '../store'
import {
  type CompanyCandidate, type CompanyFields, EXTRACT_MAX_CHARS, LOOKUP_USER_AGENT, NOMINATIM_MIN_INTERVAL_MS,
  buildExtractPrompt, buildNominatimUrl, buildQueryPrompt, excerptForAddress, extractByPattern, groundFields, isComplete,
  mergeExtraction, parseExtraction, parseNominatim, parseQuerySuggestions, pickPages, queryOverlap, queryVariants, rankCandidates,
} from '../companyLookup'

/** KI-Fehler in einem Satz, den man im Formular versteht. */
function aiProblem(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  if (/Kein Ollama-Modell/i.test(msg)) return 'Keine KI verfügbar: In MindGraph ist kein Modell ausgewählt (Einstellungen → KI).'
  if (/Cloud-Modell/i.test(msg)) return 'Keine KI verfügbar: Das gewählte Modell läuft in der Cloud. Kundendaten gehen nur an ein lokales Modell.'
  if (/fetch failed|ECONNREFUSED|Ollama Fehler/i.test(msg)) return 'Keine KI verfügbar: Ollama antwortet nicht.'
  return `KI nicht verfügbar: ${msg}`
}

export const PLUGIN_ID = 'mindgraph-faktura'
export const DATA_FILE = 'rechnungsdaten.json'

/** Vault-relativer Ordner ohne Ausbruch: keine absoluten Pfade, kein `..`. */
export function safeFolder(folder: string): string {
  const f = String(folder ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!f || f.split('/').some(seg => seg === '..' || seg === '.' || seg === '') || /^[a-zA-Z]:/.test(f)) {
    throw new Error('Ungültiger Ordner für Rechnungen.')
  }
  return f
}

/** Base64 ohne Node-Buffer (der Typraum des Plugins kennt nur Web-APIs). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export default definePluginMain({ id: PLUGIN_ID }, ({ host, actions }) => {
  host.log('register')
  const A = (name: string): string => `${PLUGIN_ID}.${name}`

  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn)
    queue = run.catch(() => undefined)
    return run
  }

  const load = async (folder: string): Promise<InvoiceData> => {
    const rel = `${folder}/${DATA_FILE}`
    if (!(await host.vault.exists(rel))) return store.normalizeData({})
    const text = await host.vault.read(rel)
    try {
      return store.normalizeData(JSON.parse(text))
    } catch {
      // Nie über eine unlesbare Datei schreiben — sonst wären alle Belege weg.
      throw new Error(`${rel} ist kein gültiges JSON. Bitte die Datei prüfen (Sicherungen unter .mindgraph/backups).`)
    }
  }

  // Über den Binärweg: legt den Ordner an, sichert die Vorfassung unter .mindgraph/backups
  // und schreibt über eine Zwischendatei — nie eine halb geschriebene Belegdatei.
  const save = async (folder: string, data: InvoiceData): Promise<void> => {
    await host.vault.writeBytes(`${folder}/${DATA_FILE}`, new TextEncoder().encode(JSON.stringify(data, null, 2)))
  }

  /** Lesen → Übergang → Schreiben, serialisiert. */
  const mutate = (payload: unknown, fn: (d: InvoiceData) => InvoiceData | Promise<InvoiceData>): Promise<InvoiceData> =>
    serial(async () => {
      const folder = safeFolder((payload as { folder: string }).folder)
      const next = await fn(await load(folder))
      await save(folder, next)
      return next
    })

  /** Logo als data:-Adresse, oder undefined. Fehlt die Datei oder ist sie kein Bild, gibt es kein Logo
   *  statt eines Fehlers — ein Beleg soll nicht am Logo scheitern; die Firmendaten zeigen den Zustand. */
  const readLogo = async (folder: string, file: string | undefined): Promise<string | undefined> => {
    if (!isLogoFileName(file)) return undefined
    const rel = `${folder}/${file}`
    try {
      if (!(await host.vault.exists(rel))) return undefined
      const bytes = await host.vault.readBytes(rel)
      const mime = detectLogoMime(bytes)
      if (!mime || bytes.length > LOGO_MAX_BYTES) return undefined
      return `data:${mime};base64,${bytesToBase64(bytes)}`
    } catch (err) {
      host.log(`Logo nicht lesbar: ${err instanceof Error ? err.message : String(err)}`)
      return undefined
    }
  }

  const writePdf = async (folder: string, data: InvoiceData, doc: BusinessDoc): Promise<string> => {
    const logo = await readLogo(folder, (doc.seller ?? data.settings).logoFile)
    const bytes = await host.pdf.htmlToPdf(renderDocumentHtml(doc, doc.customer, data.settings, logo, doc.orderer))
    let rel = pdfRelPath(doc, doc.customer, folder)
    // Nie ein vorhandenes PDF überschreiben (z.B. von Hand angelegte Datei gleichen Namens).
    for (let n = 2; await host.vault.exists(rel); n++) rel = rel.replace(/( \(\d+\))?\.pdf$/, ` (${n}).pdf`)
    await host.vault.writeBytes(rel, bytes)
    return rel
  }

  const issue = async (folder: string, data: InvoiceData, id: string): Promise<InvoiceData> => {
    const res = store.issueDoc(data, id)
    const pdf = await writePdf(folder, res.data, res.doc)
    return store.setPdfPath(res.data, id, pdf)
  }

  actions.register(A('load'), (p) => serial(() => load(safeFolder((p as { folder: string }).folder))))
  // Das Logo setzt nur setLogo/removeLogo — ein Formular mit älterem Stand soll es nicht zurückdrehen.
  actions.register(A('saveSettings'), (p) => mutate(p, d => {
    const { logoFile: _ignored, ...settings } = (p as { settings: Partial<SellerSettings> }).settings
    return store.saveSettings(d, settings)
  }))
  actions.register(A('upsertCustomer'), (p) => mutate(p, d => store.upsertCustomer(d, (p as { customer: Customer }).customer)))
  actions.register(A('deleteCustomer'), (p) => mutate(p, d => store.deleteCustomer(d, (p as { id: string }).id)))
  actions.register(A('upsertProduct'), (p) => mutate(p, d => store.upsertProduct(d, (p as { product: Product }).product)))
  actions.register(A('deleteProduct'), (p) => mutate(p, d => store.deleteProduct(d, (p as { id: string }).id)))
  actions.register(A('saveDraft'), (p) => mutate(p, d => store.saveDraft(d, (p as { doc: BusinessDoc }).doc)))
  actions.register(A('deleteDraft'), (p) => mutate(p, d => store.deleteDraft(d, (p as { id: string }).id)))
  actions.register(A('setStatus'), (p) => {
    const { id, status } = p as { id: string; status: string }
    return mutate(p, d => store.setStatus(d, id, status))
  })
  actions.register(A('issue'), (p) => {
    const { folder, id } = p as { folder: string; id: string }
    return mutate(p, d => issue(safeFolder(folder), d, id))
  })
  // Storno in einem Schritt: Storno-Entwurf anlegen und sofort festschreiben.
  actions.register(A('cancel'), (p) => {
    const { folder, id } = p as { folder: string; id: string }
    return mutate(p, async d => {
      const newId = globalThis.crypto.randomUUID()
      return issue(safeFolder(folder), store.createCancellation(d, id, newId), newId)
    })
  })
  actions.register(A('fromQuote'), async (p) => {
    const newId = globalThis.crypto.randomUUID()
    const data = await mutate(p, d => store.createInvoiceFromQuote(d, (p as { id: string }).id, newId))
    return { data, newId }
  })
  actions.register(A('duplicate'), async (p) => {
    const newId = globalThis.crypto.randomUUID()
    const data = await mutate(p, d => store.duplicateDoc(d, (p as { id: string }).id, newId))
    return { data, newId }
  })
  actions.register(A('setLogo'), (p) => {
    const { base64 } = p as { folder: string; base64: string }
    return mutate(p, async d => {
      const folder = safeFolder((p as { folder: string }).folder)
      const bytes = base64ToBytes(base64)
      if (bytes.length > LOGO_MAX_BYTES) throw new Error('Das Logo ist größer als 1 MB. Bitte eine kleinere Datei wählen.')
      const mime = detectLogoMime(bytes)
      if (!mime) throw new Error('Das Logo muss eine PNG-, JPEG-, WebP- oder SVG-Datei sein.')
      const file = logoFileName(mime)
      await host.vault.writeBytes(`${folder}/${file}`, bytes)
      return store.saveSettings(d, { logoFile: file })
    })
  })
  // Entfernt nur den Verweis; die Datei bleibt im Ordner (vorhandene PDFs sind davon unberührt).
  actions.register(A('removeLogo'), (p) => mutate(p, d => store.saveSettings(d, { logoFile: undefined })))
  actions.register(A('readLogo'), (p) =>
    serial(async () => {
      const folder = safeFolder((p as { folder: string }).folder)
      const data = await load(folder)
      return { dataUrl: (await readLogo(folder, data.settings.logoFile)) ?? null }
    }))
  actions.register(A('readPdf'), (p) =>
    serial(async () => {
      const { folder, id } = p as { folder: string; id: string }
      const data = await load(safeFolder(folder))
      const doc = data.docs.find(d => d.id === id)
      if (!doc?.pdfPath) throw new Error('Zu diesem Beleg gibt es noch kein PDF.')
      const bytes = await host.vault.readBytes(doc.pdfPath)
      return { base64: bytesToBase64(bytes), fileName: pdfFileName(doc, doc.customer) }
    }))

  // ─── Firmensuche ───────────────────────────────────────────────────────────
  // Schreibt nichts: Das Formular zeigt die Treffer, der Nutzer prüft und speichert selbst.

  // Nominatim erlaubt eine Anfrage pro Sekunde; alle Suchen laufen nacheinander mit Abstand.
  let osmQueue: Promise<unknown> = Promise.resolve()
  let lastOsmAt = 0
  const osmSearch = (query: string): Promise<CompanyCandidate[]> => {
    const run = osmQueue.then(async () => {
      const wait = lastOsmAt + NOMINATIM_MIN_INTERVAL_MS - Date.now()
      if (wait > 0) await new Promise(r => setTimeout(r, wait))
      lastOsmAt = Date.now()
      const res = await host.http.fetch(buildNominatimUrl(query), {
        headers: { 'User-Agent': LOOKUP_USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      })
      if (res.status === 429) throw new Error('OpenStreetMap bittet um eine Pause. Bitte in einer Minute erneut suchen.')
      if (!res.ok) throw new Error(`OpenStreetMap antwortet nicht (Status ${res.status}).`)
      return parseNominatim(await res.json())
    })
    osmQueue = run.catch(() => undefined)
    return run
  }

  /** Liest Anschrift aus Text: KI (gegen den Text geprüft) zuerst, feste Muster füllen Lücken. */
  const readAddress = async (text: string, wanted?: string): Promise<{ fields: CompanyFields; source: ReturnType<typeof mergeExtraction>['source']; aiNote: string | null }> => {
    let ai: CompanyFields = {}
    let aiNote: string | null = null
    try {
      ai = groundFields(parseExtraction(await host.llm.generate(buildExtractPrompt(text, wanted), { temperature: 0, maxTokens: 400 })), text)
    } catch (err) {
      aiNote = aiProblem(err)
    }
    return { ...mergeExtraction(ai, extractByPattern(text)), aiNote }
  }

  /**
   * Websuche der App (API ≥0.2.4): „<Name> Impressum“ suchen, bis zu drei Seiten lesen, Anschrift
   * auslesen. Jedes Feld steht wörtlich auf der gelesenen Seite; der Treffer nennt die Seite.
   */
  const webLookup = async (query: string): Promise<{ candidates: CompanyCandidate[]; note: string | null; aiNote: string | null }> => {
    if (!host.web) return { candidates: [], note: 'Diese MindGraph-Version bietet Plugins keine Websuche an — gesucht wird nur bei OpenStreetMap.', aiNote: null }
    let hits
    try {
      hits = await host.web.search(`${query} Impressum`)
    } catch (err) {
      return { candidates: [], note: err instanceof Error ? err.message : String(err), aiNote: null }
    }
    const candidates: CompanyCandidate[] = []
    let aiNote: string | null = null
    for (const url of pickPages(query, hits)) {
      try {
        const page = await host.web.fetchPage(url, { maxChars: 20_000 })
        const text = excerptForAddress(page.text)
        const r = await readAddress(text, query)
        aiNote = aiNote ?? r.aiNote
        const f = r.fields
        if (!f.street && !f.zip) continue
        if (queryOverlap(query, `${f.name ?? ''} ${page.title} ${page.finalUrl}`) < 0.5) continue
        candidates.push({
          ...f,
          name: f.name || page.title,
          label: [f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
          origin: 'web',
          sourceUrl: page.finalUrl,
        })
        if (isComplete(f)) break
      } catch (err) {
        host.log(`Seite nicht lesbar (${url}): ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    return { candidates, note: null, aiNote }
  }

  actions.register(A('searchCompany'), async (p) => {
    const query = String((p as { query: string }).query ?? '').trim().slice(0, 200)
    if (query.length < 2) throw new Error('Bitte einen Namen eingeben.')
    const web = await webLookup(query)
    const tried: string[] = []
    // OSM ergänzt immer: findet die Websuche nichts oder ist sie aus, bleibt OSM die Quelle.
    let osm: CompanyCandidate[] = []
    let usedQuery: string | null = null
    for (const q of queryVariants(query)) {
      tried.push(q)
      osm = rankCandidates(query, await osmSearch(q).catch(() => []))
      if (osm.length) { usedQuery = q; break }
    }
    const base = { webNote: web.note, aiNote: web.aiNote }
    if (web.candidates.length || osm.length) {
      return { ...base, candidates: [...web.candidates, ...osm.map(c => ({ ...c, origin: 'osm' as const }))], usedQuery, tried }
    }
    // Nichts gefunden: Die KI schlägt andere Suchbegriffe vor. Die Daten kommen weiter nur aus OSM.
    let suggestions: string[] = []
    let aiNote: string | null = null
    try {
      suggestions = parseQuerySuggestions(await host.llm.generate(buildQueryPrompt(query), { temperature: 0.2, maxTokens: 200 }), tried)
    } catch (err) {
      aiNote = aiProblem(err)
    }
    for (const q of suggestions) {
      tried.push(q)
      const found = rankCandidates(query, await osmSearch(q))
      if (found.length) return { ...base, aiNote: null, candidates: found.map(c => ({ ...c, origin: 'osm' as const })), usedQuery: q, tried }
    }
    return { ...base, aiNote: aiNote ?? base.aiNote, candidates: [], usedQuery: null, tried }
  })

  actions.register(A('extractCompany'), async (p) => {
    const text = String((p as { text: string }).text ?? '').slice(0, EXTRACT_MAX_CHARS)
    if (!text.trim()) throw new Error('Bitte zuerst einen Text einfügen.')
    return readAddress(text)
  })
})
