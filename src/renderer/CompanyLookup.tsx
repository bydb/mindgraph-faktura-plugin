// Faktura — Kundendaten suchen: bei OpenStreetMap oder aus eingefügtem Text (Impressum, Signatur).
// Füllt nur das Formular; gespeichert wird erst mit „Speichern“. Woher jedes Feld kommt, steht dabei.

import React, { useState } from 'react'
import type { CompanyCandidate, CompanyFields } from '../companyLookup'
import { FIELD_LABELS } from '../companyLookup'
import type { Customer } from '../model'
import { useApi, useHost } from './api'

type Mode = 'search' | 'text'

function hostLabel(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u }
}

/** Kandidat/Auslese → Formularfelder. Website und Träger landen in den internen Notizen. */
export function toCustomerPatch(f: CompanyFields & { operator?: string }, current: Customer): Partial<Customer> {
  const patch: Partial<Customer> = {}
  if (f.name) patch.name = f.name
  if (f.street) patch.street = f.street
  if (f.zip) patch.zip = f.zip
  if (f.city) patch.city = f.city
  if (f.country && /^[A-Z]{2}$/.test(f.country)) patch.country = f.country
  if (f.email) patch.email = f.email
  if (f.phone) patch.phone = f.phone
  if (f.vatId && current.type !== 'person') patch.vatId = f.vatId
  const extra = [
    f.operator && f.operator !== f.name ? `Träger: ${f.operator}` : '',
    f.website ? `Website: ${f.website}` : '',
  ].filter(line => line && !(current.notes ?? '').includes(line))
  if (extra.length) patch.notes = [current.notes?.trim(), ...extra].filter(Boolean).join('\n')
  return patch
}

function listFilled(patch: Partial<Customer>): string {
  const labels: Record<string, string> = { ...FIELD_LABELS, notes: 'Notizen' }
  return Object.keys(patch).map(k => labels[k] ?? k).join(', ')
}

export function CompanyLookup({ current, onApply }: { current: Customer; onApply: (patch: Partial<Customer>, note: string) => void }): React.ReactElement {
  const api = useApi()
  const host = useHost()
  const [open, setOpen] = useState(!current.name && !current.street)
  const [mode, setMode] = useState<Mode>('search')
  const [query, setQuery] = useState(current.name)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [hits, setHits] = useState<CompanyCandidate[] | null>(null)

  const apply = (f: CompanyFields & { operator?: string }, origin: string, extra = ''): void => {
    const patch = toCustomerPatch(f, current)
    if (!Object.keys(patch).length) { setNote(`Nichts zum Übernehmen gefunden.${extra ? ` ${extra}` : ''}`); return }
    onApply(patch, `${origin}: ${listFilled(patch)}. Bitte prüfen, dann speichern.${extra ? ` ${extra}` : ''}`)
    setHits(null)
    setOpen(false)
  }

  const search = async (): Promise<void> => {
    if (query.trim().length < 2 || busy) return
    setBusy(true); setError(null); setNote(null); setHits(null)
    try {
      const r = await api.searchCompany(query.trim())
      setHits(r.candidates)
      const notes: string[] = []
      if (r.webNote) notes.push(`Websuche: ${r.webNote}`)
      if (!r.candidates.length) {
        notes.push('Nichts Passendes gefunden.')
        if (r.aiNote) notes.push(r.aiNote)
        notes.push('Tipp: Name und Ort, z. B. „Medienzentrum Kassel“, oder das Impressum unter „Text einfügen“ einfügen.')
      } else if (r.aiNote && r.candidates.some(c => c.origin === 'web')) {
        notes.push(`${r.aiNote} Die Seite wurde nur über feste Muster gelesen.`)
      }
      setNote(notes.length ? notes.join(' ') : null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const extract = async (): Promise<void> => {
    if (!text.trim() || busy) return
    setBusy(true); setError(null); setNote(null)
    try {
      const r = await api.extractCompany(text)
      const usedAi = Object.values(r.source).includes('ki')
      apply(r.fields, usedAi ? 'Aus dem Text gelesen (KI, gegen den Text geprüft)' : 'Aus dem Text gelesen',
        r.aiNote ? `${r.aiNote} Gelesen wurde nur über feste Muster (Mail, Telefon, PLZ/Ort, USt-IdNr.).` : '')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div className="inv-lookup-closed">
        <button className="inv-btn" onClick={() => setOpen(true)}>Daten suchen …</button>
        <span className="inv-muted">Anschrift bei OpenStreetMap suchen oder aus Impressum/Signatur übernehmen</span>
      </div>
    )
  }

  return (
    <div className="inv-lookup">
      <div className="inv-lookup-head">
        <div className="inv-segment">
          <button className={mode === 'search' ? 'active' : ''} onClick={() => setMode('search')}>Im Netz suchen</button>
          <button className={mode === 'text' ? 'active' : ''} onClick={() => setMode('text')}>Text einfügen</button>
        </div>
        <span className="inv-spacer" />
        <button className="inv-btn" onClick={() => setOpen(false)}>Schließen</button>
      </div>

      {mode === 'search' ? (
        <>
          <div className="inv-lookup-row">
            <input value={query} placeholder="z. B. Medienzentrum Kassel oder Firmenname mit Ort" autoFocus
              onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void search() }} />
            <button className="inv-btn primary" disabled={busy || query.trim().length < 2} onClick={() => void search()}>{busy ? 'Suche …' : 'Suchen'}</button>
          </div>
          <p className="inv-muted">Der Suchbegriff geht an den Suchdienst der App und an OpenStreetMap. Gefundene Seiten liest die lokale KI; übernommen wird nur, was wörtlich auf der Seite steht.</p>
          {hits && hits.length > 0 && (
            <ul className="inv-lookup-hits">
              {hits.map((h, i) => (
                <li key={`${h.sourceUrl ?? h.osmUrl ?? ''}-${i}`}>
                  <div className="inv-lookup-hit">
                    <strong>{h.name}</strong>
                    <span>{[h.street, [h.zip, h.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || <em className="inv-muted">ohne Anschrift</em>}</span>
                    {(h.operator || h.email || h.phone || h.vatId) && (
                      <span className="inv-muted">{[h.operator && `Träger: ${h.operator}`, h.email, h.phone, h.vatId].filter(Boolean).join(' · ')}</span>
                    )}
                    <span className="inv-lookup-source">
                      {h.origin === 'web' && h.sourceUrl
                        ? <>Quelle: <a href={h.sourceUrl} onClick={e => { e.preventDefault(); void host.openLink?.(h.sourceUrl!) }}>{hostLabel(h.sourceUrl)}</a></>
                        : 'Quelle: OpenStreetMap'}
                    </span>
                  </div>
                  <button className="inv-btn" onClick={() => apply(h, h.origin === 'web' ? `Von ${hostLabel(h.sourceUrl ?? '')} übernommen` : 'Aus OpenStreetMap übernommen')}>Übernehmen</button>
                </li>
              ))}
            </ul>
          )}
          {hits?.some(h => h.origin !== 'web') && <p className="inv-muted">OpenStreetMap-Daten © OpenStreetMap-Mitwirkende (ODbL).</p>}
        </>
      ) : (
        <>
          <textarea rows={6} value={text} autoFocus placeholder="Impressum, Mail-Signatur oder Briefkopf hier einfügen"
            onChange={e => setText(e.target.value)} />
          <div className="inv-actions">
            <span className="inv-muted">Bleibt auf diesem Rechner (lokale KI). Übernommen wird nur, was wörtlich im Text steht.</span>
            <span className="inv-spacer" />
            <button className="inv-btn primary" disabled={busy || !text.trim()} onClick={() => void extract()}>{busy ? 'Lese …' : 'Auslesen'}</button>
          </div>
        </>
      )}
      {note && <p className="inv-muted inv-lookup-note">{note}</p>}
      {error && <p className="inv-error-inline" role="alert">{error}</p>}
    </div>
  )
}
