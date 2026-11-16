import { describe, it, expect } from 'vitest'
import {
  buildNominatimUrl, excerptForAddress, extractByPattern, groundFields, mergeExtraction, parseExtraction, parseLlmJson,
  parseNominatim, parseQuerySuggestions, pickPages, queryVariants, rankCandidates, stripLegalForms,
} from './companyLookup'

// Echte Antwortform von Nominatim (jsonv2, addressdetails, extratags), gekürzt.
const osm = [
  {
    osm_type: 'way', osm_id: 174815779, category: 'office', type: 'educational_institution', addresstype: 'office',
    name: 'Medienzentrum Frankfurt',
    display_name: 'Medienzentrum Frankfurt, 89, Fahrgasse, Altstadt, Frankfurt am Main, Hessen, 60311, Deutschland',
    address: { office: 'Medienzentrum Frankfurt', house_number: '89', road: 'Fahrgasse', city: 'Frankfurt am Main', postcode: '60311', country: 'Deutschland', country_code: 'de' },
    extratags: { operator: 'Medienzentrum Frankfurt e.V.', 'contact:email': 'info@example.org;team@example.org', website: 'https://www.example.org/' },
  },
  { osm_type: 'relation', osm_id: 62400, category: 'boundary', type: 'administrative', name: 'Frankfurt am Main', display_name: 'Frankfurt am Main, Hessen, Deutschland', address: {} },
  {
    osm_type: 'node', osm_id: 1, category: 'amenity', type: 'school', name: 'Grundschule Am Berg',
    display_name: 'Grundschule Am Berg, Kleinstadt, Österreich', address: { town: 'Kleinstadt', country_code: 'at' }, extratags: null,
  },
]

describe('Suche bei OpenStreetMap', () => {
  it('baut eine Anfrage für DACH mit Anschrift und Zusatzangaben', () => {
    const u = new URL(buildNominatimUrl('Medienzentrum Frankfurt'))
    expect(u.hostname).toBe('nominatim.openstreetmap.org')
    expect(u.searchParams.get('q')).toBe('Medienzentrum Frankfurt')
    expect(u.searchParams.get('addressdetails')).toBe('1')
    expect(u.searchParams.get('extratags')).toBe('1')
    expect(u.searchParams.get('countrycodes')).toBe('de,at,ch')
  })

  it('liest Anschrift, Kontakt und Träger, lässt Orte und Grenzen weg', () => {
    const list = parseNominatim(osm)
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({
      name: 'Medienzentrum Frankfurt', street: 'Fahrgasse 89', zip: '60311', city: 'Frankfurt am Main', country: 'DE',
      email: 'info@example.org', website: 'www.example.org', operator: 'Medienzentrum Frankfurt e.V.',
      osmUrl: 'https://www.openstreetmap.org/way/174815779',
    })
    expect(list[1]).toMatchObject({ name: 'Grundschule Am Berg', city: 'Kleinstadt', country: 'AT', street: undefined })
  })

  it('verträgt Unsinn', () => {
    expect(parseNominatim(null)).toEqual([])
    expect(parseNominatim({ error: 'x' })).toEqual([])
    expect(parseNominatim([null, 3, {}])).toEqual([])
  })

  it('stellt vollständige, passende Treffer nach vorn', () => {
    const list = parseNominatim(osm)
    expect(rankCandidates('Grundschule Am Berg', list)[0].name).toBe('Grundschule Am Berg')
    expect(rankCandidates('Medienzentrum', [...list].reverse())[0].name).toBe('Medienzentrum Frankfurt')
  })

  it('verwirft Treffer, die nur ein allgemeines Wort teilen (real: Kreisname → Treffer in Hamburg)', () => {
    const list = parseNominatim(osm)
    expect(rankCandidates('Medienzentrum Musterau Nord', list)).toEqual([])
    expect(rankCandidates('Medienzentrum Frankfurt', list).map(c => c.name)).toEqual(['Medienzentrum Frankfurt'])
  })

  it('sucht auch ohne Rechtsform', () => {
    expect(stripLegalForms('Muster GmbH & Co. KG Kassel')).toBe('Muster Kassel')
    expect(stripLegalForms('Medienzentrum Frankfurt e.V.')).toBe('Medienzentrum Frankfurt')
    expect(queryVariants('Beispiel GmbH Köln')).toEqual(['Beispiel GmbH Köln', 'Beispiel Köln'])
    expect(queryVariants('Medienzentrum Kassel')).toEqual(['Medienzentrum Kassel'])
  })
})

describe('KI-Antworten lesen', () => {
  it('findet JSON auch in Codezäunen und mit Vorrede', () => {
    expect(parseLlmJson('Gern:\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseLlmJson('["x","y"]')).toEqual(['x', 'y'])
    expect(parseLlmJson('kein json')).toBeNull()
  })

  it('nimmt höchstens drei neue Suchbegriffe', () => {
    const raw = '{"queries":["Medienzentrum Kassel","medienzentrum kassel","Kreisbildstelle Kassel","","a","Stadtbildstelle Kassel","x y z"]}'
    expect(parseQuerySuggestions(raw, ['Medienzentrum Kassel'])).toEqual(['Kreisbildstelle Kassel', 'Stadtbildstelle Kassel', 'x y z'])
  })

  it('liest nur bekannte Felder als Text', () => {
    expect(parseExtraction('{"name":" Beispiel  GmbH ","zip":60311,"city":"","foo":"bar"}')).toEqual({ name: 'Beispiel GmbH' })
  })
})

const impressum = `Impressum
Angaben gemäß § 5 TMG
Beispiel Software GmbH
Hauptstraße 12a
34117 Kassel
Vertreten durch: Erika Muster
Telefon: +49 561 123 45-6
E-Mail: info@beispiel-software.de
Rechnungen bitte an rechnung@beispiel-software.de
Umsatzsteuer-ID: DE 123 456 789
www.beispiel-software.de`

describe('Text auslesen', () => {
  it('erkennt Anschrift, Mail, Telefon und USt-IdNr. ohne KI', () => {
    expect(extractByPattern(impressum)).toEqual({
      name: 'Beispiel Software GmbH', street: 'Hauptstraße 12a', zip: '34117', city: 'Kassel',
      email: 'rechnung@beispiel-software.de', phone: '+49 561 123 45-6', vatId: 'DE123456789',
      website: 'www.beispiel-software.de', country: 'DE',
    })
  })

  it('liest auch eine einzeilige Signatur', () => {
    const sig = 'Medienzentrum Musterkreis | Am Markt 3 | 35037 Marburg | Tel. 06421 1234 | mz@example.de'
    expect(extractByPattern(sig)).toMatchObject({ name: 'Medienzentrum Musterkreis', street: 'Am Markt 3', zip: '35037', city: 'Marburg', phone: '06421 1234', email: 'mz@example.de' })
  })

  it('erkennt Österreich an PLZ-Präfix und UID', () => {
    expect(extractByPattern('Muster OG\nRingstraße 1\nA-1010 Wien\nUID: ATU12345678')).toMatchObject({ zip: '1010', city: 'Wien', vatId: 'ATU12345678', country: 'AT' })
  })

  it('verwirft Felder, die nicht im Text stehen (keine erfundenen Angaben)', () => {
    const ai = { name: 'Beispiel Software GmbH', street: 'Hauptstr. 12a', zip: '34117', city: 'Kassel', email: 'kontakt@beispiel-software.de', vatId: 'DE123456789', website: 'https://www.beispiel-software.de/' }
    expect(groundFields(ai, impressum)).toEqual({ name: 'Beispiel Software GmbH', zip: '34117', city: 'Kassel', vatId: 'DE123456789', website: 'https://www.beispiel-software.de/' })
  })

  it('KI-Felder vor Mustern, mit Herkunft je Feld', () => {
    const { fields, source } = mergeExtraction({ name: 'Beispiel Software GmbH', city: 'Kassel' }, { city: 'X', street: 'Hauptstraße 12a' })
    expect(fields).toEqual({ name: 'Beispiel Software GmbH', city: 'Kassel', street: 'Hauptstraße 12a' })
    expect(source).toEqual({ name: 'ki', city: 'ki', street: 'muster' })
  })
})

describe('Websuche: Seiten wählen', () => {
  const hits = [
    { title: 'Medienzentrum Musterau – Facebook', url: 'https://www.facebook.com/mz-musterau', snippet: '' },
    { title: 'Startseite', url: 'https://www.mz-musterau.example/', snippet: 'Medienzentrum Musterau-Kreis' },
    { title: 'Impressum', url: 'https://www.mz-musterau.example/impressum', snippet: 'Medienzentrum Musterau' },
    { title: 'Kreisverwaltung', url: 'https://www.kreis-musterau.example/kontakt', snippet: 'Musterau-Kreis' },
    { title: 'Medienzentren in Hessen', url: 'https://liste.example/medienzentren', snippet: 'Medienzentrum Musterau' },
    { title: 'x', url: 'ftp://alt.example/x', snippet: 'Medienzentrum Musterau' },
  ]

  it('Impressum zuerst, eine Seite je Website, ohne Netzwerke, höchstens drei', () => {
    expect(pickPages('Medienzentrum Musterau', hits)).toEqual([
      'https://www.mz-musterau.example/impressum',
      'https://www.kreis-musterau.example/kontakt',
      'https://liste.example/medienzentren',
    ])
  })

  it('schneidet lange Seiten rund um das Impressum aus', () => {
    const text = 'x'.repeat(20000) + '\nImpressum\nBeispiel GmbH\nHauptstraße 1\n34117 Kassel\n' + 'y'.repeat(20000)
    const ex = excerptForAddress(text, 2000)
    expect(ex.length).toBe(2000)
    expect(ex).toContain('34117 Kassel')
    expect(excerptForAddress('kurz')).toBe('kurz')
  })
})
