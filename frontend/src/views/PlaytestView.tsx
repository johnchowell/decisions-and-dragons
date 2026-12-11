import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Icon,
  Modal,
  SegmentedControl,
  Select,
  StatCard,
  StatCardGrid,
  StatusBadge,
  TextField,
  useConfirm,
  useToast,
} from '@web/library'
import {
  api,
  type Character,
  type PlaytestBeat,
  type PlaytestBeatResult,
  type PlaytestRunResponse,
  type PlaytestScenario,
} from '../api'

export interface PlaytestViewProps {
  characters: Character[]
  onSelectCharacterInDirector: (characterId: number) => void
}

export function PlaytestView({ characters, onSelectCharacterInDirector }: PlaytestViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [scenarios, setScenarios] = useState<PlaytestScenario[]>([])
  const [selectedId, setSelectedId] = useState<number>(0)
  const [loading, setLoading] = useState(true)
  const [seeding, setSeeding] = useState(false)
  const [running, setRunning] = useState(false)
  const [runningBeatIdx, setRunningBeatIdx] = useState<number | null>(null)
  const [modeFilter, setModeFilter] = useState<'all' | 'passive' | 'combat'>('all')
  const [npcFilter, setNpcFilter] = useState<string>('all')

  const [lastRun, setLastRun] = useState<PlaytestRunResponse | null>(null)
  const [resultsByIndex, setResultsByIndex] = useState<Record<number, PlaytestBeatResult>>({})

  // Beat modal editor
  const [beatModalOpen, setBeatModalOpen] = useState(false)
  const [editingBeatIdx, setEditingBeatIdx] = useState<number | null>(null)
  const [bAct, setBAct] = useState('Act I: Passive')
  const [bTitle, setBTitle] = useState('')
  const [bMode, setBMode] = useState<'passive' | 'combat'>('passive')
  const [bCharId, setBCharId] = useState<string>('')
  const [bSituation, setBSituation] = useState('')
  const [bCombatMode, setBCombatMode] = useState(false)
  const [bStartNode, setBStartNode] = useState('')
  const [bHpPct, setBHpPct] = useState('')
  const [bOneTimeLabel, setBOneTimeLabel] = useState('')
  const [bOneTimeDesc, setBOneTimeDesc] = useState('')
  const [bExpChoice, setBExpChoice] = useState('')
  const [bExpNode, setBExpNode] = useState('')
  const [bForbiddenCond, setBForbiddenCond] = useState('')
  const [bExpectRoll, setBExpectRoll] = useState(false)
  const [bExpectHeal, setBExpectHeal] = useState(false)

  const refresh = useCallback(async (preferId?: number) => {
    try {
      const list = await api.listPlaytestScenarios()
      setScenarios(list)
      const nextId = preferId && list.some((s) => s.id === preferId)
        ? preferId
        : (selectedId && list.some((s) => s.id === selectedId) ? selectedId : (list[0]?.id ?? 0))
      setSelectedId(nextId)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load playtest scenarios', 'err')
    } finally {
      setLoading(false)
    }
  }, [selectedId, toast])

  useEffect(() => {
    void refresh()
  }, [])

  const currentScenario = useMemo(
    () => scenarios.find((s) => s.id === selectedId) ?? scenarios[0] ?? null,
    [scenarios, selectedId],
  )

  const visibleBeats = useMemo(() => {
    if (!currentScenario) return []
    return currentScenario.beats
      .map((beat, index) => ({ beat, index }))
      .filter(({ beat }) => {
        if (modeFilter !== 'all' && beat.mode !== modeFilter) return false
        if (npcFilter !== 'all' && String(beat.characterId) !== npcFilter) return false
        return true
      })
  }, [currentScenario, modeFilter, npcFilter])

  const handleSeedCanonLore = async () => {
    setSeeding(true)
    try {
      const created = await api.seedLorePlaytest()
      await refresh(created.id)
      setResultsByIndex({})
      setLastRun(null)
      toast(`Generated canon lore suite with ${created.beats.length} passive and combat beats.`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not generate lore test suite', 'err')
    } finally {
      setSeeding(false)
    }
  }

  const handleRunFullSuite = async () => {
    if (!currentScenario) return
    setRunning(true)
    try {
      const res = await api.runPlaytest({ scenarioId: currentScenario.id, sandbox: true })
      setLastRun(res)
      const mapped: Record<number, PlaytestBeatResult> = {}
      for (const r of res.results) mapped[r.index] = r
      setResultsByIndex(mapped)
      toast(
        `Sandbox run finished: ${res.passedCount}/${res.totalCount} beats passed (${(res.totalLatencyMs / 1000).toFixed(1)}s). Live state restored.`,
        res.passedCount === res.totalCount ? 'ok' : 'err',
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Playtest run failed', 'err')
    } finally {
      setRunning(false)
    }
  }

  const handleRunSingleBeat = async (index: number) => {
    if (!currentScenario) return
    setRunningBeatIdx(index)
    try {
      const res = await api.runPlaytest({ scenarioId: currentScenario.id, beatIndex: index, sandbox: true })
      const hit = res.results[0]
      if (hit) {
        setResultsByIndex((prev) => ({ ...prev, [index]: hit }))
        toast(
          hit.passed
            ? `Beat #${index + 1} passed: ${hit.chosenLabel}`
            : `Beat #${index + 1} failed: ${hit.reason}`,
          hit.passed ? 'ok' : 'err',
        )
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Beat test failed', 'err')
    } finally {
      setRunningBeatIdx(null)
    }
  }

  const openBeatModal = (idx: number | null) => {
    if (!currentScenario) return
    setEditingBeatIdx(idx)
    const existing = idx !== null ? currentScenario.beats[idx] : null
    setBAct(existing?.act ?? 'Act I: Passive')
    setBTitle(existing?.title ?? '')
    setBMode(existing?.mode === 'combat' ? 'combat' : 'passive')
    setBCharId(String(existing?.characterId ?? characters[0]?.id ?? ''))
    setBSituation(existing?.situation ?? '')
    setBCombatMode(Boolean(existing?.combatMode))
    setBStartNode(existing?.startNodeName ?? '')
    setBHpPct(existing?.setupHpPercent ? String(existing.setupHpPercent) : '')
    setBOneTimeLabel(existing?.inlineOneTimeLabel ?? '')
    setBOneTimeDesc(existing?.inlineOneTimeDescription ?? '')
    setBExpChoice(existing?.expectedChoice ?? '')
    setBExpNode(existing?.expectedNodeName ?? '')
    setBForbiddenCond(existing?.forbiddenCondition ?? '')
    setBExpectRoll(Boolean(existing?.expectRoll))
    setBExpectHeal(Boolean(existing?.expectHeal))
    setBeatModalOpen(true)
  }

  const saveBeat = async () => {
    if (!currentScenario) return
    const cid = Number(bCharId)
    const ch = characters.find((c) => c.id === cid)
    if (!bTitle.trim() || !bSituation.trim() || !ch) {
      toast('Title, character, and situation are required.', 'err')
      return
    }
    const nextBeat: PlaytestBeat = {
      id: editingBeatIdx !== null ? currentScenario.beats[editingBeatIdx].id : `beat-${Date.now()}`,
      act: bAct.trim() || 'Custom Act',
      title: bTitle.trim(),
      mode: bMode,
      characterId: ch.id,
      characterName: ch.name,
      situation: bSituation.trim(),
      combatMode: bCombatMode,
      startNodeName: bStartNode.trim() || null,
      setupHpPercent: bHpPct.trim() ? Number(bHpPct) : null,
      inlineOneTimeLabel: bOneTimeLabel.trim() || null,
      inlineOneTimeDescription: bOneTimeDesc.trim() || null,
      expectedChoice: bExpChoice.trim() || null,
      expectedNodeName: bExpNode.trim() || null,
      forbiddenCondition: bForbiddenCond.trim() || null,
      expectRoll: bExpectRoll,
      expectHeal: bExpectHeal,
    }
    const nextBeats = [...currentScenario.beats]
    if (editingBeatIdx !== null) nextBeats[editingBeatIdx] = nextBeat
    else nextBeats.push(nextBeat)

    try {
      await api.updatePlaytestScenario(currentScenario.id, {
        title: currentScenario.title,
        description: currentScenario.description,
        partySummary: currentScenario.partySummary,
        beats: nextBeats,
      })
      setBeatModalOpen(false)
      await refresh(currentScenario.id)
      toast(editingBeatIdx !== null ? 'Test beat updated.' : 'Test beat added.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save beat', 'err')
    }
  }

  const deleteBeat = async (index: number) => {
    if (!currentScenario) return
    const ok = await confirm({
      title: 'Delete playtest beat',
      message: `Remove "${currentScenario.beats[index].title}" from this suite?`,
      danger: true,
    })
    if (!ok) return
    const nextBeats = currentScenario.beats.filter((_, i) => i !== index)
    try {
      await api.updatePlaytestScenario(currentScenario.id, {
        title: currentScenario.title,
        description: currentScenario.description,
        partySummary: currentScenario.partySummary,
        beats: nextBeats,
      })
      await refresh(currentScenario.id)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete beat', 'err')
    }
  }

  const allResults = Object.values(resultsByIndex)
  const passedCount = allResults.filter((r) => r.passed).length
  const rollsCount = allResults.filter((r) => r.roll !== null).length
  const totalSec = lastRun
    ? `${(lastRun.totalLatencyMs / 1000).toFixed(1)}s`
    : (allResults.length > 0 ? `${(allResults.reduce((s, r) => s + r.latencyMs, 0) / 1000).toFixed(1)}s` : '—')

  if (loading) {
    return (
      <div className="dnd-page">
        <div className="dnd-card">
          <p className="dnd-muted">Loading playtest lab...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="dnd-page">
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h2 className="dnd-card__title" style={{ fontSize: 16 }}>
            <Icon name="terminal" size={17} />
            Lore Playtest Lab (Safe Sandbox)
          </h2>
          <div className="dnd-row" style={{ flexWrap: 'wrap' }}>
            {scenarios.length > 0 && (
              <Select
                ariaLabel="Select playtest scenario"
                width={260}
                value={String(currentScenario?.id ?? '')}
                onChange={(v) => {
                  setSelectedId(Number(v))
                  setResultsByIndex({})
                  setLastRun(null)
                }}
                options={scenarios.map((s) => ({
                  value: String(s.id),
                  label: `${s.title} (${s.beats.length})`,
                }))}
              />
            )}
            <button
              type="button"
              className="lib-btn dnd-btn"
              disabled={seeding || running}
              onClick={() => void handleSeedCanonLore()}
            >
              <Icon name="sparkle" size={14} />
              {seeding ? 'Generating...' : 'Generate Canon Lore Suite'}
            </button>
            {currentScenario && (
              <>
                <button
                  type="button"
                  className="lib-btn dnd-btn"
                  disabled={running}
                  onClick={() => openBeatModal(null)}
                >
                  <Icon name="plus" size={14} />
                  Add Beat
                </button>
                <button
                  type="button"
                  className="lib-btn lib-btn--primary"
                  disabled={running || currentScenario.beats.length === 0}
                  onClick={() => void handleRunFullSuite()}
                >
                  <Icon name="play" size={14} />
                  {running ? 'Running sandbox suite...' : `Run Full Suite (${currentScenario.beats.length})`}
                </button>
              </>
            )}
          </div>
        </div>

        <p className="dnd-muted" style={{ marginTop: 0, fontSize: 13 }}>
          Runs elaborate passive and combat scenes through live d3-dnd and Python 5e dice in safe sandbox mode.
          Live HP, conditions, inventory, tree states, and decision logs are restored after every run.
        </p>

        {currentScenario && (
          <div style={{ marginBottom: 14 }}>
            <div className="dnd-row" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 15 }}>{currentScenario.title}</strong>
              <StatusBadge tone="info">{currentScenario.beats.length} beats</StatusBadge>
              <StatusBadge tone="ok">
                {currentScenario.beats.filter((b) => b.mode === 'passive').length} passive
              </StatusBadge>
              <StatusBadge tone="danger">
                {currentScenario.beats.filter((b) => b.mode === 'combat').length} combat
              </StatusBadge>
            </div>
            {currentScenario.partySummary && (
              <div className="dnd-muted" style={{ fontSize: 12.5 }}>{currentScenario.partySummary}</div>
            )}
          </div>
        )}

        {allResults.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            <StatCardGrid>
              <StatCard label="Pass Rate" value={`${Math.round((passedCount / allResults.length) * 100)}%`} />
              <StatCard label="Passed / Run" value={`${passedCount} / ${allResults.length}`} />
              <StatCard label="5e Dice Rolls" value={String(rollsCount)} />
              <StatCard label="Sandbox Duration" value={totalSec} />
            </StatCardGrid>
          </div>
        )}

        {!currentScenario ? (
          <div className="dnd-item">
            <div className="dnd-item__body">
              <div className="dnd-item__title">No playtest suites saved yet</div>
              <div className="dnd-item__desc">
                Click Generate Canon Lore Suite above to build a 3-act passive and combat test suite for Toadly, Bart, Boo, and Bruce with the Starlight Irregulars party.
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="dnd-row dnd-row--between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <SegmentedControl<'all' | 'passive' | 'combat'>
                ariaLabel="Filter beats by mode"
                label="Mode:"
                value={modeFilter}
                onChange={setModeFilter}
                options={[
                  { value: 'all', label: `All (${currentScenario.beats.length})` },
                  { value: 'passive', label: 'Passive' },
                  { value: 'combat', label: 'Combat' },
                ]}
              />
              <Select
                ariaLabel="Filter beats by character"
                width={200}
                value={npcFilter}
                onChange={setNpcFilter}
                options={[
                  { value: 'all', label: 'All NPCs' },
                  ...characters.map((c) => ({ value: String(c.id), label: c.name })),
                ]}
              />
            </div>

            <div className="dnd-list">
              {visibleBeats.map(({ beat, index }) => {
                const res = resultsByIndex[index]
                const isRunningThis = runningBeatIdx === index
                return (
                  <div
                    key={beat.id}
                    className="dnd-item"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 6,
                      borderLeft: res
                        ? `3px solid ${res.passed ? '#2ea043' : '#e05a5a'}`
                        : undefined,
                    }}
                  >
                    <div className="dnd-row dnd-row--between" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                        <span className="dnd-mono dnd-muted" style={{ fontSize: 12 }}>#{index + 1}</span>
                        <strong>{beat.title}</strong>
                        <StatusBadge tone="neutral">{beat.act}</StatusBadge>
                        <StatusBadge tone={beat.mode === 'combat' ? 'danger' : 'ok'}>{beat.mode}</StatusBadge>
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          style={{ padding: '1px 7px', fontSize: 12 }}
                          onClick={() => onSelectCharacterInDirector(beat.characterId)}
                        >
                          {beat.characterName}
                        </button>
                        {beat.startNodeName && <StatusBadge tone="info">Start: {beat.startNodeName}</StatusBadge>}
                        {beat.setupHpPercent && <StatusBadge tone="warn">HP {beat.setupHpPercent}%</StatusBadge>}
                        {beat.inlineOneTimeLabel && <StatusBadge tone="warn">1-Time: {beat.inlineOneTimeLabel}</StatusBadge>}
                        {res && (
                          <StatusBadge tone={res.passed ? 'ok' : 'danger'}>
                            {res.passed ? 'PASS' : 'FAIL'} · {res.latencyMs} ms
                          </StatusBadge>
                        )}
                      </div>
                      <div className="dnd-row">
                        <button
                          type="button"
                          className="lib-btn dnd-btn"
                          disabled={running || isRunningThis}
                          onClick={() => void handleRunSingleBeat(index)}
                        >
                          <Icon name="play" size={12} />
                          {isRunningThis ? 'Running...' : 'Run'}
                        </button>
                        <button type="button" className="dnd-icon-btn" onClick={() => openBeatModal(index)}>
                          <Icon name="edit" size={13} />
                        </button>
                        <button
                          type="button"
                          className="dnd-icon-btn dnd-icon-btn--danger"
                          onClick={() => void deleteBeat(index)}
                        >
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="dnd-item__desc" style={{ fontSize: 13 }}>{beat.situation}</div>

                    <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 6, fontSize: 11.5 }}>
                      {beat.expectedChoice && <span className="dnd-muted">Expect choice: <strong>{beat.expectedChoice}</strong></span>}
                      {beat.expectedNodeName && <span className="dnd-muted">Expect node: <strong>{beat.expectedNodeName}</strong></span>}
                      {beat.expectRoll && <span className="dnd-muted">Expect 5e roll</span>}
                      {beat.expectHeal && <span className="dnd-muted">Expect HP heal</span>}
                      {beat.forbiddenCondition && <span className="dnd-muted">Forbid cond: <strong>{beat.forbiddenCondition}</strong></span>}
                    </div>

                    {res && (
                      <div
                        style={{
                          marginTop: 4,
                          padding: '8px 10px',
                          borderRadius: 6,
                          background: 'var(--lib-surface-2, rgba(255,255,255,0.03))',
                          fontSize: 12,
                        }}
                      >
                        <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                          <span>
                            Node: <strong>{res.fromNodeName}</strong> → <strong>{res.toNodeName}</strong>
                          </span>
                          <span>
                            Chose: <strong>{res.chosenLabel}</strong> ({res.chosenKind})
                          </span>
                          {res.hpAfter !== res.hpBefore && (
                            <StatusBadge tone="ok">HP {res.hpBefore} → {res.hpAfter}</StatusBadge>
                          )}
                          {res.activeConditions.map((c) => (
                            <StatusBadge key={c} tone="danger">{c}</StatusBadge>
                          ))}
                          {res.roll && (
                            <StatusBadge tone="info">
                              {res.roll.kind} {res.roll.stat}: d20={JSON.stringify(res.roll.d20Rolls)} total={res.roll.total}
                              {res.roll.damageTotal ? ` (dmg ${res.roll.damageTotal})` : ''}
                            </StatusBadge>
                          )}
                        </div>
                        {!res.passed && (
                          <div style={{ color: '#ff9090', marginBottom: 4 }}>{res.reason}</div>
                        )}
                        <div className="dnd-muted dnd-mono" style={{ fontSize: 11 }}>
                          Top 3: {res.topProbabilities.map((p) => `${p.label} ${Math.round(p.probability * 100)}%`).join(' · ')}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>

      {/* Add / Edit Beat Modal */}
      <Modal
        open={beatModalOpen}
        onClose={() => setBeatModalOpen(false)}
        title={editingBeatIdx !== null ? `Edit Beat #${editingBeatIdx + 1}` : 'Add Playtest Beat'}
      >
        <div className="dnd-form-grid">
          <div className="dnd-two-col">
            <TextField label="Act / Group" value={bAct} onChange={(e) => setBAct(e.target.value)} />
            <TextField label="Beat Title" value={bTitle} onChange={(e) => setBTitle(e.target.value)} />
          </div>
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Character</label>
              <Select
                ariaLabel="Beat character"
                width="100%"
                value={bCharId}
                onChange={setBCharId}
                options={characters.map((c) => ({ value: String(c.id), label: c.name }))}
              />
            </div>
            <div>
              <label className="dnd-field-label">Scene Mode</label>
              <SegmentedControl<'passive' | 'combat'>
                ariaLabel="Beat mode"
                value={bMode}
                onChange={(v) => {
                  setBMode(v)
                  setBCombatMode(v === 'combat')
                }}
                options={[
                  { value: 'passive', label: 'Passive' },
                  { value: 'combat', label: 'Combat' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="dnd-field-label">Situation Prompt</label>
            <textarea
              className="dnd-textarea"
              value={bSituation}
              onChange={(e) => setBSituation(e.target.value)}
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Start Node Override (optional)"
              value={bStartNode}
              onChange={(e) => setBStartNode(e.target.value)}
              placeholder="Selling, Combat, Restrained..."
            />
            <TextField
              label="Setup HP % (optional)"
              value={bHpPct}
              onChange={(e) => setBHpPct(e.target.value)}
              placeholder="e.g. 40"
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Inline One-Time Option Label (optional)"
              value={bOneTimeLabel}
              onChange={(e) => setBOneTimeLabel(e.target.value)}
            />
            <TextField
              label="Inline One-Time Description (optional)"
              value={bOneTimeDesc}
              onChange={(e) => setBOneTimeDesc(e.target.value)}
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Expected Choice Contains (optional)"
              value={bExpChoice}
              onChange={(e) => setBExpChoice(e.target.value)}
              placeholder="Haggle, Shield Dive..."
            />
            <TextField
              label="Expected End Node (optional)"
              value={bExpNode}
              onChange={(e) => setBExpNode(e.target.value)}
              placeholder="Combat, Companion..."
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Forbidden Condition (optional)"
              value={bForbiddenCond}
              onChange={(e) => setBForbiddenCond(e.target.value)}
              placeholder="silenced, prone..."
            />
            <div className="dnd-row" style={{ alignItems: 'flex-end', paddingBottom: 6 }}>
              <label className="dnd-checkbox-row">
                <input type="checkbox" checked={bCombatMode} onChange={(e) => setBCombatMode(e.target.checked)} />
                <span>Combat roll mode</span>
              </label>
              <label className="dnd-checkbox-row">
                <input type="checkbox" checked={bExpectRoll} onChange={(e) => setBExpectRoll(e.target.checked)} />
                <span>Expect roll</span>
              </label>
              <label className="dnd-checkbox-row">
                <input type="checkbox" checked={bExpectHeal} onChange={(e) => setBExpectHeal(e.target.checked)} />
                <span>Expect heal</span>
              </label>
            </div>
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setBeatModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void saveBeat()}>
              Save Beat
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
