// Rechnungen-Plugin — Stammdaten: Kunden, Leistungen, Firmendaten.

import React, { useState } from 'react'
import {
  type Customer, type CustomerType, type InvoiceData, type Product, type SellerSettings,
  LOGO_MAX_BYTES, UNITS, detectLogoMime, formatMoney, parseMoney, unitCodeFor,
} from '../model'
import { bytesToBase64, newId, useApi } from './api'
import { CompanyLookup } from './CompanyLookup'

interface PaneProps {
  data: InvoiceData
  folder: string
  busy: boolean
  run: (fn: () => Promise<InvoiceData>) => Promise<boolean>
}

const TYPE_LABEL: Record<CustomerType, string> = { company: 'Firma', person: 'Privatperson', public: 'Öffentliche Hand' }

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }): React.ReactElement {
  return <label className="inv-field"><span>{label}{hint && <em> {hint}</em>}</span>{children}</label>
}

// ─── Kunden ──────────────────────────────────────────────────────────────────

const emptyCustomer = (): Customer => ({ id: newId(), number: '', type: 'company', name: '', street: '', zip: '', city: '', country: 'DE' })

export function CustomersPane({ data, folder, busy, run }: PaneProps): React.ReactElement {
  const api = useApi()
  const [edit, setEditState] = useState<Customer | null>(null)
  const [lookupNote, setLookupNote] = useState<string | null>(null)
  const setEdit = (c: Customer | null): void => { setEditState(c); if (!c) setLookupNote(null) }
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const list = data.customers
    .filter(c => !q || [c.name, c.number, c.city, c.email, c.contactPerson].some(v => v?.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'))

  if (edit) {
    const set = (p: Partial<Customer>): void => setEditState({ ...edit, ...p })
    const isNew = !data.customers.some(c => c.id === edit.id)
    const used = data.docs.some(d => d.customerId === edit.id)
    return (
      <div className="inv-body">
        <section className="inv-card inv-form">
          <h3>{isNew ? 'Neuer Kunde' : `Kunde ${edit.number}`}</h3>
          <div className="inv-segment">
            {(Object.keys(TYPE_LABEL) as CustomerType[]).map(t => (
              <button key={t} className={edit.type === t ? 'active' : ''} onClick={() => set({ type: t })}>{TYPE_LABEL[t]}</button>
            ))}
          </div>
          {edit.type !== 'person' && (
            <CompanyLookup current={edit} onApply={(patch, note) => { set(patch); setLookupNote(note) }} />
          )}
          {lookupNote && <p className="inv-lookup-applied" role="status">{lookupNote}</p>}
          <Field label={edit.type === 'person' ? 'Name' : 'Firma / Behörde / Schule'}><input value={edit.name} onChange={e => set({ name: e.target.value })} autoFocus /></Field>
          <Field label="Ansprechpartner" hint="optional, erscheint als „z. Hd.“ und in der Anrede"><input value={edit.contactPerson ?? ''} onChange={e => set({ contactPerson: e.target.value || undefined })} /></Field>
          {edit.type !== 'person' && (
            <Field label="Zusatzzeilen der Anschrift" hint="optional, eine je Zeile: Abteilung, Buchungskreis, Dienststelle … stehen unter dem Namen">
              <textarea rows={Math.max(2, (edit.addressExtra ?? '').split('\n').length)} value={edit.addressExtra ?? ''} onChange={e => set({ addressExtra: e.target.value || undefined })} />
            </Field>
          )}
          <Field label="Straße und Hausnummer" hint={edit.addressExtra?.trim() ? 'darf leer bleiben, wenn die Stelle eine eigene Postleitzahl hat' : undefined}><input value={edit.street} onChange={e => set({ street: e.target.value })} /></Field>
          <div className="inv-row">
            <Field label="PLZ"><input value={edit.zip} onChange={e => set({ zip: e.target.value })} /></Field>
            <Field label="Ort"><input value={edit.city} onChange={e => set({ city: e.target.value })} /></Field>
            <Field label="Land"><input value={edit.country} maxLength={2} onChange={e => set({ country: e.target.value.toUpperCase() })} /></Field>
          </div>
          <div className="inv-row">
            <Field label="E-Mail für Rechnungen"><input type="email" value={edit.email ?? ''} onChange={e => set({ email: e.target.value || undefined })} /></Field>
            <Field label="Telefon" hint="optional"><input value={edit.phone ?? ''} onChange={e => set({ phone: e.target.value || undefined })} /></Field>
          </div>
          {edit.type !== 'person' && (
            <Field label="USt-IdNr." hint="optional"><input value={edit.vatId ?? ''} onChange={e => set({ vatId: e.target.value || undefined })} /></Field>
          )}
          {edit.type === 'public' && (
            <Field label="Leitweg-ID" hint="für XRechnung, beim Auftraggeber erfragen"><input value={edit.leitwegId ?? ''} onChange={e => set({ leitwegId: e.target.value || undefined })} /></Field>
          )}
          <Field label="Notizen" hint="intern, erscheint nicht auf Belegen"><textarea rows={2} value={edit.notes ?? ''} onChange={e => set({ notes: e.target.value || undefined })} /></Field>
          <div className="inv-actions">
            {!isNew && (
              <button className="inv-btn" disabled={busy || used} title={used ? 'Es gibt Belege für diesen Kunden' : undefined}
                onClick={async () => { if (await run(() => api.deleteCustomer(folder, edit.id))) setEdit(null) }}>Löschen</button>
            )}
            <span className="inv-spacer" />
            <button className="inv-btn" onClick={() => setEdit(null)}>Abbrechen</button>
            <button className="inv-btn primary" disabled={busy || !edit.name.trim()}
              onClick={async () => { if (await run(() => api.upsertCustomer(folder, edit))) setEdit(null) }}>Speichern</button>
          </div>
          {used && <p className="inv-muted">Änderungen gelten für neue Belege. Festgeschriebene Belege behalten die Anschrift von damals.</p>}
        </section>
      </div>
    )
  }

  return (
    <div className="inv-body">
      <div className="inv-toolbar">
        <input className="inv-search" placeholder="Kunden suchen …" value={query} onChange={e => setQuery(e.target.value)} />
        <button className="inv-btn primary" onClick={() => setEdit(emptyCustomer())}>Neuer Kunde</button>
      </div>
      {list.length === 0 ? (
        <div className="inv-empty">{data.customers.length ? 'Kein Treffer.' : 'Noch keine Kunden angelegt.'}</div>
      ) : (
        <table className="inv-table">
          <thead><tr><th>Nr.</th><th>Name</th><th>Art</th><th>Ort</th><th>E-Mail</th><th className="num">Belege</th></tr></thead>
          <tbody>
            {list.map(c => (
              <tr key={c.id} onClick={() => setEdit({ ...c })} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') setEdit({ ...c }) }}>
                <td className="mono">{c.number}</td>
                <td>{c.name}{c.contactPerson ? <span className="inv-muted"> · {c.contactPerson}</span> : null}</td>
                <td>{TYPE_LABEL[c.type]}</td>
                <td>{c.city}</td>
                <td>{c.email}</td>
                <td className="num">{data.docs.filter(d => d.customerId === c.id && d.status !== 'draft').length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ─── Leistungen ──────────────────────────────────────────────────────────────

const emptyProduct = (): Product => ({ id: newId(), name: '', unit: 'Stunde', unitCode: 'HUR', unitPrice: 0, taxCategory: 'S', taxRate: 19 })

export function ProductsPane({ data, folder, busy, run }: PaneProps): React.ReactElement {
  const api = useApi()
  const [edit, setEdit] = useState<Product | null>(null)
  const [priceText, setPriceText] = useState('')
  const small = data.settings.smallBusiness

  const startEdit = (p: Product): void => {
    setEdit({ ...p })
    setPriceText(p.unitPrice ? formatMoney(p.unitPrice).replace(/\s?€$/, '').replace(/\./g, '') : '')
  }

  if (edit) {
    const set = (p: Partial<Product>): void => setEdit({ ...edit, ...p })
    const isNew = !data.products.some(p => p.id === edit.id)
    const price = parseMoney(priceText)
    const taxValue = edit.taxCategory === 'E' ? 'E' : String(edit.taxRate)
    const valid = edit.name.trim() && price !== null && (edit.taxCategory !== 'E' || small || edit.exemptionReason?.trim())
    return (
      <div className="inv-body">
        <section className="inv-card inv-form">
          <h3>{isNew ? 'Neue Leistung' : 'Leistung bearbeiten'}</h3>
          <Field label="Bezeichnung" hint="z. B. Beratung, Ganztagesschulung"><input value={edit.name} onChange={e => set({ name: e.target.value })} autoFocus /></Field>
          <Field label="Beschreibung" hint="optional, Standardtext auf dem Beleg"><textarea rows={2} value={edit.description ?? ''} onChange={e => set({ description: e.target.value || undefined })} /></Field>
          <div className="inv-row">
            <Field label="Einheit">
              <select value={edit.unit} onChange={e => set({ unit: e.target.value, unitCode: unitCodeFor(e.target.value) })}>
                {UNITS.map(u => <option key={u.code} value={u.label}>{u.label}</option>)}
              </select>
            </Field>
            <Field label="Preis netto in €"><input value={priceText} placeholder="0,00" onChange={e => setPriceText(e.target.value)} /></Field>
            {!small && (
              <Field label="Umsatzsteuer">
                <select value={taxValue} onChange={e => {
                  const v = e.target.value
                  set(v === 'E'
                    ? { taxCategory: 'E', taxRate: 0, exemptionReason: edit.exemptionReason || 'Steuerfrei nach § 4 Nr. 21 UStG' }
                    : { taxCategory: 'S', taxRate: Number(v), exemptionReason: undefined })
                }}>
                  <option value="19">19 %</option>
                  <option value="7">7 %</option>
                  <option value="E">steuerfrei</option>
                </select>
              </Field>
            )}
          </div>
          {!small && edit.taxCategory === 'E' && (
            <Field label="Hinweis auf die Steuerbefreiung" hint="steht auf dem Beleg; bei § 4 Nr. 21 ist eine Bescheinigung der Landesbehörde nötig">
              <input value={edit.exemptionReason ?? ''} onChange={e => set({ exemptionReason: e.target.value })} />
            </Field>
          )}
          <div className="inv-actions">
            {!isNew && <button className="inv-btn" disabled={busy} onClick={async () => { if (await run(() => api.deleteProduct(folder, edit.id))) setEdit(null) }}>Löschen</button>}
            <span className="inv-spacer" />
            <button className="inv-btn" onClick={() => setEdit(null)}>Abbrechen</button>
            <button className="inv-btn primary" disabled={busy || !valid}
              onClick={async () => { if (await run(() => api.upsertProduct(folder, { ...edit, unitPrice: price ?? 0 }))) setEdit(null) }}>Speichern</button>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="inv-body">
      <div className="inv-toolbar">
        <span className="inv-muted">Leistungen sind Vorlagen. Auf einem Beleg lässt sich jede Position noch anpassen.</span>
        <button className="inv-btn primary" onClick={() => startEdit(emptyProduct())}>Neue Leistung</button>
      </div>
      {data.products.length === 0 ? (
        <div className="inv-empty">Noch keine Leistungen. Legen Sie z. B. „Beratung“ (Stunde) oder „Schulung“ (Tag) an.</div>
      ) : (
        <table className="inv-table">
          <thead><tr><th>Bezeichnung</th><th>Einheit</th><th className="num">Preis netto</th>{!small && <th>USt.</th>}</tr></thead>
          <tbody>
            {[...data.products].sort((a, b) => a.name.localeCompare(b.name, 'de')).map(p => (
              <tr key={p.id} onClick={() => startEdit(p)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') startEdit(p) }}>
                <td>{p.name}</td>
                <td>{p.unit}</td>
                <td className="num">{formatMoney(p.unitPrice)}</td>
                {!small && <td>{p.taxCategory === 'E' ? 'steuerfrei' : `${p.taxRate} %`}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ─── Firmendaten ─────────────────────────────────────────────────────────────

export function SettingsPane({ data, folder, busy, run, logo, onLogoChanged, onFolderChange }: PaneProps & {
  logo: string
  onLogoChanged: () => void
  onFolderChange: (f: string) => void
}): React.ReactElement {
  const api = useApi()
  const [s, setS] = useState<SellerSettings>(data.settings)
  const [folderText, setFolderText] = useState(folder)
  // Das Logo wird sofort gespeichert und gehört nicht zum Formular.
  const withoutLogo = (x: SellerSettings): Omit<SellerSettings, 'logoFile'> => { const { logoFile: _l, ...rest } = x; return rest }
  const dirty = JSON.stringify(withoutLogo(s)) !== JSON.stringify(withoutLogo(data.settings))
  const [logoError, setLogoError] = useState<string | null>(null)
  const pickLogo = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setLogoError(null)
    if (file.size > LOGO_MAX_BYTES) { setLogoError('Das Logo ist größer als 1 MB. Bitte eine kleinere Datei wählen.'); return }
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (!detectLogoMime(bytes)) { setLogoError('Bitte eine PNG-, JPEG-, WebP- oder SVG-Datei wählen.'); return }
    if (await run(() => api.setLogo(folder, bytesToBase64(bytes)))) onLogoChanged()
  }
  const set = (p: Partial<SellerSettings>): void => setS({ ...s, ...p })
  const text = (key: keyof SellerSettings, label: string, hint?: string, type = 'text'): React.ReactElement => (
    <Field label={label} hint={hint}><input type={type} value={String(s[key] ?? '')} onChange={e => set({ [key]: e.target.value } as Partial<SellerSettings>)} /></Field>
  )
  const area = (key: keyof SellerSettings, label: string, hint?: string, rows = 2): React.ReactElement => (
    <Field label={label} hint={hint}><textarea rows={rows} value={String(s[key] ?? '')} onChange={e => set({ [key]: e.target.value } as Partial<SellerSettings>)} /></Field>
  )
  const hasNumbers = data.docs.some(d => d.number)

  return (
    <div className="inv-body">
      <div className="inv-grid">
        <section className="inv-card inv-form">
          <h3>Absender</h3>
          {text('companyName', 'Firmen- bzw. Ihr Name')}
          {text('ownerName', 'Inhaber / Unterschrift', 'optional')}
          {text('street', 'Straße und Hausnummer')}
          <div className="inv-row">{text('zip', 'PLZ')}{text('city', 'Ort')}</div>
          <div className="inv-row">{text('email', 'E-Mail')}{text('phone', 'Telefon')}</div>
          {text('website', 'Website', 'optional')}
        </section>

        <section className="inv-card inv-form">
          <h3>Steuer und Bank</h3>
          {text('taxNumber', 'Steuernummer', 'Steuernummer oder USt-IdNr. ist Pflicht')}
          {text('vatId', 'USt-IdNr.', 'optional')}
          <label className="inv-check">
            <input type="checkbox" checked={s.smallBusiness} onChange={e => set({ smallBusiness: e.target.checked })} />
            <span>Kleinunternehmer nach § 19 UStG <em>keine Umsatzsteuer auf Belegen, Hinweis wird ergänzt</em></span>
          </label>
          {text('bankName', 'Bank')}
          {text('iban', 'IBAN')}
          {text('bic', 'BIC', 'optional')}
        </section>

        <section className="inv-card inv-form">
          <h3>Nummern und Fristen</h3>
          <div className="inv-row">
            {text('invoicePrefix', 'Kürzel Rechnungen')}
            {text('quotePrefix', 'Kürzel Angebote')}
          </div>
          <p className="inv-muted">Nummern laufen je Jahr fortlaufend, z. B. {s.invoicePrefix || 'RE'}-{new Date().getFullYear()}-0001. {hasNumbers ? 'Ein geänderter Kürzel beginnt einen neuen Nummernkreis — besser nicht mitten im Jahr ändern.' : ''}</p>
          <div className="inv-row">
            <Field label="Zahlungsziel (Tage)"><input type="number" min={0} value={s.paymentTermsDays} onChange={e => set({ paymentTermsDays: Math.max(0, Number(e.target.value) || 0) })} /></Field>
            <Field label="Angebote gültig (Tage)"><input type="number" min={0} value={s.quoteValidityDays} onChange={e => set({ quoteValidityDays: Math.max(0, Number(e.target.value) || 0) })} /></Field>
          </div>
        </section>

        <section className="inv-card inv-form">
          <h3>Standardtexte</h3>
          {area('invoiceIntro', 'Rechnung: Einleitung')}
          {area('invoiceClosing', 'Rechnung: Schluss', '{faellig} = Fälligkeitsdatum')}
          {area('quoteIntro', 'Angebot: Einleitung')}
          {area('quoteClosing', 'Angebot: Schluss', '{gueltig} = gültig bis')}
          {text('mailSubject', 'Mail: Betreff', '{art} {nummer}')}
          {area('mailBody', 'Mail: Text', '{anrede} {art_akk} {nummer} {datum} {betrag} {absender}', 6)}
        </section>
      </div>

      <section className="inv-card inv-form">
        <h3>Logo</h3>
        <div className="inv-logo-row">
          <div className="inv-logo-box">
            {logo ? <img src={logo} alt="Firmenlogo" /> : <span className="inv-muted">{data.settings.logoFile ? 'Logodatei fehlt oder ist nicht lesbar' : 'Kein Logo'}</span>}
          </div>
          <div className="inv-logo-actions">
            <label className={`inv-btn${busy ? ' disabled' : ''}`}>
              {data.settings.logoFile ? 'Logo ersetzen …' : 'Logo wählen …'}
              <input type="file" hidden disabled={busy} accept="image/png,image/jpeg,image/webp,image/svg+xml"
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; void pickLogo(f) }} />
            </label>
            {data.settings.logoFile && (
              <button className="inv-btn" disabled={busy} onClick={() => void run(() => api.removeLogo(folder)).then(ok => ok && onLogoChanged())}>Entfernen</button>
            )}
          </div>
        </div>
        <p className="inv-muted">Erscheint oben rechts auf neuen Angeboten und Rechnungen. PNG, JPEG, WebP oder SVG, höchstens 1 MB; am besten ein breites Logo mit transparentem Hintergrund. Bereits ausgestellte PDFs bleiben unverändert.</p>
        {logoError && <p className="inv-error-inline" role="alert">{logoError}</p>}
      </section>

      <section className="inv-card inv-form">
        <h3>Ablage</h3>
        <Field label="Ordner im Vault" hint="Daten in rechnungsdaten.json, PDFs nach Jahr sortiert">
          <input value={folderText} onChange={e => setFolderText(e.target.value)} />
        </Field>
        {folderText.trim() && folderText.trim() !== folder && (
          <p className="inv-muted">
            Beim Wechsel wird nichts verschoben: Die Ansicht liest dann die Daten im neuen Ordner.
            <button className="inv-btn" onClick={() => onFolderChange(folderText.trim().replace(/^\/+|\/+$/g, ''))}>Ordner übernehmen</button>
          </p>
        )}
      </section>

      <div className="inv-actions sticky">
        <span className="inv-muted">Die Angaben gelten für neue Belege. Festgeschriebene behalten ihre Daten.</span>
        <span className="inv-spacer" />
        <button className="inv-btn" disabled={!dirty} onClick={() => setS(data.settings)}>Verwerfen</button>
        <button className="inv-btn primary" disabled={busy || !dirty} onClick={() => void run(() => api.saveSettings(folder, s))}>Speichern</button>
      </div>
    </div>
  )
}
