import { describe, it, expect } from 'vitest'
import { type BusinessDoc, type InvoiceData, DEFAULT_SETTINGS, emptyData } from './model'
import {
  InvoiceRuleError, createCancellation, createInvoiceFromQuote, deleteCustomer, deleteDraft, issueDoc,
  normalizeData, saveDraft, setStatus, upsertCustomer,
} from './store'

const now = new Date('2026-11-15T10:00:00Z')

function base(): InvoiceData {
  let d = emptyData()
  d.settings = { ...DEFAULT_SETTINGS, companyName: 'Muster', street: 'Weg 1', zip: '35037', city: 'Marburg', taxNumber: '012/345' }
  d = upsertCustomer(d, { id: 'c1', number: '', type: 'company', name: 'Kunde GmbH', street: 'Str. 1', zip: '1', city: 'X', country: 'DE' })
  return d
}

const draft = (over: Partial<BusinessDoc> = {}): BusinessDoc => ({
  id: 'd1', kind: 'invoice', status: 'draft', customerId: 'c1', date: '2026-11-15', serviceFrom: '2026-11-10',
  items: [{ name: 'Schulung', quantity: 1, unit: 'Tag', unitCode: 'DAY', unitPrice: 80000, taxCategory: 'S', taxRate: 19 }],
  createdAt: now.toISOString(), ...over,
})

describe('Belegverwaltung', () => {
  it('vergibt Kundennummern', () => {
    expect(base().customers[0].number).toBe('KD-0001')
  })

  it('Entwurf → festgeschrieben mit Nummer und Datenkopie', () => {
    const { data, doc } = issueDoc(saveDraft(base(), draft()), 'd1', now)
    expect(doc.number).toBe('RE-2026-0001')
    expect(doc.status).toBe('issued')
    expect(doc.customer?.name).toBe('Kunde GmbH')
    expect(doc.seller?.taxNumber).toBe('012/345')
    expect(data.docs[0]).toEqual(doc)
  })

  it('ein Entwurf kann keine Nummer oder Kopien einschmuggeln', () => {
    const d = saveDraft(base(), draft({ number: 'RE-2026-9999', status: 'issued' as const }))
    expect(d.docs[0].number).toBeUndefined()
    expect(d.docs[0].status).toBe('draft')
  })

  it('gestellte Rechnungen sind gesperrt', () => {
    const { data } = issueDoc(saveDraft(base(), draft()), 'd1', now)
    expect(() => saveDraft(data, draft())).toThrow(InvoiceRuleError)
    expect(() => deleteDraft(data, 'd1')).toThrow(/storniert/)
    expect(() => issueDoc(data, 'd1', now)).toThrow(/bereits/)
    expect(() => deleteCustomer(data, 'c1')).toThrow(/Belege/)
  })

  it('fehlende Pflichtangaben verhindern das Festschreiben', () => {
    expect(() => issueDoc(saveDraft(base(), draft({ serviceFrom: undefined })), 'd1', now)).toThrow(/Leistungsdatum/)
  })

  it('Storno: eigene Nummer im Rechnungskreis, Original wird storniert', () => {
    let { data } = issueDoc(saveDraft(base(), draft()), 'd1', now)
    data = createCancellation(data, 'd1', 's1', now)
    const res = issueDoc(data, 's1', now)
    expect(res.doc.number).toBe('RE-2026-0002')
    expect(res.doc.refersTo).toBe('RE-2026-0001')
    expect(res.data.docs.find(d => d.id === 'd1')!.status).toBe('cancelled')
    expect(() => createCancellation(res.data, 'd1', 's2', now)).toThrow()
  })

  it('bezahlt markieren und zurücknehmen', () => {
    let { data } = issueDoc(saveDraft(base(), draft()), 'd1', now)
    data = setStatus(data, 'd1', 'paid', now)
    expect(data.docs[0].paidAt).toBe(now.toISOString())
    data = setStatus(data, 'd1', 'issued', now)
    expect(data.docs[0].paidAt).toBeUndefined()
    expect(() => setStatus(data, 'd1', 'draft', now)).toThrow()
  })

  it('Angebot → Rechnung, Angebot gilt nach dem Festschreiben als abgerechnet', () => {
    let { data } = issueDoc(saveDraft(base(), draft({ id: 'q1', kind: 'quote' })), 'q1', now)
    expect(data.docs[0].number).toBe('AN-2026-0001')
    data = createInvoiceFromQuote(data, 'q1', 'i1', now)
    const res = issueDoc(data, 'i1', now)
    expect(res.doc.number).toBe('RE-2026-0001')
    expect(res.data.docs.find(d => d.id === 'q1')!.status).toBe('invoiced')
  })

  it('liest beschädigte oder alte Dateien tolerant', () => {
    const d = normalizeData({ customers: 'kaputt', settings: { companyName: 'X' } })
    expect(d.customers).toEqual([])
    expect(d.settings.companyName).toBe('X')
    expect(d.settings.invoicePrefix).toBe('RE')
  })
})
