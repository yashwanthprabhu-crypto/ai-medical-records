import { ArrowUpDown, ArrowUpRight, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { EmptyState, ErrorNotice } from '../components/common'
import { Topbar } from '../components/Layout'
import { RecordFormModal } from '../components/RecordForm'
import { SearchBox } from '../components/SearchBox'
import { dateLabel } from '../lib/format'
import { useDebouncedValue, usePagedList } from '../lib/hooks'
import { isRecordType, RECORDS } from '../lib/records'
import { useSession } from '../session/session'
import type { AnyRecord, ListSort, RecordType } from '../types'

const SORT_LABELS: Record<ListSort, string> = { newest: 'Newest first', oldest: 'Oldest first', name: 'A–Z' }

export function RecordListPage() {
  const { type } = useParams()
  if (!isRecordType(type)) return <Navigate to="/" replace />
  return <RecordList key={type} type={type} />
}

function RecordList({ type }: { type: RecordType }) {
  const config = RECORDS[type]
  const { can, clinicalAccess } = useSession()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<ListSort>(type === 'doctors' ? 'name' : 'newest')
  const [adding, setAdding] = useState(false)
  const debouncedSearch = useDebouncedValue(search.trim())
  const list = usePagedList<AnyRecord>(`/${type}`, { search: debouncedSearch, sort })
  const writePermission = `${config.singular}:write`
  const sortOptions: ListSort[] = type === 'visits' ? ['newest', 'oldest'] : ['newest', 'oldest', 'name']

  return (
    <>
      <Topbar
        context={<div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{config.plural}</strong></div>}
        actions={<SearchBox value={search} onChange={setSearch} placeholder={`Search ${config.plural.toLowerCase()}`} label={`Search ${config.plural.toLowerCase()}`} />}
      />
      <div className="page-content">
        <section className="list-heading">
          <div><span className="eyebrow">CARE RECORDS</span><h1>{config.plural}</h1><p>Manage and review your {config.plural.toLowerCase()} records.</p></div>
          {can(writePermission) && <button type="button" className="button button-primary" onClick={() => setAdding(true)}><Plus size={17} /> Add {config.singular}</button>}
        </section>
        {list.error && <ErrorNotice message={list.error} onRetry={list.reload} />}
        <section className="panel records-panel">
          <div className="records-toolbar">
            <div aria-live="polite"><strong>{list.loading ? '…' : list.total}</strong> {list.total === 1 ? 'record' : 'records'}{debouncedSearch && <span> matching “{debouncedSearch}”</span>}{!list.loading && list.items.length < list.total && <span> · showing {list.items.length}</span>}</div>
            <label className="filter-button"><ArrowUpDown size={14} /><span className="visually-hidden">Sort</span><select aria-label="Sort records" value={sort} onChange={(event) => setSort(event.currentTarget.value as ListSort)}>{sortOptions.map((option) => <option key={option} value={option}>{SORT_LABELS[option]}</option>)}</select></label>
          </div>
          {list.loading
            ? <div className="empty-inline large">Loading {config.plural.toLowerCase()}…</div>
            : list.items.length === 0
              ? <EmptyState icon={config.icon} title={debouncedSearch ? 'No matching records' : `No ${config.plural.toLowerCase()} yet`} detail={debouncedSearch ? 'Try another name, ID, or keyword.' : `Add your first ${config.singular} to get started.`} />
              : <div className="table-scroll"><table>
                  <thead><tr><th>{config.columns[0]}</th><th>{config.columns[1]}</th><th>Details</th><th>Date</th><th aria-label="Open" /></tr></thead>
                  <tbody>{list.items.map((record, index) => {
                    const row = config.row(record, clinicalAccess)
                    const href = `/${type}/${record.id}`
                    return <tr key={record.id} className="clickable-row" onClick={() => navigate(href)}>
                      <td><div className="person-cell"><span className={`person-avatar avatar-${index % 4}`}>{row.badge}</span><span><Link to={href} className="row-link" onClick={(event) => event.stopPropagation()}>{row.title}</Link><small>{row.subtitle}</small></span></div></td>
                      <td><span className="id-label">{row.meta}</span></td>
                      <td>{row.subtitle}</td>
                      <td>{dateLabel(row.date)}</td>
                      <td><ArrowUpRight size={15} className="row-arrow" /></td>
                    </tr>
                  })}</tbody>
                </table></div>}
          {list.hasMore && !list.loading && <div className="load-more"><button type="button" className="button button-quiet" disabled={list.loadingMore} onClick={list.loadMore}>{list.loadingMore ? 'Loading…' : `Load more (${list.total - list.items.length} left)`}</button></div>}
        </section>
      </div>
      {adding && <RecordFormModal type={type} onClose={() => setAdding(false)} onSaved={(saved) => { setAdding(false); navigate(`/${type}/${saved.id}`) }} />}
    </>
  )
}
