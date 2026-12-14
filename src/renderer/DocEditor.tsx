// Faktura — ein Beleg: Entwurf bearbeiten oder festgeschriebenen Beleg ansehen.
//
// Entwürfe speichern automatisch (verzögert). Festgeschriebene Belege sind nur noch lesbar;
// erlaubt sind Status (bezahlt, angenommen …), Storno, Mailversand und PDF öffnen.

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  type BusinessDoc, type DocReference, type InvoiceData, type LineItem, type Product,
  UNITS, addressLines, computeTotals, docLabel, formatMoney, formatQuantity, isEditable, lineNet, parseMoney, parseQuantity,
  statusLabel, unitCodeFor, validateForIssue,
} from '../model'
import { renderDocumentHtml } from '../template'
import { describeDoc, openMailWithPdf, useApi, useHost, useLogo } from './api'

interface Props {
  doc: BusinessDoc
  data: InvoiceData
  folder: string
  busy: boolean
  run: (fn: () => Promise<InvoiceData>) => Promise<boolean>
  setError: (e: string | null) => void
  onOpen: (id: string) => void
  onClose: () => void
  onGoToSettings: () => void
  onGoToCustomers: () => void
}

export function DocEditor(props: Props): React.ReactElement {
  return isEditable(props.doc) ? <DraftEditor {...props} /> : <IssuedView {...props} />
}

// ─── Entwurf ─────────────────────────────────────────────────────────────────

function itemFromProduct(p: Product): LineItem {
  return {
    productId: p.id, name: p.name, description: p.description, quantity: 1, unit: p.unit, unitCode: p.unitCode,
    unitPrice: p.unitPrice, taxCategory: p.taxCategory, taxRate: p.taxRate, exemptionReason: p.exemptionReason,
  }
}

const emptyItem = (): LineItem => ({ name: '', quantity: 1, unit: 'Stunde', unitCode: 'HUR', unitPrice: 0, taxCategory: 'S', taxRate: 19 })

function DraftEditor({ doc: initial, data, folder, busy, run, setError, onClose, onGoToSettings, onGoToCustomers }: Props): React.ReactElement {
  const api = useApi()
  const [doc, setDoc] = useState<BusinessDoc>(initial)
  const [dirty, setDirty] = useState(false)
  const [confirmIssue, setConfirmIssue] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const s = data.settings
  const customer = data.customers.find(c => c.id === doc.customerId)
  const orderer = doc.ordererId ? data.customers.find(c => c.id === doc.ordererId) : undefined
  const refs = doc.references ?? []
  const setRefs = (next: DocReference[]): void => update({ references: next.length ? next : undefined })
  const totals = computeTotals(doc.items, s.smallBusiness)
  const issues = useMemo(() => validateForIssue(doc, customer, s), [doc, customer, s])
  const errors = issues.filter(i => i.level === 'error')
  const docRef = useRef(doc)
  docRef.current = doc

  const update = (patch: Partial<BusinessDoc>): void => { setDoc(d => ({ ...d, ...patch })); setDirty(true) }
  const updateItem = (i: number, patch: Partial<LineItem>): void =>
    update({ items: doc.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) })
  const moveItem = (i: number, dir: -1 | 1): void => {
    const items = [...doc.items]
    const j = i + dir
    if (j < 0 || j >= items.length) return
    ;[items[i], items[j]] = [items[j], items[i]]
    update({ items })
  }

  // Automatisch speichern, 800 ms nach der letzten Eingabe.
  useEffect(() => {
    if (!dirty) return
    const t = setTimeout(() => {
      setDirty(false)
      void run(() => api.saveDraft(folder, docRef.current))
    }, 800)
    return () => clearTimeout(t)
  }, [api, doc, dirty, folder, run])

  const saveNow = async (): Promise<boolean> => {
    setDirty(false)
    return run(() => api.saveDraft(folder, docRef.current))
  }

  const issue = async (): Promise<void> => {
    setConfirmIssue(false)
    if (!(await saveNow())) return
    await run(() => api.issue(folder, doc.id))
  }

  const remove = async (): Promise<void> => {
    setDirty(false)
    if (await run(() => api.deleteDraft(folder, doc.id))) onClose()
  }

  const isQuote = doc.kind === 'quote'
  const showTax = !s.smallBusiness

  return (
    <div className="inv-body inv-editor">
      <div className="inv-editor-head">
        <button className="inv-link" onClick={() => { if (dirty) void saveNow(); onClose() }}>← Alle Belege</button>
        <h2>{docLabel(doc.kind)} <span className="inv-muted">Entwurf</span></h2>
        <span className="inv-muted inv-save-state">{dirty || busy ? 'Speichert …' : 'Gespeichert'}</span>
      </div>

      <div className="inv-grid">
        <section className="inv-card">
          <h3>Empfänger</h3>
          {data.customers.length === 0 ? (
            <p className="inv-muted">Noch keine Kunden. <button className="inv-link" onClick={onGoToCustomers}>Kunden anlegen</button></p>
          ) : (
            <label className="inv-field">
              <span>Kunde</span>
              <select value={doc.customerId} onChange={e => update({ customerId: e.target.value })}>
                <option value="">— wählen —</option>
                {data.customers.map(c => <option key={c.id} value={c.id}>{c.name} ({c.number})</option>)}
              </select>
            </label>
          )}
          {customer && (
            <div className="inv-address">
              {[...addressLines(customer).slice(1), customer.email].filter(Boolean).map((l, i) => <div key={i}>{l}</div>)}
              {customer.leitwegId && <div className="inv-muted">Leitweg-ID {customer.leitwegId}</div>}
            </div>
          )}
          {data.customers.length > 1 && (
            <label className="inv-field">
              <span>Auftraggeber <em>nur wenn ein anderer bestellt hat, als die Rechnung erhält</em></span>
              <select value={doc.ordererId ?? ''} onChange={e => update({ ordererId: e.target.value || undefined })}>
                <option value="">— derselbe wie der Empfänger —</option>
                {data.customers.filter(c => c.id !== doc.customerId).map(c => <option key={c.id} value={c.id}>{c.name} ({c.number})</option>)}
              </select>
            </label>
          )}
          {orderer && orderer.id !== doc.customerId && (
            <div className="inv-address inv-muted">Steht unter der Überschrift: Auftraggeber: {addressLines(orderer).join(', ')}</div>
          )}
        </section>

        <section className="inv-card">
          <h3>Daten</h3>
          <div className="inv-row">
            <label className="inv-field"><span>{isQuote ? 'Angebotsdatum' : 'Rechnungsdatum'}</span>
              <input type="date" value={doc.date} onChange={e => update({ date: e.target.value })} /></label>
            <label className="inv-field"><span>{isQuote ? 'Gültig bis' : 'Fällig am'}</span>
              <input type="date" value={doc.dueDate ?? ''} onChange={e => update({ dueDate: e.target.value || undefined })} /></label>
          </div>
          <div className="inv-row">
            <label className="inv-field"><span>Leistung ab{isQuote ? <em> optional</em> : ''}</span>
              <input type="date" value={doc.serviceFrom ?? ''} onChange={e => update({ serviceFrom: e.target.value || undefined })} /></label>
            <label className="inv-field"><span>bis <em>leer = ein Tag</em></span>
              <input type="date" value={doc.serviceTo ?? ''} onChange={e => update({ serviceTo: e.target.value || undefined })} /></label>
          </div>
        </section>
      </div>

      <section className="inv-card">
        <h3>Betreff und Angaben im Kopf</h3>
        <label className="inv-field">
          <span>Betreff <em>optional, steht fett unter der Überschrift, z. B. Programm oder Projekt</em></span>
          <input value={doc.subject ?? ''} onChange={e => update({ subject: e.target.value || undefined })} />
        </label>
        <label className="inv-field">
          <span>Ihr Zeichen / Bestellnummer <em>optional</em></span>
          <input value={doc.buyerReference ?? ''} onChange={e => update({ buyerReference: e.target.value || undefined })} />
        </label>
        <div className="inv-field">
          <span>Weitere Angaben <em>optional, erscheinen neben Nummer und Datum, z. B. Akkreditierungs-Nr., Kostenstelle, Vertrags-Nr.</em></span>
          {refs.map((r, i) => (
            <div className="inv-ref-row" key={i}>
              <input placeholder="Bezeichnung" aria-label="Bezeichnung" value={r.label} onChange={e => setRefs(refs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <input placeholder="Wert" aria-label="Wert" value={r.value} onChange={e => setRefs(refs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <button className="inv-icon" title="Entfernen" onClick={() => setRefs(refs.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div><button className="inv-btn" onClick={() => setRefs([...refs, { label: '', value: '' }])}>+ Angabe</button></div>
        </div>
      </section>

      <section className="inv-card">
        <h3>Positionen</h3>
        <table className="inv-items">
          <thead>
            <tr><th>Leistung</th><th className="num">Menge</th><th>Einheit</th><th className="num">Einzelpreis netto</th>{showTax && <th>USt.</th>}<th className="num">Betrag</th><th /></tr>
          </thead>
          <tbody>
            {doc.items.map((it, i) => (
              <ItemRow key={i} item={it} showTax={showTax}
                onChange={p => updateItem(i, p)}
                onRemove={() => update({ items: doc.items.filter((_, j) => j !== i) })}
                onUp={i > 0 ? () => moveItem(i, -1) : undefined}
                onDown={i < doc.items.length - 1 ? () => moveItem(i, 1) : undefined}
              />
            ))}
          </tbody>
        </table>
        <div className="inv-add-items">
          {data.products.length > 0 && (
            <select value="" onChange={e => {
              const p = data.products.find(x => x.id === e.target.value)
              if (p) update({ items: [...doc.items, itemFromProduct(p)] })
            }}>
              <option value="">+ Leistung aus Liste …</option>
              {data.products.map(p => <option key={p.id} value={p.id}>{p.name} — {formatMoney(p.unitPrice)} / {p.unit}</option>)}
            </select>
          )}
          <button className="inv-btn" onClick={() => update({ items: [...doc.items, emptyItem()] })}>+ Freie Position</button>
        </div>

        <table className="inv-sum">
          <tbody>
            {showTax && <tr><td>Summe netto</td><td className="num">{formatMoney(totals.net)}</td></tr>}
            {showTax && totals.groups.map(g => (
              <tr key={`${g.category}${g.rate}${g.exemptionReason ?? ''}`}>
                <td>{g.category === 'E' ? `Steuerfrei (${formatMoney(g.net)})` : `${g.rate} % USt. auf ${formatMoney(g.net)}`}</td>
                <td className="num">{formatMoney(g.tax)}</td>
              </tr>
            ))}
            <tr className="total"><td>{isQuote ? 'Angebotssumme' : 'Gesamtbetrag'}</td><td className="num">{formatMoney(totals.gross)}</td></tr>
          </tbody>
        </table>
        {s.smallBusiness && <p className="inv-muted">Kleinunternehmer: Auf dem Beleg steht der Hinweis nach § 19 UStG, Umsatzsteuer wird nicht ausgewiesen.</p>}
      </section>

      <section className="inv-card">
        <h3>Texte</h3>
        <label className="inv-field"><span>Einleitung <em>nach der Anrede</em></span>
          <textarea rows={2} value={doc.intro ?? ''} onChange={e => update({ intro: e.target.value })} /></label>
        <label className="inv-field"><span>Schluss <em>Platzhalter: {'{faellig}'}, {'{gueltig}'}, {'{betrag}'}</em></span>
          <textarea rows={2} value={doc.closing ?? ''} onChange={e => update({ closing: e.target.value })} /></label>
      </section>

      <Preview doc={doc} data={data} />

      {issues.length > 0 && (
        <section className="inv-card inv-issues">
          <h3>Vor dem Festschreiben</h3>
          <ul>
            {issues.map((i, k) => <li key={k} className={i.level}>{i.message}</li>)}
          </ul>
          {errors.some(e => e.message.includes('Einstellungen')) && <button className="inv-link" onClick={onGoToSettings}>Firmendaten ergänzen</button>}
        </section>
      )}

      <div className="inv-actions">
        {confirmDelete ? (
          <span className="inv-confirm">Entwurf löschen? <button className="inv-btn danger" onClick={() => void remove()}>Löschen</button><button className="inv-btn" onClick={() => setConfirmDelete(false)}>Abbrechen</button></span>
        ) : (
          <button className="inv-btn" disabled={busy} onClick={() => setConfirmDelete(true)}>Entwurf löschen</button>
        )}
        <span className="inv-spacer" />
        {confirmIssue ? (
          <span className="inv-confirm">
            {isQuote ? 'Angebot' : 'Rechnung'} mit fortlaufender Nummer festschreiben? Danach ist sie nicht mehr änderbar{isQuote ? '' : ' — Korrekturen nur per Storno'}.
            <button className="inv-btn primary" onClick={() => void issue()}>Festschreiben</button>
            <button className="inv-btn" onClick={() => setConfirmIssue(false)}>Abbrechen</button>
          </span>
        ) : (
          <button className="inv-btn primary" disabled={busy || errors.length > 0}
            title={errors.length ? 'Erst die Hinweise oben beheben' : undefined}
            onClick={() => { setError(null); setConfirmIssue(true) }}>
            Festschreiben und PDF erzeugen
          </button>
        )}
      </div>
    </div>
  )
}

function priceText(cents: number): string {
  return formatMoney(cents).replace(/\s?€$/, '').replace(/\./g, '')
}

function ItemRow({ item, showTax, onChange, onRemove, onUp, onDown }: {
  item: LineItem
  showTax: boolean
  onChange: (p: Partial<LineItem>) => void
  onRemove: () => void
  onUp?: () => void
  onDown?: () => void
}): React.ReactElement {
  // Zahlenfelder als Text halten, damit „1,“ beim Tippen nicht verschwindet.
  const [qty, setQty] = useState(formatQuantity(item.quantity))
  const [price, setPrice] = useState(priceText(item.unitPrice))
  // Zeilen sind über den Index verschlüsselt: nach Entfernen/Verschieben den Text an den
  // tatsächlichen Wert angleichen, sofern er nicht schon dasselbe bedeutet.
  useEffect(() => { if (parseQuantity(qty) !== item.quantity) setQty(formatQuantity(item.quantity)) }, [item.quantity]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (parseMoney(price) !== item.unitPrice) setPrice(priceText(item.unitPrice)) }, [item.unitPrice]) // eslint-disable-line react-hooks/exhaustive-deps
  const taxValue = item.taxCategory === 'E' ? 'E' : String(item.taxRate)
  return (
    <>
      <tr>
        <td><input className="inv-item-name" placeholder="Bezeichnung" value={item.name} onChange={e => onChange({ name: e.target.value })} /></td>
        <td className="num"><input className="inv-num" value={qty} onChange={e => { setQty(e.target.value); const q = parseQuantity(e.target.value); if (q !== null) onChange({ quantity: q }) }} /></td>
        <td>
          <select value={item.unit} onChange={e => onChange({ unit: e.target.value, unitCode: unitCodeFor(e.target.value) })}>
            {UNITS.map(u => <option key={u.code} value={u.label}>{u.label}</option>)}
            {!UNITS.some(u => u.label === item.unit) && <option value={item.unit}>{item.unit}</option>}
          </select>
        </td>
        <td className="num"><input className="inv-num" value={price} onChange={e => { setPrice(e.target.value); const c = parseMoney(e.target.value); if (c !== null) onChange({ unitPrice: c }) }} /></td>
        {showTax && (
          <td>
            <select value={taxValue} onChange={e => {
              const v = e.target.value
              onChange(v === 'E'
                ? { taxCategory: 'E', taxRate: 0, exemptionReason: item.exemptionReason || 'Steuerfrei nach § 4 Nr. 21 UStG' }
                : { taxCategory: 'S', taxRate: Number(v), exemptionReason: undefined })
            }}>
              <option value="19">19 %</option>
              <option value="7">7 %</option>
              <option value="E">steuerfrei</option>
            </select>
          </td>
        )}
        <td className="num">{formatMoney(lineNet(item))}</td>
        <td className="inv-item-tools">
          <button className="inv-icon" title="Nach oben" disabled={!onUp} onClick={onUp}>↑</button>
          <button className="inv-icon" title="Nach unten" disabled={!onDown} onClick={onDown}>↓</button>
          <button className="inv-icon" title="Entfernen" onClick={onRemove}>×</button>
        </td>
      </tr>
      <tr className="inv-item-sub">
        <td colSpan={showTax ? 7 : 6}>
          <textarea rows={Math.min(8, Math.max(1, (item.description ?? '').split('\n').length))} placeholder="Beschreibung (optional), z. B. Inhalte, Termin, Ort" value={item.description ?? ''}
            onChange={e => onChange({ description: e.target.value || undefined })} />
          {showTax && item.taxCategory === 'E' && (
            <input className="inv-exempt" placeholder="Hinweis auf die Steuerbefreiung (Pflicht)" value={item.exemptionReason ?? ''}
              onChange={e => onChange({ exemptionReason: e.target.value })} />
          )}
        </td>
      </tr>
    </>
  )
}

function Preview({ doc, data }: { doc: BusinessDoc; data: InvoiceData }): React.ReactElement {
  const [open, setOpen] = useState(false)
  const customer = doc.customer ?? data.customers.find(c => c.id === doc.customerId)
  const orderer = doc.orderer ?? data.customers.find(c => c.id === doc.ordererId)
  const logo = useLogo()
  const html = useMemo(() => (open ? renderDocumentHtml(doc, customer, data.settings, logo, orderer) : ''), [open, doc, customer, orderer, data.settings, logo])
  return (
    <section className="inv-card">
      <button className="inv-link" onClick={() => setOpen(o => !o)}>{open ? 'Vorschau ausblenden' : 'Vorschau anzeigen'}</button>
      {/* sandbox ohne Rechte: kein Skript, keine Navigation — die Vorlage escaped ohnehin alles */}
      {open && <iframe className="inv-preview" sandbox="" srcDoc={html} title="Vorschau" />}
    </section>
  )
}

// ─── Festgeschrieben ─────────────────────────────────────────────────────────

function IssuedView({ doc, data, folder, busy, run, setError, onOpen, onClose }: Props): React.ReactElement {
  const api = useApi()
  const host = useHost()
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [mailBusy, setMailBusy] = useState(false)
  // Festgeschriebene Belege zeigen das Logo nur, wenn es beim Ausstellen schon gesetzt war (Kopie der Firmendaten).
  const currentLogo = useLogo()
  const logo = (doc.seller ?? data.settings).logoFile ? currentLogo : ''
  const related = data.docs.filter(d => d.refersToId === doc.id || d.id === doc.refersToId)

  const sendMail = async (): Promise<void> => {
    setMailBusy(true)
    try {
      await openMailWithPdf(host, api, folder, doc, data)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setMailBusy(false)
    }
  }

  // Über den Host: öffnet das PDF im eingebauten Betrachter (API ≥0.2.3), nur bei einem Klick.
  const openPdf = async (): Promise<void> => {
    if (!doc.pdfPath || !host.openLink) return
    const res = await host.openLink(doc.pdfPath)
    if (res !== 'opened') setError(`Das PDF ließ sich nicht öffnen (${doc.pdfPath}).`)
  }

  const duplicate = async (): Promise<void> => {
    try {
      const res = await api.duplicate(folder, doc.id)
      await run(async () => res.data)
      onOpen(res.newId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const fromQuote = async (): Promise<void> => {
    try {
      const res = await api.fromQuote(folder, doc.id)
      await run(async () => res.data)
      onOpen(res.newId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="inv-body inv-editor">
      <div className="inv-editor-head">
        <button className="inv-link" onClick={onClose}>← Alle Belege</button>
        <h2>{describeDoc(doc)}</h2>
        <span className={`inv-status s-${doc.status}`}>{statusLabel(doc)}</span>
      </div>

      <div className="inv-actions top">
        <button className="inv-btn primary" disabled={!doc.pdfPath || mailBusy} onClick={() => void sendMail()}>
          {mailBusy ? 'Bereite Mail vor …' : 'Per Mail senden'}
        </button>
        <button className="inv-btn" disabled={!doc.pdfPath} onClick={() => void openPdf()}>PDF öffnen</button>
        {doc.kind !== 'cancellation' && (
          <button className="inv-btn" disabled={busy} title="Neuer Entwurf mit demselben Empfänger, Betreff, Angaben und Positionen" onClick={() => void duplicate()}>Als neuen Entwurf kopieren</button>
        )}

        {doc.kind === 'invoice' && doc.status === 'issued' && <button className="inv-btn" disabled={busy} onClick={() => void run(() => api.setStatus(folder, doc.id, 'paid'))}>Als bezahlt markieren</button>}
        {doc.kind === 'invoice' && doc.status === 'paid' && <button className="inv-btn" disabled={busy} onClick={() => void run(() => api.setStatus(folder, doc.id, 'issued'))}>Wieder auf offen</button>}

        {doc.kind === 'quote' && doc.status !== 'invoiced' && (
          <>
            {doc.status !== 'accepted' && <button className="inv-btn" disabled={busy} onClick={() => void run(() => api.setStatus(folder, doc.id, 'accepted'))}>Angenommen</button>}
            {doc.status !== 'declined' && <button className="inv-btn" disabled={busy} onClick={() => void run(() => api.setStatus(folder, doc.id, 'declined'))}>Abgelehnt</button>}
            <button className="inv-btn" disabled={busy} onClick={() => void fromQuote()}>In Rechnung umwandeln</button>
          </>
        )}

        <span className="inv-spacer" />
        {doc.kind === 'invoice' && (doc.status === 'issued' || doc.status === 'paid') && (
          confirmCancel ? (
            <span className="inv-confirm">
              Stornorechnung mit eigener Nummer erzeugen?
              <button className="inv-btn danger" onClick={() => { setConfirmCancel(false); void run(() => api.cancel(folder, doc.id)) }}>Stornieren</button>
              <button className="inv-btn" onClick={() => setConfirmCancel(false)}>Abbrechen</button>
            </span>
          ) : (
            <button className="inv-btn" disabled={busy} onClick={() => setConfirmCancel(true)}>Stornieren …</button>
          )
        )}
      </div>

      {related.length > 0 && (
        <div className="inv-related">
          Verknüpft: {related.map(r => (
            <button key={r.id} className="inv-link" onClick={() => onOpen(r.id)}>{describeDoc(r)}</button>
          ))}
        </div>
      )}

      <p className="inv-muted">
        Festgeschrieben am {new Date(doc.issuedAt ?? doc.createdAt).toLocaleString('de-DE')}
        {doc.paidAt ? ` · bezahlt am ${new Date(doc.paidAt).toLocaleDateString('de-DE')}` : ''}
        {doc.pdfPath ? ` · ${doc.pdfPath}` : ''}
      </p>
      <iframe className="inv-preview tall" sandbox="" srcDoc={renderDocumentHtml(doc, doc.customer, data.settings, logo, doc.orderer)} title="Beleg" />
    </div>
  )
}
