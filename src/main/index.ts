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
    const bytes = await host.pdf.htmlToPdf(renderDocumentHtml(doc, doc.customer, data.settings, logo))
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
})
