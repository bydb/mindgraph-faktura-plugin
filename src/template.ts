// Rechnungen-Plugin — HTML-Vorlage für PDF und Vorschau (rein, getestet).
//
// Layout angelehnt an DIN 5008 Form B: Anschriftfeld bei 45 mm von oben, 20 mm vom linken
// Rand, sodass es in ein DL-Fensterkuvert passt. Jede Nutzereingabe läuft durch esc() —
// das HTML wird in einem versteckten Fenster gerendert und in der Vorschau angezeigt.

import {
  type BusinessDoc, type Customer, type SellerSettings,
  addressLines as customerAddressLines, ordererLine, computeTotals, docLabel, fillPlaceholders, formatDate, formatMoney, formatQuantity, lineNet, unitFor,
} from './model'

export function esc(s: string | undefined | null): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function nl2br(s: string | undefined): string {
  return esc(s).replace(/\n/g, '<br>')
}

function servicePeriod(doc: BusinessDoc): string {
  if (!doc.serviceFrom) return ''
  if (!doc.serviceTo || doc.serviceTo === doc.serviceFrom) return formatDate(doc.serviceFrom)
  return `${formatDate(doc.serviceFrom)} – ${formatDate(doc.serviceTo)}`
}

function formatIban(iban?: string): string {
  return (iban ?? '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim()
}

const LOGO_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/

/** `logoDataUrl`: fertige data:-Adresse des Firmenlogos (Main liest die Datei, Vorschau holt sie dort ab).
 *  Alles andere als ein base64-Bild wird verworfen — die Adresse landet in einem Attribut. */
export function renderDocumentHtml(doc: BusinessDoc, customerIn: Customer | undefined, sellerIn: SellerSettings, logoDataUrl?: string, ordererIn?: Customer): string {
  const logo = logoDataUrl && LOGO_DATA_URL.test(logoDataUrl) ? logoDataUrl : ''
  // Festgeschriebene Belege tragen ihre eigenen Kopien — die gelten, nicht die Stammdaten.
  const s = doc.seller ?? sellerIn
  const c = doc.customer ?? customerIn
  // Auftraggeber nur, wenn einer gewählt ist und er nicht ohnehin der Empfänger ist.
  const orderer = doc.ordererId && doc.ordererId !== doc.customerId ? doc.orderer ?? ordererIn : undefined
  const subject = doc.subject?.trim() ? fillPlaceholders(doc.subject.trim(), doc, s, c) : ''
  const totals = computeTotals(doc.items, s.smallBusiness)
  const label = docLabel(doc.kind)
  const isQuote = doc.kind === 'quote'
  const draft = doc.status === 'draft'
  const showTax = !s.smallBusiness

  const senderLine = [s.companyName, s.street, `${s.zip} ${s.city}`].filter(x => x.trim()).join(' · ')

  const addressLines = customerAddressLines(c)

  const meta: Array<[string, string]> = []
  const numberLabel = isQuote ? 'Angebots-Nr.' : doc.kind === 'cancellation' ? 'Storno-Nr.' : 'Rechnungs-Nr.'
  meta.push([numberLabel, doc.number ?? 'Entwurf'])
  meta.push(['Datum', formatDate(doc.date)])
  if (c?.number) meta.push(['Kunden-Nr.', c.number])
  const period = servicePeriod(doc)
  if (period) meta.push([doc.serviceTo && doc.serviceTo !== doc.serviceFrom ? 'Leistungszeitraum' : 'Leistungsdatum', period])
  if (doc.buyerReference) meta.push(['Ihr Zeichen', doc.buyerReference])
  for (const r of doc.references ?? []) if (r.label.trim() && r.value.trim()) meta.push([r.label.trim(), r.value.trim()])
  if (c?.leitwegId) meta.push(['Leitweg-ID', c.leitwegId])
  if (c?.vatId) meta.push(['USt-IdNr. Kunde', c.vatId])
  if (doc.refersTo) meta.push([doc.kind === 'cancellation' ? 'Zu Rechnung' : 'Zu Angebot', doc.refersTo])

  const rows = doc.items.map((it, i) => `
      <tr>
        <td class="pos">${i + 1}</td>
        <td class="desc"><div class="item-name">${esc(it.name)}</div>${it.description ? `<div class="item-desc">${nl2br(it.description)}</div>` : ''}</td>
        <td class="num">${esc(formatQuantity(it.quantity))} ${esc(unitFor(it.quantity, it.unit))}</td>
        <td class="num">${esc(formatMoney(it.unitPrice))}</td>
        ${showTax ? `<td class="num">${it.taxCategory === 'E' ? '0 %' : `${it.taxRate} %`}</td>` : ''}
        <td class="num">${esc(formatMoney(lineNet(it)))}</td>
      </tr>`).join('')

  const taxRows = showTax
    ? totals.groups.map(g => g.category === 'E'
        ? `<tr><td>Steuerfrei (${esc(formatMoney(g.net))})</td><td class="num">${esc(formatMoney(0))}</td></tr>`
        : `<tr><td>zzgl. ${g.rate} % USt. auf ${esc(formatMoney(g.net))}</td><td class="num">${esc(formatMoney(g.tax))}</td></tr>`).join('')
    : ''

  const notes: string[] = []
  if (s.smallBusiness) notes.push('Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.')
  else for (const g of totals.groups) if (g.category === 'E' && g.exemptionReason) notes.push(g.exemptionReason)

  const intro = doc.intro ? fillPlaceholders(doc.intro, doc, s, c) : ''
  const closing = doc.closing ? fillPlaceholders(doc.closing, doc, s, c) : ''
  const greeting = c?.contactPerson?.trim()
    ? `Guten Tag ${c.contactPerson.trim()},`
    : c?.type === 'person' ? `Guten Tag ${c.name},` : 'Sehr geehrte Damen und Herren,'

  const footerCols = [
    [s.companyName, s.ownerName && s.ownerName !== s.companyName ? s.ownerName : '', s.street, `${s.zip} ${s.city}`],
    [s.phone ? `Tel. ${s.phone}` : '', s.email ?? '', s.website ?? ''],
    [s.taxNumber ? `Steuernr. ${s.taxNumber}` : '', s.vatId ? `USt-IdNr. ${s.vatId}` : ''],
    [s.bankName ?? '', s.iban ? `IBAN ${formatIban(s.iban)}` : '', s.bic ? `BIC ${s.bic}` : ''],
  ].map(col => col.filter(x => x && x.trim()).map(esc).join('<br>')).filter(Boolean)

  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><title>${esc(label)} ${esc(doc.number ?? '')}</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif; font-size: 10pt; color: #1a1a1a; line-height: 1.4; }
  .page { position: relative; width: 210mm; min-height: 297mm; padding: 0 20mm 38mm 25mm; }
  .head { height: 45mm; padding-top: 15mm; display: flex; justify-content: flex-end; }
  .brand { text-align: right; font-size: 9pt; color: #444; }
  .brand .firm { font-size: 14pt; font-weight: 600; color: #1a1a1a; margin-bottom: 1mm; }
  .brand .logo { display: block; margin-left: auto; max-width: 75mm; max-height: 22mm; object-fit: contain; }
  .addr-block { display: flex; justify-content: space-between; align-items: flex-start; height: 50mm; }
  .addr { width: 85mm; }
  .addr .sender { font-size: 7pt; color: #666; border-bottom: 0.3pt solid #999; padding-bottom: 0.8mm; margin-bottom: 2mm; white-space: nowrap; overflow: hidden; }
  .meta { font-size: 9pt; border-collapse: collapse; }
  .meta td { padding: 0.4mm 0 0.4mm 4mm; vertical-align: top; }
  .meta td:first-child { color: #666; padding-left: 0; }
  h1 { font-size: 15pt; margin: 4mm 0 5mm; font-weight: 600; }
  h1.has-sub { margin-bottom: 1.5mm; }
  .subject { font-weight: 600; margin-bottom: 1mm; }
  .orderer { font-size: 8.5pt; color: #666; }
  .head-sub { margin-bottom: 5mm; }
  .draft { color: #b45309; font-size: 10pt; font-weight: 500; margin-left: 3mm; }
  p { margin: 0 0 3mm; }
  table.items { width: 100%; border-collapse: collapse; margin: 4mm 0 2mm; }
  table.items th { text-align: left; font-size: 8.5pt; color: #555; font-weight: 600; border-bottom: 0.8pt solid #1a1a1a; padding: 1.5mm 1.5mm; }
  table.items td { padding: 2mm 1.5mm; border-bottom: 0.3pt solid #ccc; vertical-align: top; }
  table.items tr { page-break-inside: avoid; }
  .pos { width: 8mm; color: #666; }
  .num { text-align: right; white-space: nowrap; }
  th.num { text-align: right; }
  .item-name { font-weight: 500; }
  .item-desc { color: #555; font-size: 9pt; margin-top: 0.8mm; }
  table.sum { margin-left: auto; border-collapse: collapse; min-width: 80mm; page-break-inside: avoid; }
  table.sum td { padding: 1mm 1.5mm; }
  table.sum tr.total td { font-weight: 700; border-top: 0.8pt solid #1a1a1a; padding-top: 1.5mm; font-size: 11pt; }
  .notes { margin-top: 5mm; font-size: 9pt; color: #333; }
  .closing { margin-top: 6mm; page-break-inside: avoid; }
  .footer { position: absolute; left: 25mm; right: 20mm; bottom: 10mm; display: flex; gap: 6mm; justify-content: space-between; font-size: 7pt; color: #666; border-top: 0.3pt solid #bbb; padding-top: 2mm; }
</style></head>
<body><div class="page">
  <div class="head"><div class="brand">${logo
    // Mit Logo nur das Logo: Firmenname steht ohnehin in Absenderzeile und Fußzeile, und der Kopf hat nur 30 mm.
    ? `<img class="logo" src="${logo}" alt="${esc(s.companyName)}">`
    : `<div class="firm">${esc(s.companyName)}</div>${s.ownerName && s.ownerName !== s.companyName ? esc(s.ownerName) : ''}`}</div></div>
  <div class="addr-block">
    <div class="addr">
      <div class="sender">${esc(senderLine)}</div>
      ${addressLines.map(esc).join('<br>')}
    </div>
    <table class="meta">${meta.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
  </div>
  <h1${subject || orderer ? ' class="has-sub"' : ''}>${esc(label)} ${esc(doc.number ?? '')}${draft ? '<span class="draft">Entwurf</span>' : ''}</h1>
  ${subject || orderer ? `<div class="head-sub">${subject ? `<div class="subject">${esc(subject)}</div>` : ''}${orderer ? `<div class="orderer">Auftraggeber: ${esc(ordererLine(orderer))}</div>` : ''}</div>` : ''}
  <p>${esc(greeting)}</p>
  ${intro ? `<p>${nl2br(intro)}</p>` : ''}
  <table class="items">
    <thead><tr><th class="pos">Pos.</th><th>Leistung</th><th class="num">Menge</th><th class="num">Einzelpreis</th>${showTax ? '<th class="num">USt.</th>' : ''}<th class="num">Betrag</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="sum">
    ${showTax ? `<tr><td>Summe netto</td><td class="num">${esc(formatMoney(totals.net))}</td></tr>${taxRows}` : ''}
    <tr class="total"><td>${isQuote ? 'Angebotssumme' : showTax ? 'Gesamtbetrag' : 'Rechnungsbetrag'}</td><td class="num">${esc(formatMoney(totals.gross))}</td></tr>
  </table>
  ${notes.length ? `<div class="notes">${notes.map(nl2br).join('<br>')}</div>` : ''}
  <div class="closing">
    ${closing ? `<p>${nl2br(closing)}</p>` : ''}
    <p>Mit freundlichen Grüßen<br>${esc(s.ownerName?.trim() || s.companyName)}</p>
  </div>
  <div class="footer">${footerCols.map(col => `<div>${col}</div>`).join('')}</div>
</div></body></html>`
}
