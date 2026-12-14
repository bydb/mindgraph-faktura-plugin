// Faktura — Renderer-Anbindung: eigene Main-Actions über host.invoke, Mailübergabe über host.composeMail.
// Kein Zugriff auf App-Interna: alles läuft über den Host-Vertrag (API ≥0.2.3).

import { createContext, useContext } from 'react'
import type { RendererHost } from '../host'
import type { CompanyCandidate, CompanyFields } from '../companyLookup'
import { type BusinessDoc, type Customer, type InvoiceData, type Product, type SellerSettings, DEFAULT_FOLDER, docLabel, fillPlaceholders } from '../model'

export const PLUGIN_ID = 'mindgraph-faktura'

export const HostContext = createContext<RendererHost | null>(null)

export function useHost(): RendererHost {
  const h = useContext(HostContext)
  if (!h) throw new Error('Faktura: Host fehlt')
  return h
}

/** Firmenlogo als data:-Adresse für die Vorschau; '' = kein Logo. Geladen in InvoicesView. */
export const LogoContext = createContext<string>('')

export function useLogo(): string {
  return useContext(LogoContext)
}

export type Api = ReturnType<typeof makeApi>

export const ApiContext = createContext<Api | null>(null)

export function useApi(): Api {
  const a = useContext(ApiContext)
  if (!a) throw new Error('Faktura: Api fehlt')
  return a
}

export function makeApi(host: RendererHost) {
  const call = <T = InvoiceData>(action: string, payload: Record<string, unknown>): Promise<T> => {
    if (!host.invoke) throw new Error('Diese MindGraph-Version ist zu alt für Faktura (Plugin-API 0.2.3 nötig).')
    return host.invoke<T>(`${PLUGIN_ID}.${action}`, payload)
  }
  return {
    load: (folder: string) => call('load', { folder }),
    saveSettings: (folder: string, settings: SellerSettings) => call('saveSettings', { folder, settings }),
    upsertCustomer: (folder: string, customer: Customer) => call('upsertCustomer', { folder, customer }),
    deleteCustomer: (folder: string, id: string) => call('deleteCustomer', { folder, id }),
    upsertProduct: (folder: string, product: Product) => call('upsertProduct', { folder, product }),
    deleteProduct: (folder: string, id: string) => call('deleteProduct', { folder, id }),
    saveDraft: (folder: string, doc: BusinessDoc) => call('saveDraft', { folder, doc }),
    deleteDraft: (folder: string, id: string) => call('deleteDraft', { folder, id }),
    issue: (folder: string, id: string) => call('issue', { folder, id }),
    setStatus: (folder: string, id: string, status: string) => call('setStatus', { folder, id, status }),
    cancel: (folder: string, id: string) => call('cancel', { folder, id }),
    fromQuote: (folder: string, id: string) => call<{ data: InvoiceData; newId: string }>('fromQuote', { folder, id }),
    duplicate: (folder: string, id: string) => call<{ data: InvoiceData; newId: string }>('duplicate', { folder, id }),
    setLogo: (folder: string, base64: string) => call('setLogo', { folder, base64 }),
    removeLogo: (folder: string) => call('removeLogo', { folder }),
    readLogo: (folder: string) => call<{ dataUrl: string | null }>('readLogo', { folder }),
    readPdf: (folder: string, id: string) => call<{ base64: string; fileName: string }>('readPdf', { folder, id }),
    searchCompany: (query: string) =>
      call<{ candidates: CompanyCandidate[]; usedQuery: string | null; tried: string[]; aiNote: string | null; webNote: string | null }>('searchCompany', { query }),
    extractCompany: (text: string) =>
      call<{ fields: CompanyFields; source: Partial<Record<keyof CompanyFields, 'ki' | 'muster'>>; aiNote: string | null }>('extractCompany', { text }),
  }
}

export function newId(): string {
  return crypto.randomUUID()
}

// ─── Ablageordner (je Rechner, nicht im Vault) ───────────────────────────────

const FOLDER_KEY = `${PLUGIN_ID}:folder`

export function readFolder(): string {
  try {
    return localStorage.getItem(FOLDER_KEY)?.trim() || DEFAULT_FOLDER
  } catch {
    return DEFAULT_FOLDER
  }
}

export function writeFolder(folder: string): void {
  try {
    localStorage.setItem(FOLDER_KEY, folder)
  } catch {
    /* ohne Speicher bleibt es beim Standardordner */
  }
}

// ─── Mail ────────────────────────────────────────────────────────────────────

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

/** Öffnet das Schreibfenster mit Empfänger, Betreff, Text und PDF. Abgeschickt wird von Hand. */
export async function openMailWithPdf(host: RendererHost, api: Api, folder: string, doc: BusinessDoc, data: InvoiceData): Promise<void> {
  if (!host.composeMail) throw new Error('Diese MindGraph-Version kann noch keine Mail aus Plugins vorbereiten.')
  const customer = doc.customer ?? data.customers.find(c => c.id === doc.customerId)
  const seller = doc.seller ?? data.settings
  const pdf = await api.readPdf(folder, doc.id)
  await host.composeMail({
    to: customer?.email ? [{ name: customer.contactPerson || customer.name, address: customer.email }] : [],
    subject: fillPlaceholders(seller.mailSubject || '{art} {nummer}', doc, seller, customer),
    body: fillPlaceholders(seller.mailBody || '', doc, seller, customer),
    attachments: [{ name: pdf.fileName, bytes: base64ToBytes(pdf.base64) }],
  })
}

export function describeDoc(doc: BusinessDoc): string {
  return `${docLabel(doc.kind)} ${doc.number ?? '(Entwurf)'}`
}
