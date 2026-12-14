// Rechnungen-Plugin — Zustandsübergänge auf InvoiceData (rein, getestet).
//
// Der Main-Entry liest die Datei, ruft genau eine dieser Funktionen und schreibt zurück.
// Hier sitzen die Regeln, die eine gestellte Rechnung schützen: Nur Entwürfe sind änderbar
// oder löschbar, Nummern vergibt ausschließlich issueDoc(), Stammdaten-Löschungen sind
// gesperrt, solange ein Beleg darauf verweist.

import {
  type BusinessDoc, type Customer, type InvoiceData, type Product, type SellerSettings,
  DEFAULT_SETTINGS, buildCancellation, buildDuplicate, buildInvoiceFromQuote, nextCustomerNumber, nextNumber, todayIso,
  validateForIssue,
} from './model'

export class InvoiceRuleError extends Error {}

const fail = (msg: string): never => { throw new InvoiceRuleError(msg) }

/** Lädt eine (womöglich ältere oder von Hand bearbeitete) Datei tolerant. */
export function normalizeData(raw: unknown): InvoiceData {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<InvoiceData>
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, ...(r.settings ?? {}) },
    customers: Array.isArray(r.customers) ? r.customers : [],
    products: Array.isArray(r.products) ? r.products : [],
    docs: Array.isArray(r.docs) ? r.docs : [],
  }
}

export function saveSettings(data: InvoiceData, settings: Partial<SellerSettings>): InvoiceData {
  return { ...data, settings: { ...data.settings, ...settings } }
}

export function upsertCustomer(data: InvoiceData, c: Customer): InvoiceData {
  if (!c.id) fail('Kunde ohne ID.')
  if (!c.name?.trim()) fail('Der Kunde braucht einen Namen.')
  const existing = data.customers.find(x => x.id === c.id)
  const next: Customer = { ...c, number: existing?.number || c.number || nextCustomerNumber(data.customers) }
  const customers = existing ? data.customers.map(x => (x.id === c.id ? next : x)) : [...data.customers, next]
  return { ...data, customers }
}

export function deleteCustomer(data: InvoiceData, id: string): InvoiceData {
  if (data.docs.some(d => d.customerId === id || d.ordererId === id)) fail('Für diesen Kunden gibt es Belege, er kann nicht gelöscht werden.')
  return { ...data, customers: data.customers.filter(c => c.id !== id) }
}

export function upsertProduct(data: InvoiceData, p: Product): InvoiceData {
  if (!p.id) fail('Leistung ohne ID.')
  if (!p.name?.trim()) fail('Die Leistung braucht eine Bezeichnung.')
  const exists = data.products.some(x => x.id === p.id)
  return { ...data, products: exists ? data.products.map(x => (x.id === p.id ? p : x)) : [...data.products, p] }
}

/** Leistungen sind nur Vorlagen; Belege tragen Kopien der Positionen, darum frei löschbar. */
export function deleteProduct(data: InvoiceData, id: string): InvoiceData {
  return { ...data, products: data.products.filter(p => p.id !== id) }
}

function findDoc(data: InvoiceData, id: string): BusinessDoc {
  return data.docs.find(d => d.id === id) ?? fail('Beleg nicht gefunden.')
}

export function saveDraft(data: InvoiceData, doc: BusinessDoc): InvoiceData {
  if (!doc.id) fail('Beleg ohne ID.')
  const existing = data.docs.find(d => d.id === doc.id)
  if (existing && existing.status !== 'draft') fail('Dieser Beleg ist festgeschrieben und kann nicht mehr geändert werden.')
  // Felder, die nur das Festschreiben setzt, nimmt ein Entwurf nie an.
  const clean: BusinessDoc = { ...doc, status: 'draft', number: undefined, customer: undefined, orderer: undefined, seller: undefined, issuedAt: undefined, paidAt: undefined, pdfPath: undefined }
  const docs = existing ? data.docs.map(d => (d.id === doc.id ? clean : d)) : [...data.docs, clean]
  return { ...data, docs }
}

export function deleteDraft(data: InvoiceData, id: string): InvoiceData {
  const doc = findDoc(data, id)
  if (doc.status !== 'draft') fail('Festgeschriebene Belege werden nicht gelöscht. Eine Rechnung wird storniert.')
  return { ...data, docs: data.docs.filter(d => d.id !== id) }
}

/**
 * Schreibt einen Entwurf fest: prüft Pflichtangaben, vergibt die Nummer, kopiert Verkäufer-
 * und Kundendaten in den Beleg. `pdfPath` setzt der Aufrufer, nachdem das PDF geschrieben ist.
 */
export function issueDoc(data: InvoiceData, id: string, now: Date = new Date()): { data: InvoiceData; doc: BusinessDoc } {
  const doc = findDoc(data, id)
  if (doc.status !== 'draft') fail('Dieser Beleg ist bereits festgeschrieben.')
  const customer = data.customers.find(c => c.id === doc.customerId)
  const errors = validateForIssue(doc, customer, data.settings).filter(i => i.level === 'error')
  if (errors.length) fail(errors.map(e => e.message).join('\n'))
  const orderer = doc.ordererId && doc.ordererId !== doc.customerId ? data.customers.find(c => c.id === doc.ordererId) : undefined
  if (doc.ordererId && doc.ordererId !== doc.customerId && !orderer) fail('Der gewählte Auftraggeber ist nicht mehr unter den Kunden.')
  const year = parseInt(doc.date.slice(0, 4), 10)
  const issued: BusinessDoc = {
    ...doc,
    status: 'issued',
    number: nextNumber(data.docs, doc.kind, year, data.settings),
    customer: { ...customer! },
    orderer: orderer ? { ...orderer } : undefined,
    references: doc.references?.filter(r => r.label.trim() && r.value.trim()),
    seller: { ...data.settings },
    issuedAt: now.toISOString(),
  }
  let docs = data.docs.map(d => (d.id === id ? issued : d))
  // Folgen für den Ursprungsbeleg.
  if (issued.refersToId) {
    docs = docs.map(d => {
      if (d.id !== issued.refersToId) return d
      if (issued.kind === 'cancellation' && d.kind === 'invoice') return { ...d, status: 'cancelled' as const }
      if (issued.kind === 'invoice' && d.kind === 'quote') return { ...d, status: 'invoiced' as const }
      return d
    })
  }
  return { data: { ...data, docs }, doc: issued }
}

export function setPdfPath(data: InvoiceData, id: string, pdfPath: string): InvoiceData {
  return { ...data, docs: data.docs.map(d => (d.id === id ? { ...d, pdfPath } : d)) }
}

const ALLOWED: Record<string, Record<string, string[]>> = {
  invoice: { issued: ['paid'], paid: ['issued'] },
  cancellation: {},
  quote: { issued: ['accepted', 'declined'], accepted: ['issued', 'declined'], declined: ['issued', 'accepted'] },
}

export function setStatus(data: InvoiceData, id: string, status: string, now: Date = new Date()): InvoiceData {
  const doc = findDoc(data, id)
  const allowed = ALLOWED[doc.kind]?.[doc.status] ?? []
  if (!allowed.includes(status)) fail(`Statuswechsel nicht möglich (${doc.status} → ${status}).`)
  const next: BusinessDoc = { ...doc, status: status as BusinessDoc['status'], paidAt: status === 'paid' ? now.toISOString() : status === 'issued' ? undefined : doc.paidAt }
  return { ...data, docs: data.docs.map(d => (d.id === id ? next : d)) }
}

/** Legt die Stornorechnung als Entwurf an; festgeschrieben wird sie über issueDoc(). */
export function createCancellation(data: InvoiceData, id: string, newId: string, now: Date = new Date()): InvoiceData {
  const doc = findDoc(data, id)
  if (doc.kind !== 'invoice' || (doc.status !== 'issued' && doc.status !== 'paid')) fail('Nur gestellte Rechnungen können storniert werden.')
  if (data.docs.some(d => d.kind === 'cancellation' && d.refersToId === id && d.status !== 'draft')) fail('Diese Rechnung ist bereits storniert.')
  // Offenen Storno-Entwurf ersetzen statt einen zweiten anzulegen.
  const docs = data.docs.filter(d => !(d.kind === 'cancellation' && d.refersToId === id && d.status === 'draft'))
  return { ...data, docs: [...docs, buildCancellation(doc, newId, todayIso(now))] }
}

export function createInvoiceFromQuote(data: InvoiceData, id: string, newId: string, now: Date = new Date()): InvoiceData {
  const quote = findDoc(data, id)
  if (quote.kind !== 'quote' || quote.status === 'draft') fail('Nur verschickte Angebote lassen sich abrechnen.')
  return { ...data, docs: [...data.docs, buildInvoiceFromQuote(quote, newId, todayIso(now), data.settings)] }
}

/** Neuer Entwurf aus einem vorhandenen Beleg (auch aus einem festgeschriebenen — der bleibt unberührt). */
export function duplicateDoc(data: InvoiceData, id: string, newId: string, now: Date = new Date()): InvoiceData {
  const doc = findDoc(data, id)
  return { ...data, docs: [...data.docs, buildDuplicate(doc, newId, todayIso(now), data.settings)] }
}
