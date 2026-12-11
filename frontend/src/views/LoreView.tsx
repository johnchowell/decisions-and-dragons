import { useEffect, useRef, useState } from 'react'
import {
  downloadText,
  Icon,
  Modal,
  SegmentedControl,
  Select,
  StatusBadge,
  TextField,
  useConfirm,
  useToast,
} from '@web/library'
import {
  api,
  type Character,
  type LoreEntry,
  type LoreEntryInput,
  type LoreRouteResponse,
} from '../api'

type LoreScope = 'all' | 'world' | 'character'

export interface LoreViewProps {
  characters: Character[]
  selectedCharacterId: number
  focusEntryId: number | null
  onClearFocus: () => void
}

export function LoreView({
  characters,
  selectedCharacterId,
  focusEntryId,
  onClearFocus,
}: LoreViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [entries, setEntries] = useState<LoreEntry[]>([])
  const [scope, setScope] = useState<LoreScope>('all')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<number | null>(null)

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<LoreEntry | null>(null)
  const [form, setForm] = useState<LoreEntryInput>({
    characterId: 0,
    title: '',
    category: 'World',
    content: '',
    tags: '',
    pinned: false,
  })

  const [routeQuery, setRouteQuery] = useState('')
  const [routing, setRouting] = useState(false)
  const [routeResult, setRouteResult] = useState<LoreRouteResponse | null>(null)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handleExportLoreJson = async () => {
    setExporting(true)
    try {
      const jsonText = await api.exportLoreJson()
      const stamp = new Date().toISOString().slice(0, 10)
      downloadText(`dnd-lore-${stamp}.json`, jsonText, 'application/json;charset=utf-8')
      toast('Exported all campaign and character lore to JSON.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Lore export failed', 'err')
    } finally {
      setExporting(false)
    }
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    try {
      const text = await file.text()
      const parsed = JSON.parse(text)
      const res = await api.importLoreJson(parsed)
      toast(
        `Imported ${res.imported.characters} NPCs and ${res.imported.loreEntries} lore entries. Reloading...`,
        'ok',
      )
      window.setTimeout(() => window.location.reload(), 600)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Lore import failed', 'err')
    } finally {
      setImporting(false)
    }
  }

  const loadLore = async () => {
    try {
      const list = await api.listLore({
        characterId: scope === 'world' ? undefined : selectedCharacterId || undefined,
        scope,
        category: categoryFilter || undefined,
        q: query.trim() || undefined,
      })
      setEntries(list)
      if (focusEntryId && list.some((e) => e.id === focusEntryId)) {
        setActiveId(focusEntryId)
        onClearFocus()
      } else if (!activeId || !list.some((e) => e.id === activeId)) {
        setActiveId(list[0]?.id ?? null)
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to load lore', 'err')
    }
  }

  useEffect(() => {
    void loadLore()
  }, [scope, categoryFilter, selectedCharacterId, focusEntryId])

  const activeEntry = entries.find((e) => e.id === activeId) ?? null
  const categories = Array.from(new Set(['World', 'History', 'Secret', 'Faction', 'Arcana', 'Event', ...entries.map((e) => e.category)])).sort()

  const charName = (charId: number) =>
    charId === 0 ? 'World Lore' : characters.find((c) => c.id === charId)?.name ?? `NPC #${charId}`

  const openCreate = () => {
    setEditing(null)
    setForm({
      characterId: scope === 'character' ? selectedCharacterId : 0,
      title: '',
      category: 'World',
      content: '',
      tags: '',
      pinned: false,
    })
    setModalOpen(true)
  }

  const openEdit = (e: LoreEntry) => {
    setEditing(e)
    setForm({
      characterId: e.characterId,
      title: e.title,
      category: e.category,
      content: e.content,
      tags: e.tags,
      pinned: e.pinned,
      source: e.source,
    })
    setModalOpen(true)
  }

  const saveEntry = async () => {
    if (!form.title.trim() || !form.content.trim()) {
      toast('Title and content are required.', 'err')
      return
    }
    try {
      if (editing) {
        const updated = await api.updateLore(editing.id, form)
        setActiveId(updated.id)
        toast('Lore updated', 'ok')
      } else {
        const created = await api.createLore(form)
        setActiveId(created.id)
        toast('Lore entry added', 'ok')
      }
      setModalOpen(false)
      await loadLore()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  }

  const togglePin = async (e: LoreEntry) => {
    try {
      await api.updateLore(e.id, {
        characterId: e.characterId,
        title: e.title,
        category: e.category,
        content: e.content,
        tags: e.tags,
        pinned: !e.pinned,
        source: e.source,
      })
      await loadLore()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'err')
    }
  }

  const removeEntry = async (e: LoreEntry) => {
    const ok = await confirm({
      title: 'Delete lore entry',
      message: `Remove "${e.title}" from the campaign lore tracker?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteLore(e.id)
      await loadLore()
      toast('Lore entry deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const runLoreRouter = async () => {
    if (!routeQuery.trim()) {
      toast('Enter a lore question or campaign event.', 'err')
      return
    }
    setRouting(true)
    try {
      const res = await api.routeLore({
        query: routeQuery.trim(),
        characterId: selectedCharacterId || undefined,
      })
      setRouteResult(res)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Lore check failed', 'err')
    } finally {
      setRouting(false)
    }
  }

  return (
    <div className="dnd-page">
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h3 className="dnd-card__title">
            <Icon name="compass" size={16} />
            Lore Canon Check (D3)
          </h3>
          <span className="dnd-muted">Check whether a question is covered by existing campaign canon</span>
        </div>

        <div className="dnd-form-grid">
          <div className="dnd-row">
            <input
              className="dnd-input"
              style={{ flex: 1, minWidth: 240 }}
              aria-label="Lore query or event"
              placeholder="Ask a lore question or describe an event (e.g. Does Millhaven let riders in after midnight?)..."
              value={routeQuery}
              onChange={(e) => setRouteQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void runLoreRouter() } }}
            />
            <button
              type="button"
              className="lib-btn lib-btn--primary dnd-btn"
              disabled={routing}
              onClick={runLoreRouter}
            >
              {routing ? <Icon name="refresh" size={15} /> : <Icon name="zap" size={15} />}
              {routing ? 'Checking...' : 'Check Canon'}
            </button>
          </div>

          {routeResult && (
            <div className="dnd-lore-box">
              <div className="dnd-row dnd-row--between" style={{ marginBottom: 8 }}>
                <div className="dnd-row">
                  <StatusBadge tone={routeResult.coveredByCanon ? 'ok' : 'warn'}>
                    {routeResult.coveredByCanon ? 'Covered by Canon' : 'New / Unrecorded Fact'} ({(routeResult.coveredProbability * 100).toFixed(0)}%)
                  </StatusBadge>
                </div>
                <span className="dnd-muted dnd-mono" style={{ fontSize: 12 }}>
                  D3: {routeResult.d3LatencyMs} ms
                </span>
              </div>

              {routeResult.relevantEntries.length > 0 ? (
                <div className="dnd-list">
                  {routeResult.relevantEntries.slice(0, 4).map((e) => (
                    <div key={e.id} className="dnd-item">
                      <div className="dnd-item__body">
                        <div className="dnd-item__title">
                          <span>{e.title}</span>
                          <StatusBadge tone="info">{e.category}</StatusBadge>
                        </div>
                        <div className="dnd-item__desc">{e.content}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="dnd-muted" style={{ fontSize: 12 }}>
                  No matching lore entries found yet.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="dnd-card">
        <div className="dnd-row dnd-row--between">
          <div className="dnd-row" style={{ flex: 1 }}>
            <input
              className="dnd-input"
              style={{ maxWidth: 280 }}
              aria-label="Search lore"
              placeholder="Search title, tags, or text..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void loadLore() } }}
            />
            <button type="button" className="lib-btn dnd-btn" onClick={() => void loadLore()}>
              <Icon name="search" size={14} />
              Search
            </button>
            <SegmentedControl<LoreScope>
              ariaLabel="Lore scope"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all', label: 'All' },
                { value: 'world', label: 'World' },
                { value: 'character', label: 'Selected NPC' },
              ]}
            />
            <Select
              ariaLabel="Filter by category"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[
                { value: '', label: 'All categories' },
                ...categories.map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>
          <div className="dnd-row">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportFile(e)}
            />
            <button
              type="button"
              className="lib-btn dnd-btn"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <Icon name="upload" size={14} />
              {importing ? 'Importing...' : 'Import Lore JSON'}
            </button>
            <button
              type="button"
              className="lib-btn dnd-btn"
              disabled={exporting}
              onClick={() => void handleExportLoreJson()}
            >
              <Icon name="download" size={14} />
              {exporting ? 'Exporting...' : 'Export Lore JSON'}
            </button>
            <button type="button" className="lib-btn lib-btn--primary dnd-btn" onClick={openCreate}>
              <Icon name="plus" size={15} />
              New Lore Entry
            </button>
          </div>
        </div>
      </div>

      <div className="dnd-lore-grid">
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="layers" size={16} />
              Entries
            </h3>
            <span className="dnd-muted">{entries.length}</span>
          </div>
          {entries.length === 0 ? (
            <p className="dnd-muted">No matching lore entries found.</p>
          ) : (
            <div className="dnd-list">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className={`dnd-item${entry.id === activeEntry?.id ? ' dnd-item--active' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setActiveId(entry.id)}
                >
                  <div className="dnd-item__body">
                    <div className="dnd-item__title">
                      {entry.pinned && <Icon name="starFill" size={13} />}
                      <span>{entry.title}</span>
                    </div>
                    <div className="dnd-row" style={{ marginTop: 5 }}>
                      <StatusBadge tone="neutral">{entry.category}</StatusBadge>
                      <StatusBadge tone={entry.characterId === 0 ? 'info' : 'ok'}>
                        {charName(entry.characterId)}
                      </StatusBadge>
                      {entry.source === 'lm' && <StatusBadge tone="warn">LM</StatusBadge>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="dnd-card">
          {!activeEntry ? (
            <p className="dnd-muted">Select a lore entry to read or edit its details.</p>
          ) : (
            <>
              <div className="dnd-card__head">
                <div>
                  <h3 style={{ margin: '0 0 6px 0', fontSize: 18 }}>{activeEntry.title}</h3>
                  <div className="dnd-row">
                    <StatusBadge tone="neutral">{activeEntry.category}</StatusBadge>
                    <StatusBadge tone={activeEntry.characterId === 0 ? 'info' : 'ok'}>
                      {charName(activeEntry.characterId)}
                    </StatusBadge>
                    <StatusBadge tone={activeEntry.source === 'lm' ? 'warn' : 'neutral'}>
                      Source: {activeEntry.source.toUpperCase()}
                    </StatusBadge>
                  </div>
                </div>
                <div className="dnd-row">
                  <button type="button" className="dnd-icon-btn" onClick={() => togglePin(activeEntry)}>
                    <Icon name={activeEntry.pinned ? 'starFill' : 'star'} size={14} />
                    {activeEntry.pinned ? 'Pinned' : 'Pin'}
                  </button>
                  <button type="button" className="dnd-icon-btn" onClick={() => openEdit(activeEntry)}>
                    <Icon name="edit" size={14} />
                    Edit
                  </button>
                  <button
                    type="button"
                    className="dnd-icon-btn dnd-icon-btn--danger"
                    onClick={() => removeEntry(activeEntry)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </div>

              <div className="dnd-prose" style={{ marginBottom: 14 }}>
                {activeEntry.content.split(/\n{2,}/).map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
              </div>

              {activeEntry.tags && (
                <div className="dnd-muted dnd-mono" style={{ fontSize: 12 }}>
                  Tags: {activeEntry.tags}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Lore Entry' : 'New Lore Entry'}
        width="min(560px, 100%)"
      >
        <div className="dnd-form-grid">
          <TextField
            label="Title"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Scope</label>
              <Select
                ariaLabel="Lore entry scope"
                width="100%"
                value={String(form.characterId)}
                onChange={(v) => setForm((f) => ({ ...f, characterId: Number(v) }))}
                options={[
                  { value: '0', label: 'World Lore (Shared)' },
                  ...characters.map((c) => ({ value: String(c.id), label: c.name })),
                ]}
              />
            </div>
            <TextField
              label="Category"
              value={form.category ?? 'World'}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
            />
          </div>
          <div>
            <label className="dnd-field-label">Content</label>
            <textarea
              className="dnd-textarea"
              style={{ minHeight: 130 }}
              value={form.content}
              onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
            />
          </div>
          <TextField
            label="Tags (comma-separated)"
            value={form.tags ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
          />
          <label className="dnd-checkbox-row">
            <input
              type="checkbox"
              checked={Boolean(form.pinned)}
              onChange={(e) => setForm((f) => ({ ...f, pinned: e.target.checked }))}
            />
            <span>Pin to NPC decision context</span>
          </label>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={saveEntry}>
              Save Entry
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
