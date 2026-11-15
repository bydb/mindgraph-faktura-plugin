// Faktura — Arbeitsbereich-Tab: Belege, Kunden, Leistungen, Firmendaten.

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  type BusinessDoc, type DocKind, type InvoiceData,
  addDays, computeTotals, docLabel, formatDate, formatMoney, isOverdue, statusLabel, todayIso,
} from '../model'
import { LogoContext, newId, readFolder, useApi, writeFolder } from './api'
import { DocEditor } from './DocEditor'
import { CustomersPane, ProductsPane, SettingsPane } from './MasterData'

type Section = 'docs' | 'customers' | 'products' | 'settings'
type Filter = 'all' | 'open' | 'overdue' | 'invoices' | 'quotes' | 'drafts'

export default function InvoicesView(): React.ReactElement {
  const api = useApi()
  const [folder, setFolder] = useState(readFolder)
  const [data, setData] = useState<InvoiceData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [section, setSection] = useState<Section>('docs')
  const [openId, setOpenId] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState(false)
  const [logo, setLogo] = useState('')
  const [logoRev, setLogoRev] = useState(0)

  const reload = useCallback(async () => {
    try {
      setData(await api.load(folder))
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [api, folder])

  useEffect(() => { setData(null); setOpenId(null); void reload() }, [reload])

  // Logo für die Vorschau. Neu laden bei anderem Ordner, anderem Dateinamen oder nach Austausch (logoRev).
  const logoFile = data?.settings.logoFile
  useEffect(() => {
    let alive = true
    if (!logoFile) { setLogo(''); return }
    api.readLogo(folder).then(r => { if (alive) setLogo(r.dataUrl ?? '') }, () => { if (alive) setLogo('') })
    return () => { alive = false }
  }, [api, folder, logoFile, logoRev])

  /** Jede Änderung liefert den neuen Gesamtstand zurück. */
  const run = useCallback(async (fn: () => Promise<InvoiceData>): Promise<boolean> => {
    setBusy(true)
    try {
      setData(await fn())
      setError(null)
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  const createDoc = useCallback(async (kind: DocKind) => {
    if (!data) return
    const s = data.settings
    const today = todayIso()
    const doc: BusinessDoc = {
      id: newId(),
      kind,
      status: 'draft',
      customerId: data.customers[0]?.id ?? '',
      date: today,
      serviceFrom: kind === 'invoice' ? today : undefined,
      dueDate: addDays(today, kind === 'quote' ? s.quoteValidityDays : s.paymentTermsDays),
      items: [],
      intro: kind === 'quote' ? s.quoteIntro : s.invoiceIntro,
      closing: kind === 'quote' ? s.quoteClosing : s.invoiceClosing,
      createdAt: new Date().toISOString(),
    }
    if (await run(() => api.saveDraft(folder, doc))) {
      setSection('docs')
      setOpenId(doc.id)
    }
  }, [api, data, folder, run])

  const openDoc = data?.docs.find(d => d.id === openId) ?? null

  return (
    <LogoContext.Provider value={logo}>
    <div className="inv-root">
      <header className="inv-header">
        <div className="inv-title">
          <h1>Faktura</h1>
          <span className="inv-folder" title="Ablageordner im Vault">{folder}/</span>
        </div>
        <nav className="inv-nav" role="tablist">
          {([['docs', 'Belege'], ['customers', 'Kunden'], ['products', 'Leistungen'], ['settings', 'Firmendaten']] as const).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={section === id} className={section === id ? 'active' : ''}
              onClick={() => { setSection(id); setOpenId(null) }}>{label}</button>
          ))}
        </nav>
        <div className="inv-header-actions">
          <button className="inv-btn" disabled={!data || busy} onClick={() => void createDoc('quote')}>Neues Angebot</button>
          <button className="inv-btn primary" disabled={!data || busy} onClick={() => void createDoc('invoice')}>Neue Rechnung</button>
        </div>
      </header>

      {error && (
        <div className="inv-error" role="alert">
          {error.split('\n').map((l, i) => <div key={i}>{l}</div>)}
          <button className="inv-link" onClick={() => setError(null)}>Schließen</button>
        </div>
      )}

      {!data ? (
        <div className="inv-empty">{error ? '' : 'Lade …'}</div>
      ) : section === 'docs' && openDoc ? (
        <DocEditor
          key={openDoc.id}
          doc={openDoc}
          data={data}
          folder={folder}
          busy={busy}
          run={run}
          setError={setError}
          onOpen={setOpenId}
          onClose={() => setOpenId(null)}
          onGoToSettings={() => { setSection('settings'); setOpenId(null) }}
          onGoToCustomers={() => { setSection('customers'); setOpenId(null) }}
        />
      ) : section === 'docs' ? (
        <DocList data={data} filter={filter} setFilter={setFilter} onOpen={setOpenId} />
      ) : section === 'customers' ? (
        <CustomersPane data={data} folder={folder} busy={busy} run={run} />
      ) : section === 'products' ? (
        <ProductsPane data={data} folder={folder} busy={busy} run={run} />
      ) : (
        <SettingsPane data={data} folder={folder} busy={busy} run={run} logo={logo} onLogoChanged={() => setLogoRev(r => r + 1)} onFolderChange={f => { writeFolder(f); setFolder(f) }} />
      )}
    </div>
    </LogoContext.Provider>
  )
}

function DocList({ data, filter, setFilter, onOpen }: {
  data: InvoiceData
  filter: Filter
  setFilter: (f: Filter) => void
  onOpen: (id: string) => void
}): React.ReactElement {
  const today = todayIso()
  const year = today.slice(0, 4)
  const small = data.settings.smallBusiness
  const gross = (d: BusinessDoc): number => computeTotals(d.items, (d.seller ?? data.settings).smallBusiness).gross
  const customerName = (d: BusinessDoc): string => d.customer?.name ?? data.customers.find(c => c.id === d.customerId)?.name ?? '—'

  const stats = useMemo(() => {
    const invoices = data.docs.filter(d => d.kind !== 'quote' && d.status !== 'draft')
    const open = invoices.filter(d => d.kind === 'invoice' && d.status === 'issued')
    const overdue = open.filter(d => isOverdue(d, today))
    // Umsatz im Jahr: gestellte Rechnungen inkl. Stornos (die heben sich gegenseitig auf).
    const revenue = invoices.filter(d => d.date.startsWith(year)).reduce((s, d) => s + gross(d), 0)
    return {
      open: open.reduce((s, d) => s + gross(d), 0), openCount: open.length,
      overdue: overdue.reduce((s, d) => s + gross(d), 0), overdueCount: overdue.length,
      revenue,
    }
  }, [data, today, year])

  const docs = useMemo(() => {
    const list = data.docs.filter(d => {
      switch (filter) {
        case 'open': return d.kind === 'invoice' && d.status === 'issued'
        case 'overdue': return isOverdue(d, today)
        case 'invoices': return d.kind !== 'quote'
        case 'quotes': return d.kind === 'quote'
        case 'drafts': return d.status === 'draft'
        default: return true
      }
    })
    // Entwürfe oben, dann nach Datum absteigend, dann Nummer absteigend.
    return list.sort((a, b) =>
      (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1)
      || b.date.localeCompare(a.date)
      || (b.number ?? '').localeCompare(a.number ?? ''))
  }, [data, filter, today])

  return (
    <div className="inv-body">
      <div className="inv-stats">
        <div className="inv-stat"><span className="inv-stat-label">Offen</span><span className="inv-stat-value">{formatMoney(stats.open)}</span><span className="inv-stat-sub">{stats.openCount} Rechnung{stats.openCount === 1 ? '' : 'en'}</span></div>
        <div className={`inv-stat ${stats.overdueCount ? 'warn' : ''}`}><span className="inv-stat-label">Überfällig</span><span className="inv-stat-value">{formatMoney(stats.overdue)}</span><span className="inv-stat-sub">{stats.overdueCount} Rechnung{stats.overdueCount === 1 ? '' : 'en'}</span></div>
        <div className="inv-stat"><span className="inv-stat-label">Umsatz {year}</span><span className="inv-stat-value">{formatMoney(stats.revenue)}</span><span className="inv-stat-sub">{small ? 'ohne USt. (§ 19)' : 'brutto, gestellt'}</span></div>
      </div>

      <div className="inv-filters">
        {([['all', 'Alle'], ['open', 'Offen'], ['overdue', 'Überfällig'], ['invoices', 'Rechnungen'], ['quotes', 'Angebote'], ['drafts', 'Entwürfe']] as const).map(([id, label]) => (
          <button key={id} className={`inv-chip ${filter === id ? 'active' : ''}`} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>

      {docs.length === 0 ? (
        <div className="inv-empty">
          {data.docs.length === 0
            ? <>Noch keine Belege. Tragen Sie zuerst unter „Firmendaten“ Ihre Angaben ein und legen Sie Kunden und Leistungen an.</>
            : 'Keine Belege in dieser Auswahl.'}
        </div>
      ) : (
        <table className="inv-table">
          <thead>
            <tr><th>Nummer</th><th>Art</th><th>Kunde</th><th>Datum</th><th>Fällig / gültig</th><th className="num">Betrag</th><th>Status</th></tr>
          </thead>
          <tbody>
            {docs.map(d => (
              <tr key={d.id} onClick={() => onOpen(d.id)} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') onOpen(d.id) }}>
                <td className="mono">{d.number ?? '—'}</td>
                <td>{docLabel(d.kind)}</td>
                <td>{customerName(d)}</td>
                <td>{formatDate(d.date)}</td>
                <td>{d.kind === 'cancellation' ? '' : formatDate(d.dueDate)}</td>
                <td className="num">{formatMoney(gross(d))}</td>
                <td><span className={`inv-status s-${isOverdue(d, today) ? 'overdue' : d.status}`}>{isOverdue(d, today) ? 'Überfällig' : statusLabel(d)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
