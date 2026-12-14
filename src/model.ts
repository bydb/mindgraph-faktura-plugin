// Rechnungen-Plugin — reines Datenmodell + Rechenlogik (kein fs, kein React, getestet).
//
// Beträge immer in CENT (Ganzzahl). Steuer wird je Steuersatz auf die Summe der Netto-
// Positionen gerechnet (EN 16931 / XRechnung rechnen genauso) — nicht je Zeile gerundet.
//
// Festschreiben (GoBD): Eine gestellte Rechnung wird nicht mehr geändert. Korrekturen laufen
// über eine Stornorechnung (kind 'cancellation', negative Beträge, Verweis auf das Original).
// Beim Festschreiben werden Verkäufer- und Kundendaten als Kopie in den Beleg übernommen,
// damit spätere Änderungen an Stammdaten alte Belege nicht verändern.

export type CustomerType = 'company' | 'person' | 'public'

export interface Customer {
  id: string
  /** Kundennummer, z.B. KD-0001 (vergeben beim Anlegen). */
  number: string
  type: CustomerType
  name: string
  contactPerson?: string
  /** Zusatzzeilen im Anschriftfeld zwischen Name und Straße, eine je Zeile
   *  (Abteilung, Buchungskreis, Dienststelle …). Mit ihnen darf die Straße fehlen (Großkunden-PLZ). */
  addressExtra?: string
  street: string
  zip: string
  city: string
  country: string
  email?: string
  phone?: string
  vatId?: string
  /** Leitweg-ID der öffentlichen Hand (XRechnung). */
  leitwegId?: string
  notes?: string
}

/** EN-16931-Steuerkategorie: S = Normalsatz/ermäßigt, E = steuerbefreit. */
export type TaxCategory = 'S' | 'E'

export interface Product {
  id: string
  name: string
  description?: string
  /** Anzeigename der Einheit, z.B. „Stunde“. */
  unit: string
  /** UN/ECE-Rec-20-Code für die E-Rechnung (HUR, DAY, C62, LS …). */
  unitCode: string
  /** Netto-Einzelpreis in Cent. */
  unitPrice: number
  taxCategory: TaxCategory
  /** Prozent, z.B. 19 oder 7; bei 'E' immer 0. */
  taxRate: number
  /** Pflicht bei 'E': Hinweistext auf die Befreiung, z.B. „Steuerfrei nach § 4 Nr. 21 UStG“. */
  exemptionReason?: string
}

export interface LineItem {
  productId?: string
  name: string
  description?: string
  quantity: number
  unit: string
  unitCode: string
  unitPrice: number
  taxCategory: TaxCategory
  taxRate: number
  exemptionReason?: string
}

export interface SellerSettings {
  companyName: string
  ownerName?: string
  street: string
  zip: string
  city: string
  country: string
  email?: string
  phone?: string
  website?: string
  taxNumber?: string
  vatId?: string
  bankName?: string
  iban?: string
  bic?: string
  /** § 19 UStG — keine Umsatzsteuer ausweisen. */
  smallBusiness: boolean
  paymentTermsDays: number
  quoteValidityDays: number
  invoicePrefix: string
  quotePrefix: string
  invoiceIntro: string
  invoiceClosing: string
  quoteIntro: string
  quoteClosing: string
  mailSubject: string
  mailBody: string
  /** Dateiname des Firmenlogos im Ablageordner (z.B. „logo.png“); fehlt = kein Logo. */
  logoFile?: string
}

export const DEFAULT_SETTINGS: SellerSettings = {
  companyName: '',
  ownerName: '',
  street: '',
  zip: '',
  city: '',
  country: 'DE',
  email: '',
  phone: '',
  website: '',
  taxNumber: '',
  vatId: '',
  bankName: '',
  iban: '',
  bic: '',
  smallBusiness: false,
  paymentTermsDays: 14,
  quoteValidityDays: 30,
  invoicePrefix: 'RE',
  quotePrefix: 'AN',
  invoiceIntro: 'vielen Dank für Ihren Auftrag. Für die erbrachten Leistungen berechne ich Ihnen:',
  invoiceClosing: 'Bitte überweisen Sie den Betrag bis zum {faellig} unter Angabe der Rechnungsnummer.',
  quoteIntro: 'gerne biete ich Ihnen die folgenden Leistungen an:',
  quoteClosing: 'Dieses Angebot gilt bis zum {gueltig}. Ich freue mich auf Ihre Rückmeldung.',
  mailSubject: '{art} {nummer}',
  mailBody: 'Guten Tag {anrede},\n\nanbei erhalten Sie {art_akk} {nummer} vom {datum} als PDF.\n\nMit freundlichen Grüßen\n{absender}',
}

export const DEFAULT_FOLDER = 'Rechnungen'

export type DocKind = 'invoice' | 'quote' | 'cancellation'
export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled'
export type QuoteStatus = 'draft' | 'issued' | 'accepted' | 'declined' | 'invoiced'

export interface BusinessDoc {
  id: string
  kind: DocKind
  status: InvoiceStatus | QuoteStatus
  /** Erst beim Festschreiben vergeben. */
  number?: string
  customerId: string
  /** Kopie beim Festschreiben. */
  customer?: Customer
  seller?: SellerSettings
  /** ISO-Datum (YYYY-MM-DD). */
  date: string
  serviceFrom?: string
  serviceTo?: string
  /** Rechnung: Fälligkeit; Angebot: gültig bis. */
  dueDate?: string
  items: LineItem[]
  intro?: string
  closing?: string
  /** Stornorechnung → Nummer der stornierten Rechnung; Rechnung aus Angebot → Angebotsnummer. */
  refersTo?: string
  /** Bei Rechnung aus Angebot bzw. Storno: ID des Ursprungsbelegs. */
  refersToId?: string
  /** Bestellnummer / Zeichen des Kunden (XRechnung BT-13 / BT-10). */
  buyerReference?: string
  /** Betreffzeile unter der Überschrift, z.B. Programm oder Projekt. */
  subject?: string
  /** Weitere Angaben im Kopf neben Nummer und Datum (Akkreditierungs-Nr., Kostenstelle, Vertrags-Nr. …). */
  references?: DocReference[]
  /** Auftraggeber, wenn er nicht der Rechnungsempfänger ist (z.B. Schule bestellt, zentrale Stelle zahlt). */
  ordererId?: string
  /** Kopie beim Festschreiben. */
  orderer?: Customer
  pdfPath?: string
  createdAt: string
  issuedAt?: string
  paidAt?: string
}

export interface DocReference {
  label: string
  value: string
}

export interface InvoiceData {
  version: 1
  settings: SellerSettings
  customers: Customer[]
  products: Product[]
  docs: BusinessDoc[]
}

export function emptyData(): InvoiceData {
  return { version: 1, settings: { ...DEFAULT_SETTINGS }, customers: [], products: [], docs: [] }
}

// ─── Einheiten ────────────────────────────────────────────────────────────────

export const UNITS: Array<{ label: string; code: string }> = [
  { label: 'Stunde', code: 'HUR' },
  { label: 'Tag', code: 'DAY' },
  { label: 'pauschal', code: 'LS' },
  { label: 'Stück', code: 'C62' },
  { label: 'Teilnehmer', code: 'IE' },
  { label: 'Kilometer', code: 'KMT' },
]

export function unitCodeFor(label: string): string {
  return UNITS.find(u => u.label === label)?.code ?? 'C62'
}

// ─── Logo ─────────────────────────────────────────────────────────────────────

/** Höchstgröße eines Logos. Es wird in jedes PDF eingebettet und soll dieses nicht aufblähen. */
export const LOGO_MAX_BYTES = 1024 * 1024

export type LogoMime = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml'

const LOGO_EXT: Record<LogoMime, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/svg+xml': 'svg' }

/** Erkennt das Bildformat am Dateiinhalt, nicht an der Endung. Unbekanntes → null. */
export function detectLogoMime(b: Uint8Array): LogoMime | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return 'image/webp'
  // SVG ist Text: BOM und Leerraum überspringen, dann <?xml …> oder <svg erwarten und ein <svg im Kopf.
  const head = new TextDecoder().decode(b.subarray(0, 2048)).replace(/^\uFEFF/, '').trimStart()
  if ((head.startsWith('<?xml') || head.startsWith('<svg') || head.startsWith('<!--')) && /<svg[\s>]/i.test(head)) return 'image/svg+xml'
  return null
}

export function logoFileName(mime: LogoMime): string {
  return `logo.${LOGO_EXT[mime]}`
}

/** Nur eigene Logodateinamen gelten — schützt vor Pfaden aus einer handbearbeiteten Datei. */
export function isLogoFileName(name: string | undefined): name is string {
  return !!name && /^logo\.(png|jpg|webp|svg)$/.test(name)
}

// ─── Rechnen ──────────────────────────────────────────────────────────────────

/** Kaufmännisch runden, symmetrisch um null: −2707,5 → −2708 (Math.round gäbe −2707).
 *  Sonst hebt eine Stornorechnung das Original nicht centgenau auf. */
export function roundCents(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x))
}

export function lineNet(item: Pick<LineItem, 'quantity' | 'unitPrice'>): number {
  return roundCents(item.quantity * item.unitPrice)
}

const PLURAL: Record<string, string> = { Stunde: 'Stunden', Tag: 'Tage' }

/** „1 Stunde“, „1,5 Stunden“, „2 Tage“. */
export function unitFor(quantity: number, unit: string): string {
  return Math.abs(quantity) === 1 ? unit : PLURAL[unit] ?? unit
}

export interface TaxGroup {
  category: TaxCategory
  rate: number
  net: number
  tax: number
  exemptionReason?: string
}

export interface Totals {
  net: number
  tax: number
  gross: number
  groups: TaxGroup[]
}

/** Summen je Steuersatz. Bei Kleinunternehmer wird nichts ausgewiesen (eine Gruppe, 0 %). */
export function computeTotals(items: LineItem[], smallBusiness: boolean): Totals {
  const map = new Map<string, TaxGroup>()
  for (const it of items) {
    const category: TaxCategory = smallBusiness ? 'E' : it.taxCategory
    const rate = category === 'E' ? 0 : it.taxRate
    const reason = smallBusiness ? SMALL_BUSINESS_NOTE : it.exemptionReason
    const key = `${category}:${rate}:${category === 'E' ? reason ?? '' : ''}`
    const g = map.get(key) ?? { category, rate, net: 0, tax: 0, exemptionReason: category === 'E' ? reason : undefined }
    g.net += lineNet(it)
    map.set(key, g)
  }
  const groups = [...map.values()].sort((a, b) => b.rate - a.rate)
  for (const g of groups) g.tax = roundCents((g.net * g.rate) / 100)
  const net = groups.reduce((s, g) => s + g.net, 0)
  const tax = groups.reduce((s, g) => s + g.tax, 0)
  return { net, tax, gross: net + tax, groups }
}

export const SMALL_BUSINESS_NOTE = 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.'

// ─── Formatierung ─────────────────────────────────────────────────────────────

export function formatMoney(cents: number): string {
  const neg = cents < 0
  const abs = Math.abs(cents)
  const euros = Math.floor(abs / 100)
  const rest = String(abs % 100).padStart(2, '0')
  const grouped = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${neg ? '−' : ''}${grouped},${rest} €`
}

/** „12,50“ / „12.5“ / „1.234,56“ → Cent; ungültig → null. */
export function parseMoney(input: string): number | null {
  let s = input.replace(/[€\s]/g, '').trim()
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null
  return roundCents(parseFloat(s) * 100)
}

export function formatQuantity(q: number): string {
  return String(Math.round(q * 1000) / 1000).replace('.', ',').replace('-', '−')
}

export function parseQuantity(input: string): number | null {
  const s = input.replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  return parseFloat(s)
}

/** ISO YYYY-MM-DD → TT.MM.JJJJ */
export function formatDate(iso?: string): string {
  if (!iso) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso
}

export function todayIso(now = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

// ─── Nummern ──────────────────────────────────────────────────────────────────

export function prefixFor(kind: DocKind, s: SellerSettings): string {
  return kind === 'quote' ? s.quotePrefix || 'AN' : s.invoicePrefix || 'RE'
}

/**
 * Nächste fortlaufende Nummer für Art + Jahr: PREFIX-JJJJ-NNNN. Rechnungen und Stornos teilen
 * sich einen Nummernkreis (beides sind Rechnungen im Sinne des UStG). Lückenlos: abgeleitet
 * aus der höchsten vergebenen Nummer, Entwürfe haben keine Nummer.
 */
export function nextNumber(docs: BusinessDoc[], kind: DocKind, year: number, s: SellerSettings): string {
  const prefix = prefixFor(kind, s)
  const sameCircle = (k: DocKind): boolean => (kind === 'quote' ? k === 'quote' : k !== 'quote')
  const re = new RegExp(`^${escapeRegExp(prefix)}-${year}-(\\d+)$`)
  let max = 0
  for (const d of docs) {
    if (!d.number || !sameCircle(d.kind)) continue
    const m = re.exec(d.number)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return `${prefix}-${year}-${String(max + 1).padStart(4, '0')}`
}

export function nextCustomerNumber(customers: Customer[]): string {
  let max = 0
  for (const c of customers) {
    const m = /^KD-(\d+)$/.exec(c.number)
    if (m) max = Math.max(max, parseInt(m[1], 10))
  }
  return `KD-${String(max + 1).padStart(4, '0')}`
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ─── Pflichtangaben (§ 14 Abs. 4 UStG) ───────────────────────────────────────

export interface Issue {
  level: 'error' | 'warning'
  message: string
}

/** Prüft vor dem Festschreiben. `error` blockiert, `warning` nur Hinweis. */
export function validateForIssue(doc: BusinessDoc, customer: Customer | undefined, s: SellerSettings): Issue[] {
  const out: Issue[] = []
  const err = (message: string): void => { out.push({ level: 'error', message }) }
  const warn = (message: string): void => { out.push({ level: 'warning', message }) }

  if (!s.companyName.trim()) err('Eigener Name bzw. Firmenname fehlt (Einstellungen).')
  if (!s.street.trim() || !s.zip.trim() || !s.city.trim()) err('Eigene vollständige Anschrift fehlt (Einstellungen).')
  if (doc.kind !== 'quote' && !s.taxNumber?.trim() && !s.vatId?.trim()) err('Steuernummer oder USt-IdNr. fehlt (Einstellungen).')

  if (!customer) {
    err('Kein Kunde gewählt.')
  } else {
    if (!customer.name.trim()) err('Name des Kunden fehlt.')
    // Großkunden-PLZ (zentrale Rechnungsstellen) haben keine Straße — dann tragen die Zusatzzeilen die Anschrift.
    if ((!customer.street.trim() && !customer.addressExtra?.trim()) || !customer.zip.trim() || !customer.city.trim()) err('Anschrift des Kunden ist unvollständig.')
    if (customer.type === 'public' && !customer.leitwegId?.trim() && doc.kind !== 'quote') {
      warn('Öffentliche Auftraggeber verlangen meist eine Leitweg-ID und eine XRechnung.')
    }
  }

  if (!doc.date) err('Rechnungsdatum fehlt.')
  if (doc.items.length === 0) err('Mindestens eine Position ist nötig.')
  doc.items.forEach((it, i) => {
    const n = i + 1
    if (!it.name.trim()) err(`Position ${n}: Bezeichnung fehlt.`)
    if (!(it.quantity > 0) && doc.kind !== 'cancellation') err(`Position ${n}: Menge muss größer als 0 sein.`)
    if (!s.smallBusiness && it.taxCategory === 'E' && !it.exemptionReason?.trim()) {
      err(`Position ${n}: Bei steuerfreien Leistungen ist ein Hinweis auf die Befreiung Pflicht.`)
    }
  })
  if (doc.kind === 'invoice' && !doc.serviceFrom) err('Leistungsdatum bzw. Leistungszeitraum fehlt.')
  if (doc.serviceFrom && doc.serviceTo && doc.serviceTo < doc.serviceFrom) err('Leistungszeitraum: Ende liegt vor dem Beginn.')

  const totals = computeTotals(doc.items, s.smallBusiness)
  if (doc.kind === 'invoice' && totals.gross <= 0) err('Der Rechnungsbetrag muss größer als 0 sein.')
  return out
}

// ─── Statuslogik ──────────────────────────────────────────────────────────────

export function isEditable(doc: BusinessDoc): boolean {
  return doc.status === 'draft'
}

export function docLabel(kind: DocKind): string {
  return kind === 'quote' ? 'Angebot' : kind === 'cancellation' ? 'Stornorechnung' : 'Rechnung'
}

export function statusLabel(doc: BusinessDoc): string {
  switch (doc.status) {
    case 'draft': return 'Entwurf'
    case 'issued': return doc.kind === 'quote' ? 'Verschickt' : doc.kind === 'cancellation' ? 'Storno' : 'Offen'
    case 'paid': return 'Bezahlt'
    case 'cancelled': return 'Storniert'
    case 'accepted': return 'Angenommen'
    case 'declined': return 'Abgelehnt'
    case 'invoiced': return 'Abgerechnet'
    default: return String(doc.status)
  }
}

export function isOverdue(doc: BusinessDoc, today: string): boolean {
  return doc.kind === 'invoice' && doc.status === 'issued' && !!doc.dueDate && doc.dueDate < today
}

/** Betreff, Zusatzangaben und Auftraggeber wandern in Folgebelege mit. */
function carryHead(d: BusinessDoc): Pick<BusinessDoc, 'subject' | 'references' | 'ordererId'> {
  return { subject: d.subject, references: d.references?.map(r => ({ ...r })), ordererId: d.ordererId }
}

/**
 * Neuer Entwurf mit dem Inhalt eines vorhandenen Belegs — für wiederkehrende Rechnungen gleicher Art.
 * Übernimmt Empfänger, Auftraggeber, Betreff, Zusatzangaben, Positionen und Texte; Datum ist heute,
 * das Leistungsdatum bleibt leer (es ist bei jeder Rechnung ein anderes und Pflicht).
 */
export function buildDuplicate(original: BusinessDoc, id: string, today: string, s: SellerSettings): BusinessDoc {
  const kind: DocKind = original.kind === 'quote' ? 'quote' : 'invoice'
  return {
    id,
    kind,
    status: 'draft',
    customerId: original.customerId,
    date: today,
    dueDate: addDays(today, kind === 'quote' ? s.quoteValidityDays : s.paymentTermsDays),
    items: original.items.map(it => ({ ...it, quantity: Math.abs(it.quantity) })),
    intro: original.kind === 'cancellation' ? s.invoiceIntro : original.intro,
    closing: original.kind === 'cancellation' ? s.invoiceClosing : original.closing,
    buyerReference: original.buyerReference,
    ...carryHead(original),
    createdAt: new Date().toISOString(),
  }
}

/** Zeilen des Anschriftfelds: Name, Zusatzzeilen, z. Hd., Straße, PLZ Ort, Land (nur Ausland). */
export function addressLines(c: Customer | undefined): string[] {
  if (!c) return []
  return [
    c.name,
    ...(c.addressExtra ?? '').split('\n'),
    c.contactPerson ? `z. Hd. ${c.contactPerson}` : '',
    c.street,
    `${c.zip} ${c.city}`,
    c.country && c.country !== 'DE' ? c.country : '',
  ].map(x => x.trim()).filter(Boolean)
}

/** Auftraggeber in einer Zeile: „Name, z. Hd. …, Straße, PLZ Ort“. */
export function ordererLine(c: Customer | undefined): string {
  return addressLines(c).join(', ')
}

/** Stornorechnung zu einer gestellten Rechnung: gleiche Positionen mit negativer Menge. */
export function buildCancellation(original: BusinessDoc, id: string, today: string): BusinessDoc {
  return {
    id,
    kind: 'cancellation',
    status: 'draft',
    customerId: original.customerId,
    date: today,
    serviceFrom: original.serviceFrom,
    serviceTo: original.serviceTo,
    items: original.items.map(it => ({ ...it, quantity: -it.quantity })),
    intro: `hiermit storniere ich die Rechnung ${original.number} vom ${formatDate(original.date)} vollständig.`,
    closing: 'Ein bereits gezahlter Betrag wird erstattet.',
    refersTo: original.number,
    refersToId: original.id,
    buyerReference: original.buyerReference,
    ...carryHead(original),
    createdAt: new Date().toISOString(),
  }
}

/** Rechnungsentwurf aus einem Angebot. */
export function buildInvoiceFromQuote(quote: BusinessDoc, id: string, today: string, s: SellerSettings): BusinessDoc {
  return {
    id,
    kind: 'invoice',
    status: 'draft',
    customerId: quote.customerId,
    date: today,
    serviceFrom: quote.serviceFrom,
    serviceTo: quote.serviceTo,
    dueDate: addDays(today, s.paymentTermsDays),
    items: quote.items.map(it => ({ ...it })),
    intro: s.invoiceIntro,
    closing: s.invoiceClosing,
    refersTo: quote.number,
    refersToId: quote.id,
    buyerReference: quote.buyerReference,
    ...carryHead(quote),
    createdAt: new Date().toISOString(),
  }
}

// ─── Platzhalter ──────────────────────────────────────────────────────────────

export function salutation(c: Customer | undefined): string {
  if (!c) return ''
  return c.contactPerson?.trim() || (c.type === 'person' ? c.name : 'Damen und Herren')
}

export function fillPlaceholders(text: string, doc: BusinessDoc, s: SellerSettings, c: Customer | undefined): string {
  const art = docLabel(doc.kind)
  const akk = doc.kind === 'quote' ? 'unser Angebot' : `die ${art}`
  const totals = computeTotals(doc.items, s.smallBusiness)
  const vars: Record<string, string> = {
    art,
    art_akk: akk,
    nummer: doc.number ?? '',
    datum: formatDate(doc.date),
    faellig: formatDate(doc.dueDate),
    gueltig: formatDate(doc.dueDate),
    betrag: formatMoney(totals.gross),
    kunde: c?.name ?? '',
    anrede: salutation(c),
    absender: s.ownerName?.trim() || s.companyName,
  }
  return text.replace(/\{([a-z_]+)\}/g, (all, key: string) => (key in vars ? vars[key] : all))
}

/** Dateiname ohne Pfadtrenner, z.B. „RE-2026-0001 Muster GmbH.pdf“. */
export function pdfFileName(doc: BusinessDoc, c: Customer | undefined): string {
  const who = (c?.name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return `${doc.number ?? 'Entwurf'}${who ? ` ${who}` : ''}.pdf`
}

export function pdfRelPath(doc: BusinessDoc, c: Customer | undefined, folder: string): string {
  const year = (doc.date || todayIso()).slice(0, 4)
  const root = folder || DEFAULT_FOLDER
  const dir = doc.kind === 'quote' ? `${root}/Angebote/${year}` : `${root}/${year}`
  return `${dir}/${pdfFileName(doc, c)}`
}
