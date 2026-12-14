import { describe, it, expect } from 'vitest'
import {
  type BusinessDoc, type Customer, type LineItem, DEFAULT_SETTINGS,
  addDays, addressLines, buildCancellation, buildDuplicate, buildInvoiceFromQuote, computeTotals, fillPlaceholders, formatMoney,
  detectLogoMime, isLogoFileName, logoFileName,
  nextCustomerNumber, nextNumber, parseMoney, parseQuantity, pdfRelPath, validateForIssue,
} from './model'
import { renderDocumentHtml } from './template'

const item = (over: Partial<LineItem> = {}): LineItem => ({
  name: 'Beratung', quantity: 1, unit: 'Stunde', unitCode: 'HUR', unitPrice: 9500,
  taxCategory: 'S', taxRate: 19, ...over,
})

const seller = {
  ...DEFAULT_SETTINGS,
  companyName: 'Muster Beratung', street: 'Weg 1', zip: '35037', city: 'Marburg', taxNumber: '012/345/67890',
}

const customer: Customer = {
  id: 'c1', number: 'KD-0001', type: 'company', name: 'Beispiel GmbH',
  street: 'Straße 2', zip: '60311', city: 'Frankfurt', country: 'DE',
}

const doc = (over: Partial<BusinessDoc> = {}): BusinessDoc => ({
  id: 'd1', kind: 'invoice', status: 'draft', customerId: 'c1', date: '2026-11-15',
  serviceFrom: '2026-11-10', items: [item()], createdAt: '2026-11-15T10:00:00Z', ...over,
})

describe('computeTotals', () => {
  it('rechnet Steuer je Satz auf die Netto-Summe', () => {
    const t = computeTotals([item({ quantity: 1.5 }), item({ unitPrice: 333 }), item({ taxRate: 7, unitPrice: 1000 })], false)
    expect(t.net).toBe(14250 + 333 + 1000)
    expect(t.groups.find(g => g.rate === 19)!.tax).toBe(Math.round((14250 + 333) * 0.19))
    expect(t.groups.find(g => g.rate === 7)!.tax).toBe(70)
    expect(t.gross).toBe(t.net + t.tax)
  })

  it('weist bei steuerfreien Positionen keine Steuer aus und behält den Hinweis', () => {
    const t = computeTotals([item({ taxCategory: 'E', taxRate: 19, exemptionReason: 'Steuerfrei nach § 4 Nr. 21 UStG' })], false)
    expect(t.tax).toBe(0)
    expect(t.groups[0].exemptionReason).toContain('§ 4 Nr. 21')
  })

  it('Kleinunternehmer: nie Steuer, auch bei 19-%-Positionen', () => {
    const t = computeTotals([item(), item({ taxRate: 7 })], true)
    expect(t.tax).toBe(0)
    expect(t.groups).toHaveLength(1)
  })

  it('Storno hebt das Original centgenau auf, auch bei halben Cent (real: −969,57 statt −969,58)', () => {
    const items = [item({ quantity: 1.5 }), item({ unitPrice: 80000, taxCategory: 'E', taxRate: 0, exemptionReason: 'x' })]
    const orig = computeTotals(items, false)
    const storno = computeTotals(items.map(i => ({ ...i, quantity: -i.quantity })), false)
    expect(orig.gross).toBe(96958)
    expect(storno.gross).toBe(-96958)
    expect(orig.tax + storno.tax).toBe(0)
  })

  it('Storno ergibt negative Summen', () => {
    expect(computeTotals([item({ quantity: -2 })], false).gross).toBe(-Math.round(19000 * 1.19))
  })
})

describe('Geld und Mengen', () => {
  it('formatiert deutsch mit Tausenderpunkt', () => {
    expect(formatMoney(123456)).toBe('1.234,56 €')
    expect(formatMoney(-5)).toBe('−0,05 €')
  })
  it('liest deutsche und englische Schreibweise', () => {
    expect(parseMoney('1.234,56')).toBe(123456)
    expect(parseMoney('95')).toBe(9500)
    expect(parseMoney('12.5')).toBe(1250)
    expect(parseMoney('abc')).toBeNull()
    expect(parseQuantity('1,5')).toBe(1.5)
    expect(parseQuantity('-1')).toBeNull()
  })
  it('addiert Tage über Monatsgrenzen', () => {
    expect(addDays('2026-12-25', 14)).toBe('2027-01-08')
  })
})

describe('Nummernkreise', () => {
  it('fortlaufend je Jahr, Rechnung und Storno teilen sich den Kreis', () => {
    const docs = [
      doc({ number: 'RE-2026-0001' }),
      doc({ kind: 'cancellation', number: 'RE-2026-0002' }),
      doc({ kind: 'quote', number: 'AN-2026-0007' }),
      doc({ number: 'RE-2025-0042' }),
    ]
    expect(nextNumber(docs, 'invoice', 2026, seller)).toBe('RE-2026-0003')
    expect(nextNumber(docs, 'cancellation', 2026, seller)).toBe('RE-2026-0003')
    expect(nextNumber(docs, 'quote', 2026, seller)).toBe('AN-2026-0008')
    expect(nextNumber(docs, 'invoice', 2027, seller)).toBe('RE-2027-0001')
  })
  it('Kundennummern', () => {
    expect(nextCustomerNumber([customer, { ...customer, number: 'KD-0009' }])).toBe('KD-0010')
  })
})

describe('Pflichtangaben', () => {
  it('vollständige Rechnung ist gültig', () => {
    expect(validateForIssue(doc(), customer, seller).filter(i => i.level === 'error')).toEqual([])
  })
  it('fehlende Steuernummer, Leistungsdatum und Befreiungshinweis blockieren', () => {
    const issues = validateForIssue(
      doc({ serviceFrom: undefined, items: [item({ taxCategory: 'E', taxRate: 0 })] }),
      customer,
      { ...seller, taxNumber: '', vatId: '' },
    ).map(i => i.message).join('\n')
    expect(issues).toMatch(/Steuernummer/)
    expect(issues).toMatch(/Leistungsdatum/)
    expect(issues).toMatch(/Befreiung/)
  })
  it('öffentliche Hand ohne Leitweg-ID ist nur eine Warnung', () => {
    const issues = validateForIssue(doc(), { ...customer, type: 'public' }, seller)
    expect(issues).toEqual([expect.objectContaining({ level: 'warning' })])
  })
})

describe('Folgebelege', () => {
  it('Storno verweist auf das Original und dreht die Mengen', () => {
    const c = buildCancellation(doc({ number: 'RE-2026-0001', status: 'issued' }), 'x', '2026-11-20')
    expect(c.refersTo).toBe('RE-2026-0001')
    expect(c.items[0].quantity).toBe(-1)
    expect(c.status).toBe('draft')
  })
  it('Rechnung aus Angebot übernimmt Positionen und setzt Fälligkeit', () => {
    const inv = buildInvoiceFromQuote(doc({ kind: 'quote', number: 'AN-2026-0001' }), 'y', '2026-11-20', seller)
    expect(inv.kind).toBe('invoice')
    expect(inv.dueDate).toBe('2026-12-04')
    expect(inv.refersTo).toBe('AN-2026-0001')
  })
})

describe('Texte und Ablage', () => {
  it('füllt Platzhalter', () => {
    const t = fillPlaceholders('{art} {nummer} über {betrag}, {anrede}', doc({ number: 'RE-2026-0001' }), seller, { ...customer, contactPerson: 'Frau Meier' })
    expect(t).toBe('Rechnung RE-2026-0001 über 113,05 €, Frau Meier')
  })
  it('legt PDFs nach Art und Jahr ab, ohne Pfadtrenner im Namen', () => {
    expect(pdfRelPath(doc({ number: 'RE-2026-0001' }), { ...customer, name: 'A/B GmbH' }, 'Rechnungen'))
      .toBe('Rechnungen/2026/RE-2026-0001 A B GmbH.pdf')
    expect(pdfRelPath(doc({ kind: 'quote', number: 'AN-2026-0001' }), customer, 'Rechnungen'))
      .toBe('Rechnungen/Angebote/2026/AN-2026-0001 Beispiel GmbH.pdf')
  })
})

describe('HTML-Vorlage', () => {
  it('Einheiten in Einzahl und Mehrzahl', () => {
    const html = renderDocumentHtml(doc({ items: [item({ quantity: 1.5 }), item({ quantity: 1, unit: 'Tag' }), item({ quantity: 2, unit: 'Tag' })] }), customer, seller)
    expect(html).toContain('1,5 Stunden')
    expect(html).toContain('1 Tag<')
    expect(html).toContain('2 Tage')
  })
  it('escaped Nutzereingaben', () => {
    const html = renderDocumentHtml(doc({ items: [item({ name: '<script>alert(1)</script>' })] }), customer, seller)
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&lt;script&gt;')
  })
  it('enthält Pflichtangaben und den § 19-Hinweis bei Kleinunternehmern', () => {
    const html = renderDocumentHtml(doc({ number: 'RE-2026-0001' }), customer, { ...seller, smallBusiness: true })
    expect(html).toContain('RE-2026-0001')
    expect(html).toContain('Steuernr. 012/345/67890')
    expect(html).toContain('§ 19 UStG')
    expect(html).not.toContain('zzgl.')
  })
  it('festgeschriebener Beleg nutzt seine eigenen Kopien', () => {
    const html = renderDocumentHtml(doc({ customer: { ...customer, name: 'Alter Name' } }), { ...customer, name: 'Neuer Name' }, seller)
    expect(html).toContain('Alter Name')
    expect(html).not.toContain('Neuer Name')
  })
})

describe('Firmenlogo', () => {
  const bytes = (...b: number[]): Uint8Array => new Uint8Array(b)
  const text = (t: string): Uint8Array => new TextEncoder().encode(t)

  it('erkennt das Format am Inhalt', () => {
    expect(detectLogoMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png')
    expect(detectLogoMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(detectLogoMime(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp')
    expect(detectLogoMime(text('\uFEFF  <?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml')
    expect(detectLogoMime(text('<svg viewBox="0 0 1 1"/>'))).toBe('image/svg+xml')
  })

  it('lehnt andere Dateien ab, auch mit passender Endung', () => {
    expect(detectLogoMime(text('%PDF-1.7'))).toBeNull()
    expect(detectLogoMime(text('<html><body>kein Bild</body></html>'))).toBeNull()
    expect(detectLogoMime(bytes())).toBeNull()
  })

  it('kennt nur eigene Logodateinamen', () => {
    expect(logoFileName('image/jpeg')).toBe('logo.jpg')
    expect(isLogoFileName('logo.svg')).toBe(true)
    expect(isLogoFileName('../geheim.png')).toBe(false)
    expect(isLogoFileName('Rechnungen/logo.png')).toBe(false)
    expect(isLogoFileName(undefined)).toBe(false)
  })

  it('bindet nur ein echtes base64-Bild in die Vorlage ein', () => {
    const ok = 'data:image/png;base64,iVBORw0KGgo='
    const withLogo = renderDocumentHtml(doc(), customer, seller, ok)
    expect(withLogo).toContain(`<img class="logo" src="${ok}"`)
    expect(withLogo).not.toContain('<div class="firm">')
    expect(renderDocumentHtml(doc(), customer, seller)).not.toContain('class="logo"')
    for (const bad of ['data:image/png;base64,abc" onerror="x', 'https://example.org/logo.png', 'data:text/html;base64,PGI+', 'javascript:alert(1)']) {
      expect(renderDocumentHtml(doc(), customer, seller, bad)).not.toContain('class="logo"')
    }
  })
})

describe('Zentrale Rechnungsstelle mit abweichendem Auftraggeber', () => {
  const stelle: Customer = {
    id: 'c2', number: 'KD-0002', type: 'public', name: 'Zentrale Rechnungsstelle Musterau',
    addressExtra: '– Scan-Stelle –\nBuchungskreis 1000\n\nDienststelle 2000', street: '', zip: '12345', city: 'Musterau', country: 'DE',
  }
  const head = { subject: 'Programm Beispiel', references: [{ label: 'Akkreditierungs-Nr.', value: '0123' }, { label: '', value: 'leer' }], ordererId: 'c1' }

  it('Zusatzzeilen stehen zwischen Name und Ort, leere Zeilen fallen weg', () => {
    expect(addressLines(stelle)).toEqual(['Zentrale Rechnungsstelle Musterau', '– Scan-Stelle –', 'Buchungskreis 1000', 'Dienststelle 2000', '12345 Musterau'])
  })
  it('ohne Straße gültig, wenn Zusatzzeilen die Anschrift tragen — sonst nicht', () => {
    expect(validateForIssue(doc({ customerId: 'c2' }), stelle, seller).filter(i => i.level === 'error')).toEqual([])
    expect(validateForIssue(doc({ customerId: 'c2' }), { ...stelle, addressExtra: undefined }, seller).some(i => i.message.includes('Anschrift des Kunden'))).toBe(true)
  })
  it('Vorlage zeigt Betreff, Zusatzangabe und Auftraggeber', () => {
    const html = renderDocumentHtml(doc({ customerId: 'c2', ...head }), stelle, seller, undefined, { ...customer, contactPerson: 'Erika <b>' })
    expect(html).toContain('<div class="subject">Programm Beispiel</div>')
    expect(html).toContain('<td>Akkreditierungs-Nr.</td><td>0123</td>')
    expect(html).not.toContain('leer')
    expect(html).toContain('Auftraggeber: Beispiel GmbH, z. Hd. Erika &lt;b&gt;, Straße 2, 60311 Frankfurt')
    expect(html).toContain('Buchungskreis 1000<br>Dienststelle 2000<br>12345 Musterau')
  })
  it('kein Auftraggeber-Hinweis, wenn er der Empfänger ist oder fehlt', () => {
    expect(renderDocumentHtml(doc({ ordererId: 'c1' }), customer, seller, undefined, customer)).not.toContain('Auftraggeber:')
    expect(renderDocumentHtml(doc(), customer, seller)).not.toContain('class="head-sub"')
  })
  it('Kopie: neuer Entwurf ohne Nummer und Leistungsdatum, Kopf und Positionen bleiben', () => {
    const issued = doc({ ...head, status: 'issued', number: 'RE-2026-0001', customer, pdfPath: 'x.pdf', dueDate: '2026-11-29' })
    const copy = buildDuplicate(issued, 'd2', '2026-12-01', seller)
    expect(copy).toMatchObject({ id: 'd2', status: 'draft', kind: 'invoice', date: '2026-12-01', dueDate: '2026-12-15', subject: 'Programm Beispiel', ordererId: 'c1' })
    expect(copy.number).toBeUndefined()
    expect(copy.serviceFrom).toBeUndefined()
    expect(copy.pdfPath).toBeUndefined()
    expect(copy.items).toEqual(issued.items)
    expect(copy.references).not.toBe(issued.references)
  })
  it('Storno und Rechnung aus Angebot nehmen Betreff, Angaben und Auftraggeber mit', () => {
    expect(buildCancellation(doc({ ...head, number: 'RE-2026-0001' }), 'x', '2026-12-01')).toMatchObject({ subject: 'Programm Beispiel', ordererId: 'c1' })
    expect(buildInvoiceFromQuote(doc({ ...head, kind: 'quote', number: 'AN-2026-0001' }), 'x', '2026-12-01', seller).references?.[0].value).toBe('0123')
  })
})
