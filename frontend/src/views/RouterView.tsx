import { useEffect, useState } from 'react'
import { downloadText, Icon, SortableTable, StatusBadge, useToast, type SortableColumn } from '@web/library'
import { api, type Character, type DecisionLogEntry, type StatusResponse } from '../api'

export interface RouterViewProps {
  status: StatusResponse | null
  characters: Character[]
  onRefreshStatus: () => Promise<void>
}

export function RouterView({ status, characters, onRefreshStatus }: RouterViewProps) {
  const toast = useToast()
  const [allHistory, setAllHistory] = useState<DecisionLogEntry[]>([])
  const [exporting, setExporting] = useState(false)

  const handleExport = async () => {
    setExporting(true)
    try {
      const jsonText = await api.exportLoreJson()
      const stamp = new Date().toISOString().slice(0, 10)
      downloadText(`dnd-lore-${stamp}.json`, jsonText, 'application/json;charset=utf-8')
      toast('Exported campaign and character lore to JSON.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed', 'err')
    } finally {
      setExporting(false)
    }
  }

  useEffect(() => {
    void api.listAllHistory(50).then(setAllHistory).catch(() => {})
  }, [])

  const charName = (id: number) => characters.find((c) => c.id === id)?.name ?? `#${id}`

  const columns: SortableColumn<DecisionLogEntry>[] = [
    {
      key: 'id',
      header: 'Turn',
      width: '64px',
      sortValue: (r) => r.id,
      cell: (r) => <span className="dnd-mono">#{r.id}</span>,
    },
    {
      key: 'character',
      header: 'NPC',
      width: '150px',
      sortValue: (r) => charName(r.characterId),
      cell: (r) => charName(r.characterId),
    },
    {
      key: 'chosen',
      header: 'Chosen Action',
      width: 'minmax(180px, 1.4fr)',
      sortValue: (r) => r.chosenLabel,
      cell: (r) => (
        <div className="dnd-row">
          <span>{r.chosenLabel}</span>
          <StatusBadge
            tone={
              r.chosenKind === 'tool'
                ? 'info'
                : r.chosenKind === 'onetime'
                  ? 'warn'
                  : r.chosenKind === 'builtin'
                    ? 'neutral'
                    : 'ok'
            }
          >
            {r.chosenKind === 'builtin' ? 'universal' : r.chosenKind}
          </StatusBadge>
        </div>
      ),
    },
    {
      key: 'roll',
      header: 'Roll',
      width: '190px',
      sortValue: (r) => r.roll?.total ?? 0,
      cell: (r) => (
        <span className="dnd-mono" style={{ fontSize: 12 }}>
          {r.roll ? r.roll.summary : '—'}
        </span>
      ),
    },
    {
      key: 'confidence',
      header: 'Conf',
      width: '80px',
      align: 'right',
      sortValue: (r) => r.confidenceBp,
      cell: (r) => <span className="dnd-mono">{(r.confidenceBp / 100).toFixed(0)}%</span>,
    },
    {
      key: 'latency',
      header: 'D3 Time',
      width: '96px',
      align: 'right',
      sortValue: (r) => r.d3LatencyMs,
      cell: (r) => <span className="dnd-mono">{r.d3LatencyMs}ms</span>,
    },
  ]

  return (
    <div className="dnd-page">
      <div className="dnd-two-col">
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="zap" size={16} />
              D3 Action Engine (vllm-sr/d3-dnd)
            </h3>
            <StatusBadge tone={status?.d3.ok ? 'ok' : 'danger'}>
              {status?.d3.ok ? 'Ready' : 'Offline'}
            </StatusBadge>
          </div>
          <div className="dnd-form-grid">
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Model</span>
              <span className="dnd-mono">{status?.d3.model ?? 'vllm-sr/d3-dnd'}</span>
            </div>
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Engine Mode</span>
              <span className="dnd-mono">{status?.d3.mode || 'local'}</span>
            </div>
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Device</span>
              <span className="dnd-mono">{status?.d3.device || 'unknown'}</span>
            </div>
            {status?.lorePath && (
              <div className="dnd-row dnd-row--between">
                <span className="dnd-muted">Lore JSON File</span>
                <span className="dnd-mono" style={{ fontSize: 12 }}>{status.lorePath}</span>
              </div>
            )}
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Pipeline</span>
              <span className="dnd-mono">Hidden state pre-pass -&gt; D3 action -&gt; Python dice</span>
            </div>
            {status?.d3.error && (
              <div className="dnd-lore-box" style={{ borderLeftColor: 'var(--lib-danger)' }}>
                {status.d3.error}
              </div>
            )}
            <div>
              <button type="button" className="lib-btn dnd-btn" onClick={() => void onRefreshStatus()}>
                <Icon name="refresh" size={14} />
                Re-probe Servers
              </button>
            </div>
          </div>
        </div>

        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="database" size={16} />
              Local JSON Lore Store
            </h3>
            <StatusBadge tone="ok">Atomic JSON</StatusBadge>
          </div>
          <div className="dnd-form-grid">
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Storage Mode</span>
              <span className="dnd-mono">{status?.storageMode ?? 'json'}</span>
            </div>
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Active File</span>
              <span className="dnd-mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
                {status?.lorePath ?? './campaign-lore.json'}
              </span>
            </div>
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">NPCs Loaded</span>
              <span className="dnd-mono">{characters.length}</span>
            </div>
            <div className="dnd-row dnd-row--between">
              <span className="dnd-muted">Backup / Share</span>
              <button
                type="button"
                className="lib-btn dnd-btn"
                disabled={exporting}
                onClick={() => void handleExport()}
              >
                <Icon name="download" size={14} />
                {exporting ? 'Exporting...' : 'Export Lore JSON'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="dnd-card">
        <div className="dnd-card__head">
          <h3 className="dnd-card__title">
            <Icon name="activity" size={16} />
            Recent Decisions Across All NPCs
          </h3>
        </div>
        <SortableTable
          rows={allHistory}
          columns={columns}
          rowKey={(r) => r.id}
          defaultSort={{ key: 'id', direction: 'desc' }}
          empty="No NPC decisions recorded yet."
        />
      </div>
    </div>
  )
}
