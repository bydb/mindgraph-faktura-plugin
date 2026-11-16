// Faktura — Firmensuche und Auslesen von Anschriften (rein, getestet).
//
// Zwei Wege, Kundendaten zu füllen, ohne dass etwas erfunden wird:
// 1. Suche bei OpenStreetMap (Nominatim). Die Daten kommen aus OSM; die KI schlägt höchstens
//    andere Suchbegriffe vor, wenn nichts gefunden wurde — sie liefert selbst keine Anschrift.
// 2. Text einfügen (Impressum, Signatur, Briefkopf). Die KI liest die Felder aus; jedes Feld
//    bleibt nur stehen, wenn es wörtlich im eingefügten Text vorkommt (groundFields). Feste
//    Muster (Mail, USt-IdNr., Telefon, PLZ/Ort) füllen Lücken und arbeiten auch ohne KI.

export const NOMINATIM_HOST = 'nominatim.openstreetmap.org'
export const LOOKUP_USER_AGENT = 'MindGraph-Faktura (+https://mindgraph-notes.de)'
/** Nominatim erlaubt höchstens eine Anfrage pro Sekunde. */
export const NOMINATIM_MIN_INTERVAL_MS = 1100
export const EXTRACT_MAX_CHARS = 8000

/** Felder, die eine Suche oder ein Text für einen Kunden liefern kann. */
export interface CompanyFields {
  name?: string
  street?: string
  zip?: string
  city?: string
  country?: string
  email?: string
  phone?: string
  vatId?: string
  website?: string
}

export const FIELD_LABELS: Record<keyof CompanyFields, string> = {
  name: 'Name', street: 'Straße', zip: 'PLZ', city: 'Ort', country: 'Land',
  email: 'E-Mail', phone: 'Telefon', vatId: 'USt-IdNr.', website: 'Website',
}

export interface CompanyCandidate extends CompanyFields {
  /** Ganze Anschrift laut OSM, zur Unterscheidung in der Trefferliste. */
  label: string
  /** Betreiber/Träger laut OSM (z. B. „Medienzentrum Frankfurt e.V.“). */
  operator?: string
  /** Link auf den OSM-Eintrag, zum Nachprüfen. */
  osmUrl?: string
  /** Woher die Angaben stammen: Webseite (gelesen und gegen die Seite geprüft) oder OSM. */
  origin?: 'web' | 'osm'
  /** Bei `web`: die gelesene Seite. */
  sourceUrl?: string
}

// ─── Suchbegriffe ────────────────────────────────────────────────────────────

const LEGAL_FORMS = /\b(gmbh\s*&\s*co\.?\s*kg|ggmbh|gmbh|mbh|ag|kg|ohg|gbr|ug(\s*\(haftungsbeschränkt\))?|e\.\s?v\.?|ev|eg|kgaa|se|inc\.?|ltd\.?|co\.?)(?=\s|$|,)/gi

export function stripLegalForms(q: string): string {
  return q.replace(LEGAL_FORMS, ' ').replace(/[,&]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Suchvarianten ohne KI: wie eingegeben, dann ohne Rechtsform. */
export function queryVariants(q: string): string[] {
  const base = q.replace(/\s+/g, ' ').trim()
  const out: string[] = []
  for (const v of [base, stripLegalForms(base)]) if (v.length >= 2 && !out.some(o => o.toLowerCase() === v.toLowerCase())) out.push(v)
  return out
}

export function buildNominatimUrl(query: string, limit = 8): string {
  const p = new URLSearchParams({
    q: query, format: 'jsonv2', addressdetails: '1', extratags: '1', limit: String(limit),
    countrycodes: 'de,at,ch', 'accept-language': 'de',
  })
  return `https://${NOMINATIM_HOST}/search?${p.toString()}`
}

// ─── OSM-Antwort ─────────────────────────────────────────────────────────────

interface NominatimItem {
  osm_type?: string
  osm_id?: number
  category?: string
  type?: string
  addresstype?: string
  name?: string
  display_name?: string
  address?: Record<string, string>
  extratags?: Record<string, string> | null
}

/** Reine Orte und Grenzen (eine Stadt, ein Landkreis) sind keine Anschrift. */
const NOT_AN_ADDRESS = new Set(['boundary', 'place', 'highway', 'waterway', 'natural', 'landuse', 'railway'])

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

function cleanWebsite(v: string): string {
  return v.replace(/^https?:\/\//i, '').replace(/\/$/, '')
}

export function parseNominatim(raw: unknown): CompanyCandidate[] {
  if (!Array.isArray(raw)) return []
  const out: CompanyCandidate[] = []
  for (const r of raw as NominatimItem[]) {
    if (!r || typeof r !== 'object' || NOT_AN_ADDRESS.has(str(r.category))) continue
    const a = r.address ?? {}
    const x = r.extratags ?? {}
    const name = str(r.name) || str(a[str(r.addresstype)]) || str(r.display_name).split(',')[0]
    if (!name) continue
    const street = [str(a.road) || str(a.pedestrian) || str(a.square), str(a.house_number)].filter(Boolean).join(' ')
    const c: CompanyCandidate = {
      label: str(r.display_name),
      name,
      street: street || undefined,
      zip: str(a.postcode) || undefined,
      city: str(a.city) || str(a.town) || str(a.village) || str(a.municipality) || undefined,
      country: str(a.country_code).toUpperCase() || undefined,
      email: str(x['contact:email']) || str(x.email) || undefined,
      phone: str(x['contact:phone']) || str(x.phone) || undefined,
      website: cleanWebsite(str(x['contact:website']) || str(x.website) || str(x.url)) || undefined,
      operator: str(x.operator) || undefined,
      osmUrl: r.osm_type && r.osm_id ? `https://www.openstreetmap.org/${r.osm_type}/${r.osm_id}` : undefined,
    }
    // Mehrere Werte trennt OSM mit „;“ — der erste genügt.
    for (const k of ['email', 'phone', 'website'] as const) if (c[k]) c[k] = c[k]!.split(';')[0].trim()
    if (!out.some(o => o.name === c.name && o.street === c.street && o.zip === c.zip)) out.push(c)
  }
  return out
}

const tokens = (s: string): string[] => stripLegalForms(s).toLowerCase().split(/[^a-z0-9äöüß]+/).filter(t => t.length >= 3)

/** Anteil der Suchwörter (ohne Rechtsform, ab 3 Zeichen), die im Text vorkommen. */
export function queryOverlap(query: string, text: string): number {
  const q = tokens(query)
  if (!q.length) return 0
  const hay = text.toLowerCase()
  return q.filter(t => hay.includes(t)).length / q.length
}

/**
 * Nur Treffer, die mindestens die Hälfte der Suchwörter tragen; vollständige Anschriften zuerst.
 * Ohne die Schwelle lieferte ein zu „Medienzentrum“ verkürzter Begriff Medienzentren aus ganz
 * Deutschland für die Suche nach einem Kreis-Medienzentrum mit dreiteiligem Namen (real, 16.11.2026).
 */
export function rankCandidates(query: string, list: CompanyCandidate[]): CompanyCandidate[] {
  return list
    .map((c, i) => ({ c, i, hits: queryOverlap(query, `${c.name} ${c.operator ?? ''} ${c.label}`) }))
    .filter(x => x.hits >= 0.5)
    .map(x => ({ ...x, s: x.hits + (x.c.street && x.c.zip && x.c.city ? 0.5 : 0) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(x => x.c)
}

// ─── Websuche der App: Impressum finden ──────────────────────────────────────

export interface WebHit { title: string; url: string; snippet: string }

/** Verzeichnisse, Netzwerke und Kartenseiten: dort steht selten die richtige Rechnungsanschrift. */
const WEAK_SITES = /(^|\.)(facebook|instagram|linkedin|xing|twitter|x|youtube|tiktok|wikipedia|google|bing|kununu|indeed|stepstone|yelp|tripadvisor)\.[a-z]+$/i
const IMPRINT_PATH = /impressum|imprint|kontakt|contact|anschrift|legal/i

export const MAX_PAGES_PER_SEARCH = 3

function hostOf(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return '' }
}

/**
 * Wählt höchstens drei Seiten zum Lesen: je Website eine, Impressum-/Kontaktseiten zuerst, dann
 * Seiten, deren Titel/Adresse die Suchwörter tragen. Soziale Netzwerke und Bewertungsportale fallen weg.
 */
export function pickPages(query: string, hits: WebHit[]): string[] {
  const seen = new Set<string>()
  return hits
    .map((h, i) => {
      const host = hostOf(h.url)
      const overlap = queryOverlap(query, `${h.title} ${h.url} ${h.snippet}`)
      const imprint = IMPRINT_PATH.test(h.url) ? 1 : 0
      return { h, i, host, s: imprint + overlap }
    })
    .filter(x => x.host && !WEAK_SITES.test(x.host) && /^https?:/i.test(x.h.url))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .filter(x => (seen.has(x.host) ? false : (seen.add(x.host), true)))
    .slice(0, MAX_PAGES_PER_SEARCH)
    .map(x => x.h.url)
}

const ADDRESS_MARK = /impressum|anschrift|postanschrift|kontakt|angaben gem(ä|ae)ß|\b\d{5}\s+[A-ZÄÖÜ]/i

/** Lange Seiten: das Stück rund um Impressum/Anschrift, damit es ins Modellfenster passt. */
export function excerptForAddress(text: string, max = EXTRACT_MAX_CHARS): string {
  if (text.length <= max) return text
  const m = ADDRESS_MARK.exec(text)
  const start = m ? Math.max(0, Math.min(m.index - Math.floor(max / 4), text.length - max)) : 0
  return text.slice(start, start + max)
}

/** Reicht die Auslese für einen Kunden? Name und vollständige Anschrift. */
export function isComplete(f: CompanyFields): boolean {
  return Boolean(f.name && f.street && f.zip && f.city)
}

// ─── KI: Antwort lesen ───────────────────────────────────────────────────────

/** Erstes JSON-Objekt bzw. -Array aus einer Modellantwort (Codezäune, Vorrede werden ignoriert). */
export function parseLlmJson(raw: string): unknown {
  const t = raw.replace(/```(?:json)?/gi, '')
  const starts = [t.indexOf('{'), t.indexOf('[')].filter(i => i >= 0)
  if (!starts.length) return null
  const start = Math.min(...starts)
  const close = t[start] === '{' ? '}' : ']'
  const end = t.lastIndexOf(close)
  if (end <= start) return null
  try {
    return JSON.parse(t.slice(start, end + 1))
  } catch {
    return null
  }
}

export function buildQueryPrompt(query: string): string {
  return [
    'Jemand sucht bei OpenStreetMap nach einer Firma oder Einrichtung in Deutschland, Österreich oder der Schweiz und hat nichts gefunden.',
    `Eingabe: "${query.slice(0, 200)}"`,
    'Schlage bis zu drei kürzere Suchbegriffe vor, wie die Einrichtung in OpenStreetMap heißen könnte: Kurzname plus Ort, ohne Rechtsform, ohne Straße.',
    'Erfinde keine Orte, die nicht in der Eingabe stehen.',
    'Antworte nur mit JSON: {"queries": ["…", "…"]}',
  ].join('\n')
}

export function parseQuerySuggestions(raw: string, already: string[]): string[] {
  const j = parseLlmJson(raw) as { queries?: unknown } | unknown[] | null
  const list = Array.isArray(j) ? j : Array.isArray((j as { queries?: unknown })?.queries) ? (j as { queries: unknown[] }).queries : []
  const seen = new Set(already.map(a => a.toLowerCase()))
  const out: string[] = []
  for (const q of list) {
    const s = typeof q === 'string' ? q.replace(/\s+/g, ' ').trim() : ''
    if (s.length < 2 || s.length > 120 || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
    if (out.length === 3) break
  }
  return out
}

export function buildExtractPrompt(text: string, wanted?: string): string {
  return [
    'Lies aus dem folgenden Text (Impressum, Webseite, Mail-Signatur oder Briefkopf) die Anschrift der Firma oder Einrichtung aus.',
    ...(wanted ? [`Gesucht ist: "${wanted.slice(0, 200)}". Stehen mehrere Anschriften im Text, nimm die dieser Einrichtung. Passt keine, lass alle Felder leer.`] : []),
    'Übernimm jede Angabe genau so, wie sie im Text steht. Steht eine Angabe nicht im Text, setze einen leeren String. Ergänze oder erfinde nichts.',
    'name = Firmen- oder Einrichtungsname (nicht der Name einer Person, außer es ist eine Privatperson ohne Firma).',
    'street = Straße mit Hausnummer. zip = Postleitzahl. city = Ort ohne Postleitzahl.',
    'Antworte nur mit JSON: {"name":"","street":"","zip":"","city":"","email":"","phone":"","vatId":"","website":""}',
    '',
    '--- TEXT ---',
    text.slice(0, EXTRACT_MAX_CHARS),
    '--- ENDE ---',
  ].join('\n')
}

const EXTRACT_KEYS = ['name', 'street', 'zip', 'city', 'email', 'phone', 'vatId', 'website'] as const

export function parseExtraction(raw: string): CompanyFields {
  const j = parseLlmJson(raw)
  if (!j || typeof j !== 'object' || Array.isArray(j)) return {}
  const out: CompanyFields = {}
  for (const k of EXTRACT_KEYS) {
    const v = (j as Record<string, unknown>)[k]
    if (typeof v === 'string' && v.trim()) out[k] = v.replace(/\s+/g, ' ').trim()
  }
  return out
}

// ─── Gegen den Text prüfen ───────────────────────────────────────────────────

const squash = (s: string): string => s.toLowerCase().replace(/[\s ]+/g, '')

/**
 * Behält nur Felder, die (ohne Leerraum, ohne Groß/Klein) wörtlich im Quelltext stehen.
 * Damit kann ein Modell keine Straße, Mail oder Nummer „ergänzen“, die es nicht gelesen hat.
 */
export function groundFields(fields: CompanyFields, source: string): CompanyFields {
  const src = squash(source)
  const out: CompanyFields = {}
  for (const [k, v] of Object.entries(fields) as Array<[keyof CompanyFields, string | undefined]>) {
    if (!v) continue
    const needle = k === 'website' ? squash(cleanWebsite(v)) : squash(v)
    if (needle && src.includes(needle)) out[k] = v
  }
  return out
}

// ─── Feste Muster (ohne KI) ──────────────────────────────────────────────────

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const VAT_RES = [/\bDE\s?\d{3}\s?\d{3}\s?\d{3}\b/i, /\bATU\s?\d{8}\b/i, /\bCHE[-\s]?\d{3}\.\d{3}\.\d{3}\b/i]
const PHONE_RE = /(?:^|[\s|,;(])(?:Tel(?:efon)?|Fon|Phone|Tel\.|T)\s*\.?\s*:?\s*(\+?\d[\d\s/()\-–.]{4,}\d)/i
const WEB_RE = /\b(?:https?:\/\/)?(www\.[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s,;)]*)?)/i
const ZIP_CITY_RE = /^(?:(?:D|DE|A|AT|CH)\s?-\s?)?(\d{4,5})\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß .\-/()]{1,50})$/
const STREET_RE = /^[A-ZÄÖÜ0-9][A-Za-zÄÖÜäöüß .\-']{2,60}\s\d+\s?[a-zA-Z]?(?:\s?[-/]\s?\d+[a-zA-Z]?)?$/
const STREET_WORD = /(stra(ß|ss)e|str\.|weg|platz|allee|gasse|ring|damm|ufer|chaussee|steig|pfad|markt)\b/i
const NAME_HINT = /\b(gmbh|ag|e\.\s?v\.|kg|ug|gbr|ohg|medienzentrum|kreisbildstelle|schule|gymnasium|universität|hochschule|stadt|gemeinde|landkreis|kreis|amt|ministerium|verlag|stiftung|verein|institut|akademie)\b/i
const BOILERPLATE = /impressum|angaben gem(ä|ae)ß|verantwortlich|vertreten durch|kontakt|registergericht|handelsregister|geschäftsführ|mit freundlichen|viele grüße|beste grüße/i

/** Zerlegt Text in Abschnitte: Zeilen, dazu „ | “, „ · “ und Kommas (Signaturen in einer Zeile). */
export function segments(text: string): string[] {
  return text
    .split(/\r?\n|\s[|·•]\s|;\s|,\s/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

function detectCountry(text: string): string | undefined {
  if (/\bÖsterreich\b|\bAustria\b|\bA-\d{4}\b|\bATU\d{8}\b/i.test(text)) return 'AT'
  if (/\bSchweiz\b|\bSwitzerland\b|\bCH-\d{4}\b|\bCHE[-\s]?\d{3}\./i.test(text)) return 'CH'
  if (/\bDeutschland\b|\bGermany\b|\bD-\d{5}\b|\bDE\s?\d{3}\s?\d{3}\s?\d{3}\b/i.test(text)) return 'DE'
  return undefined
}

export function extractByPattern(text: string): CompanyFields {
  const out: CompanyFields = {}
  const emails = [...text.matchAll(EMAIL_RE)].map(m => m[0])
  if (emails.length) out.email = emails.find(e => /rechnung|buchhaltung|invoice|billing|verwaltung/i.test(e)) ?? emails[0]
  for (const re of VAT_RES) {
    const m = text.match(re)
    if (m) { out.vatId = m[0].replace(/\s/g, '').toUpperCase(); break }
  }
  const phone = text.match(PHONE_RE)
  if (phone) out.phone = phone[1].replace(/\s+/g, ' ').trim()
  const web = text.match(WEB_RE)
  if (web) out.website = web[1].replace(/[.)]$/, '')

  const segs = segments(text)
  const zi = segs.findIndex(s => ZIP_CITY_RE.test(s))
  if (zi >= 0) {
    const m = segs[zi].match(ZIP_CITY_RE)!
    out.zip = m[1]
    out.city = m[2].replace(/\s+(Deutschland|Germany|Österreich|Schweiz)$/i, '').trim()
    const before = zi > 0 ? segs[zi - 1] : ''
    if (before && STREET_RE.test(before)) out.street = before
  }
  if (!out.street) {
    const s = segs.find(x => STREET_RE.test(x) && STREET_WORD.test(x))
    if (s) out.street = s
  }
  const name = segs.find(s => NAME_HINT.test(s) && !BOILERPLATE.test(s) && !s.includes('@') && !/\d{4,}/.test(s) && s.length <= 100)
  if (name) out.name = name.replace(/^(firma|einrichtung)\s*:\s*/i, '')
  const country = detectCountry(text)
  if (country) out.country = country
  return out
}

/** KI-Felder (geprüft) haben Vorrang, Muster füllen Lücken. Gibt auch an, woher jedes Feld stammt. */
export function mergeExtraction(ai: CompanyFields, pattern: CompanyFields): { fields: CompanyFields; source: Partial<Record<keyof CompanyFields, 'ki' | 'muster'>> } {
  const fields: CompanyFields = {}
  const source: Partial<Record<keyof CompanyFields, 'ki' | 'muster'>> = {}
  for (const k of Object.keys(FIELD_LABELS) as Array<keyof CompanyFields>) {
    if (ai[k]) { fields[k] = ai[k]; source[k] = 'ki' } else if (pattern[k]) { fields[k] = pattern[k]; source[k] = 'muster' }
  }
  return { fields, source }
}
