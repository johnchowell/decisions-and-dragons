import { useEffect, useState } from 'react'
import {
  BarList,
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
  type CharacterTreeState,
  type DecideResponse,
  type DecisionLogEntry,
  type DecisionNode,
  type DiceRollResult,
  type InventoryItem,
  type LoreEntry,
  type NpcStatBlock,
  type NpcTool,
  type OneTimeOption,
  type StandingDecision,
} from '../api'
import { DecisionTreePanel } from '../components/DecisionTreePanel'

type TurnMode = 'roleplay' | 'combat'
type AdvantageMode = 'normal' | 'advantage' | 'disadvantage'

const CONDITION_OPTIONS: { key: string; label: string; hint: string }[] = [
  { key: 'restrained', label: 'Restrained / Tied Down', hint: 'Speed is 0 ft. Locks movement and weapon attacks.' },
  { key: 'disarmed', label: 'Disarmed', hint: 'No weapon in hand. Locks weapon attacks.' },
  { key: 'incapacitated', label: 'Incapacitated', hint: 'Stunned or unconscious. Allows only No Action / Wait.' },
  { key: 'silenced', label: 'Silenced / Gagged', hint: 'Cannot speak aloud. Locks Speak / React.' },
  { key: 'prone', label: 'Prone', hint: 'On the ground. Disadvantage on attacks.' },
]

const WEAPON_ACTION_RE = /\b(fire|shoot|swing|draw|pull out|aim|slash|stab|blast|holster|unholster|reload).{0,30}\b(gun|ray ?gun|sword|blade|weapon|bow|coil|zapper|flask)\b/i
const MOVEMENT_ACTION_RE = /\b(dive|lunge|advance|flee|scurry|leap|jump|run|charge|stride|dart|bolt|escape|enter combat|sneak|climb|pickpocket|sleight of hand|acrobatics|athletics)\b/i
const HANDS_REQUIRED_RE = /\b(backpack|bag|pack|rummage|reach into|grab|hand over|patch|repair|fix|lend a helping hand|carry|lift|open|unlock|pickpocket|search|throw|toss|drink|sip|holster|check allies)\b/i

function formatConditionLabel(key: string): string {
  return CONDITION_OPTIONS.find((c) => c.key === key)?.label ?? key
}

function formatMod(score: number): string {
  const m = Math.floor((score - 10) / 2)
  return m >= 0 ? `+${m}` : String(m)
}

export interface DirectorViewProps {
  character: Character | null
  decisions: StandingDecision[]
  nodes: DecisionNode[]
  treeState: CharacterTreeState | null
  oneTime: OneTimeOption[]
  lore: LoreEntry[]
  history: DecisionLogEntry[]
  statBlock: NpcStatBlock | null
  tools: NpcTool[]
  inventory: InventoryItem[]
  onRefreshCharacterData: () => Promise<void>
  onOpenLoreEntry: (entryId: number) => void
}

export function DirectorView({
  character,
  decisions,
  nodes,
  treeState,
  oneTime,
  lore,
  history,
  statBlock,
  tools,
  inventory,
  onRefreshCharacterData,
  onOpenLoreEntry,
}: DirectorViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [situation, setSituation] = useState('')
  const [turnMode, setTurnMode] = useState<TurnMode>('roleplay')
  const [advantage, setAdvantage] = useState<AdvantageMode>('normal')
  const [forcedToolId, setForcedToolId] = useState<string>('')
  const [preserveOneTime, setPreserveOneTime] = useState(false)

  const [quickRoll, setQuickRoll] = useState<DiceRollResult | null>(null)
  const [rollingQuick, setRollingQuick] = useState(false)

  const [inlineLabel, setInlineLabel] = useState('')
  const [inlineOptions, setInlineOptions] = useState<{ label: string; description?: string }[]>([])

  const [otLabel, setOtLabel] = useState('')
  const [otDesc, setOtDesc] = useState('')
  const [showConsumed, setShowConsumed] = useState(false)

  const [deciding, setDeciding] = useState(false)
  const [latest, setLatest] = useState<DecideResponse | null>(null)

  const [decisionModalOpen, setDecisionModalOpen] = useState(false)
  const [editingDecision, setEditingDecision] = useState<StandingDecision | null>(null)
  const [decLabel, setDecLabel] = useState('')
  const [decTriggerWhen, setDecTriggerWhen] = useState('')
  const [decDesc, setDecDesc] = useState('')
  const [decCategory, setDecCategory] = useState('Action')
  const [decNodeId, setDecNodeId] = useState<string>('0')
  const [decTargetNodeId, setDecTargetNodeId] = useState<string>('0')
  const [decStateNote, setDecStateNote] = useState('')
  const [decMechanic, setDecMechanic] = useState('')
  const [decToolId, setDecToolId] = useState<string>('0')
  const [decReqItemId, setDecReqItemId] = useState<string>('0')
  const [decMinQty, setDecMinQty] = useState<number>(1)
  const [decConsumeQty, setDecConsumeQty] = useState<number>(0)
  const [decMaxHpPct, setDecMaxHpPct] = useState<number>(100)
  const [decWeight, setDecWeight] = useState<number>(1)
  const [decisionScopeFilter, setDecisionScopeFilter] = useState<'active' | 'all'>('active')

  const [historyModalOpen, setHistoryModalOpen] = useState(false)
  const [editingHistory, setEditingHistory] = useState<DecisionLogEntry | null>(null)
  const [histSituation, setHistSituation] = useState('')
  const [histChosenDecisionId, setHistChosenDecisionId] = useState<string>('custom')
  const [histChosenLabel, setHistChosenLabel] = useState('')
  const [histDialogue, setHistDialogue] = useState('')
  const [histDmNote, setHistDmNote] = useState('')
  const [savingHistory, setSavingHistory] = useState(false)

  if (!character) {
    return (
      <div className="dnd-card">
        <p className="dnd-muted">Create or select an NPC to begin directing decisions.</p>
      </div>
    )
  }

  const activeOneTime = oneTime.filter((o) => !o.consumed)
  const consumedOneTime = oneTime.filter((o) => o.consumed)
  const enabledTools = tools.filter((t) => t.enabled)
  const currentNode = nodes.find((n) => n.id === treeState?.currentNodeId) ?? nodes.find((n) => n.isRoot) ?? nodes[0] ?? null
  const rootNode = nodes.find((n) => n.isRoot) ?? nodes[0] ?? null
  const effectiveMood = currentNode?.moodOverride || character.mood || 'Neutral'
  const nodeNameById = (id: number) => nodes.find((n) => n.id === id)?.name ?? `#${id}`
  const toolNameById = (id: number) => tools.find((t) => t.id === id)?.name ?? `Tool #${id}`
  const itemById = (id: number) => inventory.find((i) => i.id === id) ?? null
  const hpPct = statBlock && statBlock.maxHp > 0 ? Math.round((statBlock.currentHp * 100) / statBlock.maxHp) : 100
  const activeConditions = statBlock?.conditions ?? []
  const decisionLockReason = (d: StandingDecision): string | null => {
    if (d.requiredItemId > 0) {
      const item = itemById(d.requiredItemId)
      const need = Math.max(1, d.requiredItemMinQty || 1)
      if (!item || item.quantity < need) {
        return item ? `Locked: ${item.quantity} ${item.name} left` : 'Locked: item missing'
      }
    }
    if (d.maxHpPercent > 0 && d.maxHpPercent < 100 && hpPct > d.maxHpPercent) {
      return `Locked: HP ${hpPct}% > ${d.maxHpPercent}%`
    }
    if (activeConditions.includes('incapacitated')) {
      return 'Locked: Incapacitated'
    }
    if (activeConditions.includes('silenced') && d.category.toLowerCase() === 'verbal') {
      return 'Locked: Silenced'
    }
    const isEscape = d.category.toLowerCase() === 'escape'
    const linkedTool = d.toolId > 0 ? tools.find((t) => t.id === d.toolId) : undefined
    const isWeaponTool = linkedTool != null && ['melee_attack', 'ranged_attack', 'spell_attack'].includes(linkedTool.kind)
    const combinedText = `${d.label} ${d.description}`
    if (activeConditions.includes('disarmed') && (d.mechanicKind === 'attack' || isWeaponTool || WEAPON_ACTION_RE.test(combinedText))) {
      return 'Locked: Disarmed'
    }
    if (
      activeConditions.includes('restrained')
      && !isEscape
      && (['flee', 'defend', 'attack', 'heal'].includes(d.mechanicKind)
        || d.requiredItemId > 0
        || (linkedTool != null && ['melee_attack', 'ranged_attack'].includes(linkedTool.kind))
        || MOVEMENT_ACTION_RE.test(combinedText)
        || WEAPON_ACTION_RE.test(combinedText)
        || HANDS_REQUIRED_RE.test(combinedText))
    ) {
      return 'Locked: Restrained'
    }
    return null
  }
  const visibleDecisions = decisionScopeFilter === 'all' || !currentNode
    ? decisions
    : decisions.filter((d) => d.nodeId === 0 || d.nodeId === currentNode.id)

  const toggleCondition = async (condKey: string) => {
    const next = activeConditions.includes(condKey)
      ? activeConditions.filter((c) => c !== condKey)
      : [...activeConditions, condKey]
    try {
      await api.updateConditions(character.id, next)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Condition update failed', 'err')
    }
  }

  const adjustNpcHp = async (delta: number) => {
    try {
      await api.adjustHp(character.id, { delta })
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'HP update failed', 'err')
    }
  }

  const adjustInvItem = async (id: number, delta: number) => {
    try {
      await api.adjustInventory(id, delta)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Inventory update failed', 'err')
    }
  }

  const restockAll = async () => {
    try {
      await api.restockInventory(character.id)
      await onRefreshCharacterData()
      toast('Inventory restocked', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restock failed', 'err')
    }
  }

  const jumpToNode = async (nodeId: number, resetPath = false) => {
    try {
      await api.setTreeState(character.id, { nodeId, resetPath })
      await onRefreshCharacterData()
      toast(resetPath ? `Reset to ${nodeNameById(nodeId)}` : `Moved to ${nodeNameById(nodeId)}`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'State change failed', 'err')
    }
  }

  const restoreCombatTree = async () => {
    try {
      await api.ensureDefaultCombatTree(character.id)
      await onRefreshCharacterData()
      toast('Default skill and combat tree ensured', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update default tree', 'err')
    }
  }

  const runQuickRoll = async (body: { toolId?: number; stat?: string; kind?: string; label?: string }) => {
    setRollingQuick(true)
    try {
      const res = await api.roll(character.id, { ...body, advantage })
      setQuickRoll(res)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Roll failed', 'err')
    } finally {
      setRollingQuick(false)
    }
  }

  const addInlineOption = () => {
    const trimmed = inlineLabel.trim()
    if (!trimmed) return
    setInlineOptions((prev) => [...prev, { label: trimmed }])
    setInlineLabel('')
  }

  const runDecision = async () => {
    if (!situation.trim()) {
      toast('Enter a scene situation first.', 'err')
      return
    }
    setDeciding(true)
    try {
      const res = await api.decide(character.id, {
        situation: situation.trim(),
        inlineOneTimeOptions: inlineOptions.length > 0 ? inlineOptions : undefined,
        preserveOneTimeOptions: preserveOneTime,
        combatMode: turnMode === 'combat',
        advantage,
        forcedToolId: turnMode === 'combat' && forcedToolId ? Number(forcedToolId) : null,
      })
      setLatest(res)
      setInlineOptions([])
      toast(`Selected: ${res.log.chosenLabel}`, 'ok')
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Decision failed', 'err')
    } finally {
      setDeciding(false)
    }
  }

  const addOneTimeOption = async () => {
    if (!otLabel.trim()) return
    try {
      await api.createOneTime(character.id, { label: otLabel.trim(), description: otDesc.trim() })
      setOtLabel('')
      setOtDesc('')
      await onRefreshCharacterData()
      toast('One-time option queued', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add option', 'err')
    }
  }

  const toggleRearmOneTime = async (opt: OneTimeOption) => {
    try {
      await api.updateOneTime(opt.id, {
        label: opt.label,
        description: opt.description,
        consumed: !opt.consumed,
      })
      await onRefreshCharacterData()
      toast(opt.consumed ? 'One-time option re-armed' : 'Marked used', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'err')
    }
  }

  const removeOneTime = async (opt: OneTimeOption) => {
    try {
      await api.deleteOneTime(opt.id)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const toggleStanding = async (d: StandingDecision) => {
    try {
      await api.updateDecision(d.id, {
        label: d.label,
        description: d.description,
        triggerWhen: d.triggerWhen,
        category: d.category,
        needsLm: d.needsLm,
        enabled: !d.enabled,
        sortOrder: d.sortOrder,
        nodeId: d.nodeId,
        targetNodeId: d.targetNodeId,
        setStateNote: d.setStateNote,
        mechanicKind: d.mechanicKind,
        toolId: d.toolId,
        requiredItemId: d.requiredItemId,
        requiredItemMinQty: d.requiredItemMinQty,
        consumeItemQty: d.consumeItemQty,
        maxHpPercent: d.maxHpPercent,
        weight: d.weight ?? 1,
      })
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update decision', 'err')
    }
  }

  const openNewDecisionModal = () => {
    setEditingDecision(null)
    setDecLabel('')
    setDecTriggerWhen('')
    setDecDesc('')
    setDecCategory('Action')
    setDecNodeId(currentNode ? String(currentNode.id) : '0')
    setDecTargetNodeId('0')
    setDecStateNote('')
    setDecMechanic('')
    setDecToolId('0')
    setDecReqItemId('0')
    setDecMinQty(1)
    setDecConsumeQty(0)
    setDecMaxHpPct(100)
    setDecWeight(1)
    setDecisionModalOpen(true)
  }

  const openEditDecisionModal = (d: StandingDecision) => {
    setEditingDecision(d)
    setDecLabel(d.label)
    setDecTriggerWhen(d.triggerWhen)
    setDecDesc(d.description)
    setDecCategory(d.category)
    setDecNodeId(String(d.nodeId ?? 0))
    setDecTargetNodeId(String(d.targetNodeId ?? 0))
    setDecStateNote(d.setStateNote ?? '')
    setDecMechanic(d.mechanicKind ?? '')
    setDecToolId(String(d.toolId ?? 0))
    setDecReqItemId(String(d.requiredItemId ?? 0))
    setDecMinQty(d.requiredItemMinQty || 1)
    setDecConsumeQty(d.consumeItemQty || 0)
    setDecMaxHpPct(d.maxHpPercent || 100)
    setDecWeight(d.weight ?? 1)
    setDecisionModalOpen(true)
  }

  const openEditHistoryModal = (item: DecisionLogEntry) => {
    setEditingHistory(item)
    setHistSituation(item.situation)
    const matched = decisions.find(
      (d) => item.chosenOptionId === `standing:${d.id}` || d.label.toLowerCase() === item.chosenLabel.toLowerCase(),
    )
    setHistChosenDecisionId(matched ? String(matched.id) : 'custom')
    setHistChosenLabel(item.chosenLabel)
    setHistDialogue(item.dialogue ?? '')
    setHistDmNote(item.dmNote ?? '')
    setHistoryModalOpen(true)
  }

  const saveHistoryEdit = async () => {
    if (!editingHistory || !histChosenLabel.trim()) {
      toast('Chosen action label is required.', 'err')
      return
    }
    setSavingHistory(true)
    try {
      const matched = histChosenDecisionId !== 'custom'
        ? decisions.find((d) => String(d.id) === histChosenDecisionId)
        : undefined
      const updated = await api.updateHistory(editingHistory.id, {
        situation: histSituation.trim(),
        chosenOptionId: matched ? `standing:${matched.id}` : editingHistory.chosenOptionId,
        chosenLabel: histChosenLabel.trim(),
        chosenKind: matched ? 'standing' : editingHistory.chosenKind,
        dialogue: histDialogue.trim(),
        dmNote: histDmNote.trim(),
      })
      if (latest?.log.id === updated.id) {
        setLatest((prev) => (prev ? { ...prev, log: updated } : prev))
      }
      setHistoryModalOpen(false)
      await onRefreshCharacterData()
      toast('Turn history updated — D3 will use this precedent on future turns.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update history entry', 'err')
    } finally {
      setSavingHistory(false)
    }
  }

  const saveDecisionModal = async () => {
    if (!decLabel.trim()) {
      toast('Decision label is required.', 'err')
      return
    }
    try {
      const reqId = Number(decReqItemId) || 0
      if (editingDecision) {
        await api.updateDecision(editingDecision.id, {
          label: decLabel.trim(),
          triggerWhen: decTriggerWhen.trim(),
          description: decDesc.trim(),
          category: decCategory.trim() || 'Action',
          needsLm: false,
          enabled: editingDecision.enabled,
          sortOrder: editingDecision.sortOrder,
          nodeId: Number(decNodeId) || 0,
          targetNodeId: Number(decTargetNodeId) || 0,
          setStateNote: decStateNote.trim(),
          mechanicKind: decMechanic,
          toolId: Number(decToolId) || 0,
          requiredItemId: reqId,
          requiredItemMinQty: reqId > 0 ? Math.max(1, decMinQty) : 1,
          consumeItemQty: reqId > 0 ? Math.max(0, decConsumeQty) : 0,
          maxHpPercent: Math.min(100, Math.max(1, decMaxHpPct)),
          weight: Math.min(10, Math.max(0.1, Number(decWeight) || 1)),
        })
      } else {
        await api.createDecision(character.id, {
          label: decLabel.trim(),
          triggerWhen: decTriggerWhen.trim(),
          description: decDesc.trim(),
          category: decCategory.trim() || 'Action',
          needsLm: false,
          enabled: true,
          nodeId: Number(decNodeId) || 0,
          targetNodeId: Number(decTargetNodeId) || 0,
          setStateNote: decStateNote.trim(),
          mechanicKind: decMechanic,
          toolId: Number(decToolId) || 0,
          requiredItemId: reqId,
          requiredItemMinQty: reqId > 0 ? Math.max(1, decMinQty) : 1,
          consumeItemQty: reqId > 0 ? Math.max(0, decConsumeQty) : 0,
          maxHpPercent: Math.min(100, Math.max(1, decMaxHpPct)),
          weight: Math.min(10, Math.max(0.1, Number(decWeight) || 1)),
        })
      }
      setDecisionModalOpen(false)
      await onRefreshCharacterData()
      toast('Standing decision saved', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  }

  const deleteStanding = async (d: StandingDecision) => {
    const ok = await confirm({
      title: 'Delete standing decision',
      message: `Remove "${d.label}" from ${character.name}?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteDecision(d.id)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const deleteHistoryEntry = async (id: number) => {
    try {
      await api.deleteHistory(id)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const pinnedAndNpcLore = lore
    .filter((l) => l.pinned || l.characterId === character.id)
    .slice(0, 8)

  return (
    <div className="dnd-page">
      <div className="dnd-card">
        <div className="dnd-npc-banner">
          <div style={{ flex: 1, minWidth: 260 }}>
            <h2 className="dnd-npc-banner__name">{character.name}</h2>
            <div className="dnd-muted" style={{ marginBottom: 6 }}>
              {character.role || 'NPC'}{character.currentLocation ? ` · ${character.currentLocation}` : ''}
            </div>
            {character.summary && <div style={{ fontSize: 13.5, lineHeight: 1.45 }}>{character.summary}</div>}
          </div>
          <div className="dnd-npc-banner__meta">
            {currentNode && <StatusBadge tone="warn">State: {currentNode.name}</StatusBadge>}
            {activeConditions.map((c) => (
              <StatusBadge key={c} tone="danger">{formatConditionLabel(c)}</StatusBadge>
            ))}
            <StatusBadge tone="info">{effectiveMood}</StatusBadge>
            <StatusBadge tone="ok">{decisions.filter((d) => d.enabled).length} standing</StatusBadge>
            <StatusBadge tone={activeOneTime.length > 0 ? 'warn' : 'neutral'}>
              {activeOneTime.length} one-time
            </StatusBadge>
          </div>
        </div>
      </div>

      <div className="dnd-card">
        <div className="dnd-card__head">
          <h3 className="dnd-card__title">
            <Icon name="network" size={16} />
            Active Decision Tree
          </h3>
          <div className="dnd-row">
            <button
              type="button"
              className="dnd-icon-btn"
              title="Ensure default D&D 5e skill roll branches (Social, Knowledge, Awareness, Physical) and Combat tree exist"
              onClick={() => void restoreCombatTree()}
            >
              <Icon name="shield" size={13} />
              Ensure Default Tree
            </button>
            {rootNode && currentNode && currentNode.id !== rootNode.id && (
              <button
                type="button"
                className="dnd-icon-btn"
                onClick={() => void jumpToNode(rootNode.id, true)}
              >
                <Icon name="refresh" size={13} />
                Reset to Root
              </button>
            )}
          </div>
        </div>
        {currentNode && (
          <div className="dnd-muted" style={{ marginBottom: 10 }}>
            Active state: <strong>{currentNode.name}</strong>
            {currentNode.description ? ` — ${currentNode.description}` : ''}
            {' '}Click any node below to move this NPC there.
          </div>
        )}
        <DecisionTreePanel
          nodes={nodes}
          decisions={decisions}
          treeState={treeState}
          onSelectNode={(id) => void jumpToNode(id, false)}
        />
      </div>

      <div className="dnd-director-grid">
        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="compass" size={16} />
                Scene Situation
              </h3>
              <div className="dnd-row">
                <SegmentedControl<TurnMode>
                  ariaLabel="Turn mode"
                  value={turnMode}
                  onChange={setTurnMode}
                  options={[
                    { value: 'roleplay', label: 'Roleplay' },
                    { value: 'combat', label: 'Combat Turn' },
                  ]}
                />
              </div>
            </div>

            <div className="dnd-form-grid">
              {turnMode === 'combat' && (
                <div className="dnd-row dnd-row--between">
                  <SegmentedControl<AdvantageMode>
                    ariaLabel="Roll advantage"
                    label="Roll:"
                    value={advantage}
                    onChange={setAdvantage}
                    options={[
                      { value: 'normal', label: 'Normal' },
                      { value: 'advantage', label: 'Advantage' },
                      { value: 'disadvantage', label: 'Disadvantage' },
                    ]}
                  />
                  <Select
                    ariaLabel="Combat tool override"
                    width={230}
                    value={forcedToolId}
                    onChange={setForcedToolId}
                    options={[
                      { value: '', label: 'Tool: Auto (D3 chooses)' },
                      ...enabledTools.map((t) => ({ value: String(t.id), label: `Tool: ${t.name}` })),
                    ]}
                  />
                </div>
              )}

              <textarea
                className="dnd-textarea"
                aria-label="Scene situation"
                placeholder={
                  turnMode === 'combat'
                    ? 'Describe combat positions, cover, threats, and distances...'
                    : 'Describe what the party says, shows, or does in front of this NPC...'
                }
                value={situation}
                onChange={(e) => setSituation(e.target.value)}
              />

              <div className="dnd-row">
                <input
                  className="dnd-input"
                  style={{ flex: 1, minWidth: 200 }}
                  aria-label="Quick inline one-time option"
                  placeholder="Optional one-time turn option (e.g. Slip them the cellar key)..."
                  value={inlineLabel}
                  onChange={(e) => setInlineLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addInlineOption() } }}
                />
                <button type="button" className="lib-btn dnd-btn" onClick={addInlineOption}>
                  <Icon name="plus" size={15} />
                  Add Turn Option
                </button>
              </div>

              {inlineOptions.length > 0 && (
                <div className="dnd-chips">
                  {inlineOptions.map((opt, idx) => (
                    <span key={`${opt.label}-${idx}`} className="dnd-chip">
                      <span>One-time: {opt.label}</span>
                      <button
                        type="button"
                        className="dnd-chip__rm"
                        aria-label={`Remove ${opt.label}`}
                        onClick={() => setInlineOptions((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Icon name="x" size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="dnd-row dnd-row--between">
                <div className="dnd-row">
                  <label className="dnd-checkbox-row">
                    <input
                      type="checkbox"
                      checked={preserveOneTime}
                      onChange={(e) => setPreserveOneTime(e.target.checked)}
                    />
                    <span>Keep one-time options armed after turn</span>
                  </label>
                </div>

                <button
                  type="button"
                  className="lib-btn lib-btn--primary dnd-btn"
                  disabled={deciding}
                  onClick={runDecision}
                >
                  {deciding ? <Icon name="refresh" size={15} /> : <Icon name="zap" size={15} />}
                  {deciding ? 'Routing...' : 'Run NPC Decision'}
                </button>
              </div>
            </div>
          </div>

          {latest && (
            <div className="dnd-card">
              <div className="dnd-card__head">
                <h3 className="dnd-card__title">
                  <Icon name="zap" size={16} />
                  Latest Router Result
                </h3>
                <div className="dnd-row">
                  {latest.log.fromNodeName && latest.log.toNodeName && latest.log.fromNodeName !== latest.log.toNodeName && (
                    <StatusBadge tone="warn">
                      State: {latest.log.fromNodeName} {'->'} {latest.log.toNodeName}
                    </StatusBadge>
                  )}
                  {latest.healedHp != null && latest.healedHp > 0 && (
                    <StatusBadge tone="ok">+{latest.healedHp} HP</StatusBadge>
                  )}
                  {latest.consumedItemSummary && (
                    <StatusBadge tone="warn">{latest.consumedItemSummary}</StatusBadge>
                  )}
                  {(latest.activeConditions ?? []).map((c) => (
                    <StatusBadge key={c} tone="danger">{formatConditionLabel(c)}</StatusBadge>
                  ))}
                  <StatusBadge
                    tone={
                      latest.log.chosenKind === 'tool'
                        ? 'info'
                        : latest.log.chosenKind === 'onetime'
                          ? 'warn'
                          : latest.log.chosenKind === 'builtin'
                            ? 'neutral'
                            : 'ok'
                    }
                  >
                    {latest.log.chosenKind === 'tool'
                      ? 'Combat Tool'
                      : latest.log.chosenKind === 'onetime'
                        ? 'One-Time'
                        : latest.log.chosenKind === 'builtin'
                          ? 'Universal'
                          : 'Action'}
                  </StatusBadge>
                </div>
              </div>

              <p className="dnd-result-action">{latest.log.chosenLabel}</p>
              {latest.actionDescription && (
                <div className="dnd-lore-box" style={{ marginBottom: 12 }}>
                  {latest.actionDescription}
                </div>
              )}

              <div className="dnd-row dnd-muted dnd-mono" style={{ marginBottom: 12, fontSize: 12 }}>
                <span>Confidence: {(latest.log.confidenceBp / 100).toFixed(1)}%</span>
                <span>·</span>
                <span>D3: {latest.log.d3LatencyMs} ms{latest.trace.statePrePassLatencyMs != null ? ` (state pass: ${latest.trace.statePrePassLatencyMs} ms)` : ''}</span>
              </div>

              {(latest.movementChoice || latest.roll) && (
                <div className="dnd-roll-box">
                  <div className="dnd-row dnd-row--between" style={{ marginBottom: 6 }}>
                    <strong>{latest.movementChoice ? 'Combat Movement & Python Roll' : 'Python Skill / Ability Roll'}</strong>
                    <div className="dnd-row">
                      {latest.roll?.isCrit && <StatusBadge tone="ok">CRIT (20)</StatusBadge>}
                      {latest.roll?.isFumble && <StatusBadge tone="danger">FUMBLE (1)</StatusBadge>}
                      {latest.roll && <StatusBadge tone="neutral">{latest.roll.engine}</StatusBadge>}
                    </div>
                  </div>
                  {latest.movementChoice && (
                    <div style={{ marginBottom: 4 }}>
                      <strong>Movement:</strong> {latest.movementChoice}
                    </div>
                  )}
                  {latest.roll && (
                    <div className="dnd-mono" style={{ fontSize: 12.5 }}>
                      <div>Roll: {latest.roll.formula}</div>
                      {latest.roll.damageFormula && <div>Damage: {latest.roll.damageFormula}</div>}
                    </div>
                  )}
                </div>
              )}

              {latest.log.loreDecision && (
                <div style={{ marginBottom: 12 }}>
                  <div className="dnd-row dnd-row--between" style={{ marginBottom: 5 }}>
                    <span className="dnd-field-label" style={{ marginBottom: 0 }}>Lore Ruling</span>
                    {latest.createdLoreEntry && (
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        onClick={() => onOpenLoreEntry(latest.createdLoreEntry!.id)}
                      >
                        <Icon name="layers" size={13} />
                        Tracked: {latest.createdLoreEntry.title}
                      </button>
                    )}
                  </div>
                  <div className="dnd-lore-box">{latest.log.loreDecision}</div>
                </div>
              )}

              {latest.trace.relevantLoreTitle && (
                <div className="dnd-muted" style={{ marginBottom: 12 }}>
                  Primary canon reference: <strong>{latest.trace.relevantLoreTitle}</strong>
                </div>
              )}

              <div className="dnd-field-label">D3 Option Probabilities</div>
              <BarList
                items={latest.log.probabilities.map((p) => {
                  const matchedDec = p.id.startsWith('standing:')
                    ? decisions.find((d) => `standing:${d.id}` === p.id)
                    : undefined
                  const wTag = matchedDec && matchedDec.weight !== undefined && Math.abs(matchedDec.weight - 1) > 0.01
                    ? ` [${matchedDec.weight.toFixed(matchedDec.weight % 1 === 0 ? 0 : 1)}x]`
                    : ''
                  const prefix = p.kind === 'onetime' ? '[1x] ' : p.kind === 'builtin' ? '[Always] ' : ''
                  return {
                    label: `${prefix}${p.label}${wTag}`,
                    value: Math.round(p.probability * 1000) / 10,
                    color: p.id === latest.log.chosenOptionId
                      ? 'var(--lib-accent)'
                      : 'var(--lib-chart-2)',
                  }
                })}
                formatValue={(v) => `${v.toFixed(1)}%`}
              />
            </div>
          )}

          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="clock" size={16} />
                Recent Turn History
              </h3>
              <span className="dnd-muted" style={{ fontSize: 12 }}>
                {history.length} turns · D3 rolling window (5 DM edits + 5 recent)
              </span>
            </div>
            {history.length === 0 ? (
              <p className="dnd-muted">No recorded turns for this NPC yet.</p>
            ) : (
              <div className="dnd-list">
                {history.slice(0, 12).map((item) => (
                  <div key={item.id} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{item.chosenLabel}</span>
                        <StatusBadge
                          tone={
                            item.chosenKind === 'tool'
                              ? 'info'
                              : item.chosenKind === 'onetime'
                                ? 'warn'
                                : item.chosenKind === 'builtin'
                                  ? 'neutral'
                                  : 'ok'
                          }
                        >
                          {item.chosenKind === 'builtin' ? 'universal' : item.chosenKind}
                        </StatusBadge>
                        {item.editedByDm && (
                          <StatusBadge tone="warn">DM Corrected</StatusBadge>
                        )}
                        {item.fromNodeName && item.toNodeName && item.fromNodeName !== item.toNodeName && (
                          <StatusBadge tone="warn">
                            {item.fromNodeName} {'->'} {item.toNodeName}
                          </StatusBadge>
                        )}
                      </div>
                      <div className="dnd-item__desc">{item.situation}</div>
                      {item.dmNote && (
                        <div className="dnd-item__desc" style={{ marginTop: 4 }}>
                          <strong>DM precedent note:</strong> {item.dmNote}
                        </div>
                      )}
                      {item.movementChoice && (
                        <div className="dnd-muted" style={{ marginTop: 4, fontSize: 12.5 }}>
                          Movement: {item.movementChoice}
                        </div>
                      )}
                      {item.roll && (
                        <div className="dnd-mono" style={{ marginTop: 4, fontSize: 12, color: 'var(--lib-ok)' }}>
                          {item.roll.summary}
                        </div>
                      )}
                      {item.dialogue && (
                        <div style={{ marginTop: 6, fontSize: 13 }}>{item.dialogue}</div>
                      )}
                      {item.loreDecision && (
                        <div className="dnd-muted" style={{ marginTop: 4 }}>
                          Lore: {item.loreDecision}
                        </div>
                      )}
                    </div>
                    <div className="dnd-row">
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        aria-label="Edit or correct history entry"
                        title="Edit / correct decision to guide future D3 turns"
                        onClick={() => openEditHistoryModal(item)}
                      >
                        <Icon name="edit" size={14} />
                      </button>
                      <button
                        type="button"
                        className="dnd-icon-btn dnd-icon-btn--danger"
                        aria-label="Delete history entry"
                        onClick={() => deleteHistoryEntry(item.id)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="dnd-col">
          {statBlock && (
            <div className="dnd-card">
              <div className="dnd-card__head">
                <h3 className="dnd-card__title">
                  <Icon name="shield" size={16} />
                  Stat Block & Quick Roll
                </h3>
                <span className="dnd-muted dnd-mono">python3</span>
              </div>

              <div className="dnd-stat-strip">
                <div className="dnd-stat-pill">
                  <div className="dnd-stat-pill__label">AC</div>
                  <div className="dnd-stat-pill__val">{statBlock.armorClass}</div>
                </div>
                <div className="dnd-stat-pill">
                  <div className="dnd-stat-pill__label">HP</div>
                  <div className="dnd-stat-pill__val">{statBlock.currentHp}/{statBlock.maxHp}</div>
                </div>
                <div className="dnd-stat-pill">
                  <div className="dnd-stat-pill__label">Speed</div>
                  <div className="dnd-stat-pill__val">{statBlock.speedFt}ft</div>
                </div>
                <div className="dnd-stat-pill">
                  <div className="dnd-stat-pill__label">Prof</div>
                  <div className="dnd-stat-pill__val">+{statBlock.proficiencyBonus}</div>
                </div>
              </div>

              <div className="dnd-ability-grid">
                {(
                  [
                    ['STR', statBlock.str],
                    ['DEX', statBlock.dex],
                    ['CON', statBlock.con],
                    ['INT', statBlock.int],
                    ['WIS', statBlock.wis],
                    ['CHA', statBlock.cha],
                  ] as const
                ).map(([stat, score]) => (
                  <button
                    key={stat}
                    type="button"
                    className="dnd-ability-btn"
                    disabled={rollingQuick}
                    title={`Roll ${stat} check (${advantage})`}
                    onClick={() => void runQuickRoll({ stat, kind: 'ability_check', label: `${stat} Check` })}
                  >
                    <span className="dnd-ability-btn__stat">{stat}</span>
                    <span className="dnd-ability-btn__mod">{formatMod(score)}</span>
                    <span className="dnd-ability-btn__score">{score}</span>
                  </button>
                ))}
              </div>

              {enabledTools.length > 0 && (
                <div className="dnd-row" style={{ marginBottom: quickRoll ? 10 : 0 }}>
                  {enabledTools.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="dnd-icon-btn"
                      disabled={rollingQuick}
                      onClick={() => void runQuickRoll({ toolId: t.id })}
                    >
                      <Icon name="zap" size={13} />
                      {t.name}
                    </button>
                  ))}
                </div>
              )}

              {quickRoll && (
                <div className="dnd-roll-box" style={{ marginBottom: 0 }}>
                  <div className="dnd-row dnd-row--between" style={{ marginBottom: 3 }}>
                    <strong>{quickRoll.label}</strong>
                    <StatusBadge tone={quickRoll.isCrit ? 'ok' : quickRoll.isFumble ? 'danger' : 'neutral'}>
                      {quickRoll.isCrit ? 'CRIT' : quickRoll.isFumble ? 'FUMBLE' : quickRoll.engine}
                    </StatusBadge>
                  </div>
                  <div className="dnd-mono" style={{ fontSize: 12 }}>{quickRoll.formula}</div>
                  {quickRoll.damageFormula && (
                    <div className="dnd-mono" style={{ fontSize: 12 }}>Dmg: {quickRoll.damageFormula}</div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="sparkle" size={16} />
                One-Time Options
              </h3>
              {consumedOneTime.length > 0 && (
                <button
                  type="button"
                  className="dnd-icon-btn"
                  onClick={() => setShowConsumed((v) => !v)}
                >
                  {showConsumed ? 'Hide used' : `Used (${consumedOneTime.length})`}
                </button>
              )}
            </div>

            <div className="dnd-form-grid" style={{ marginBottom: 12 }}>
              <input
                className="dnd-input"
                aria-label="One-time option label"
                placeholder="One-time action label..."
                value={otLabel}
                onChange={(e) => setOtLabel(e.target.value)}
              />
              <div className="dnd-row">
                <input
                  className="dnd-input"
                  style={{ flex: 1 }}
                  aria-label="One-time option details"
                  placeholder="Condition or detail (optional)"
                  value={otDesc}
                  onChange={(e) => setOtDesc(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOneTimeOption() } }}
                />
                <button type="button" className="lib-btn dnd-btn" onClick={addOneTimeOption}>
                  <Icon name="plus" size={14} />
                  Queue
                </button>
              </div>
            </div>

            {activeOneTime.length === 0 ? (
              <p className="dnd-muted">No active one-time options queued for the next turn.</p>
            ) : (
              <div className="dnd-list">
                {activeOneTime.map((opt) => (
                  <div key={opt.id} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">{opt.label}</div>
                      {opt.description && <div className="dnd-item__desc">{opt.description}</div>}
                    </div>
                    <button
                      type="button"
                      className="dnd-icon-btn dnd-icon-btn--danger"
                      aria-label={`Delete ${opt.label}`}
                      onClick={() => removeOneTime(opt)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {showConsumed && consumedOneTime.length > 0 && (
              <div className="dnd-list" style={{ marginTop: 10 }}>
                {consumedOneTime.map((opt) => (
                  <div key={opt.id} className="dnd-item dnd-item--dim">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{opt.label}</span>
                        <StatusBadge tone="neutral">Used</StatusBadge>
                      </div>
                      {opt.description && <div className="dnd-item__desc">{opt.description}</div>}
                    </div>
                    <div className="dnd-row">
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        title="Re-arm for next turn"
                        onClick={() => toggleRearmOneTime(opt)}
                      >
                        <Icon name="refresh" size={13} />
                        Re-arm
                      </button>
                      <button
                        type="button"
                        className="dnd-icon-btn dnd-icon-btn--danger"
                        aria-label={`Delete ${opt.label}`}
                        onClick={() => removeOneTime(opt)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="blocks" size={16} />
                Live HP, Conditions & Inventory
              </h3>
              {inventory.some((i) => i.quantity < i.maxQuantity) && (
                <button type="button" className="dnd-icon-btn" onClick={() => void restockAll()}>
                  <Icon name="refresh" size={13} />
                  Restock
                </button>
              )}
            </div>
            {statBlock && (
              <div className="dnd-row dnd-row--between" style={{ marginBottom: 10 }}>
                <div>
                  <strong>HP: {statBlock.currentHp} / {statBlock.maxHp}</strong>{' '}
                  <span className="dnd-muted dnd-mono">({hpPct}% · AC {statBlock.armorClass} · {statBlock.speedFt} ft)</span>
                </div>
                <div className="dnd-row">
                  <button type="button" className="dnd-icon-btn dnd-icon-btn--danger" onClick={() => void adjustNpcHp(-5)}>-5</button>
                  <button type="button" className="dnd-icon-btn dnd-icon-btn--danger" onClick={() => void adjustNpcHp(-1)}>-1</button>
                  <button type="button" className="dnd-icon-btn" onClick={() => void adjustNpcHp(1)}>+1</button>
                  <button type="button" className="dnd-icon-btn" onClick={() => void adjustNpcHp(5)}>+5</button>
                </div>
              </div>
            )}
            <div style={{ marginBottom: 12 }}>
              <div className="dnd-row dnd-row--between" style={{ marginBottom: 6 }}>
                <span className="dnd-field-label" style={{ marginBottom: 0 }}>Physical Conditions</span>
                <span className="dnd-muted" style={{ fontSize: 11.5 }}>Updated by hidden D3 state pre-pass before every turn, or toggled here</span>
              </div>
              <div className="dnd-chips">
                {CONDITION_OPTIONS.map((cond) => {
                  const isActive = activeConditions.includes(cond.key)
                  return (
                    <button
                      key={cond.key}
                      type="button"
                      className={`dnd-icon-btn${isActive ? ' dnd-icon-btn--danger' : ''}`}
                      style={isActive ? { borderColor: 'var(--lib-danger)', fontWeight: 600 } : undefined}
                      title={cond.hint}
                      onClick={() => void toggleCondition(cond.key)}
                    >
                      {isActive ? <Icon name="check" size={12} /> : <Icon name="plus" size={12} />}
                      {cond.label}
                    </button>
                  )
                })}
              </div>
            </div>
            {inventory.length === 0 ? (
              <p className="dnd-muted" style={{ margin: 0 }}>No inventory items tracked. Add consumables in Characters.</p>
            ) : (
              <div className="dnd-list">
                {inventory.map((item) => (
                  <div key={item.id} className={`dnd-item${item.quantity === 0 ? ' dnd-item--dim' : ''}`}>
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{item.name}</span>
                        <StatusBadge tone={item.quantity > 0 ? 'ok' : 'danger'}>
                          {item.quantity} / {item.maxQuantity}
                        </StatusBadge>
                        {item.effectDice && <StatusBadge tone="info">{item.effectDice}</StatusBadge>}
                      </div>
                    </div>
                    <div className="dnd-row">
                      <button type="button" className="dnd-icon-btn" disabled={item.quantity <= 0} onClick={() => void adjustInvItem(item.id, -1)}>-1</button>
                      <button type="button" className="dnd-icon-btn" onClick={() => void adjustInvItem(item.id, 1)}>+1</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="list" size={16} />
                Standing Decisions
              </h3>
              <div className="dnd-row">
                <SegmentedControl<'active' | 'all'>
                  ariaLabel="Decision scope filter"
                  value={decisionScopeFilter}
                  onChange={setDecisionScopeFilter}
                  options={[
                    { value: 'active', label: 'Active Here' },
                    { value: 'all', label: 'All Nodes' },
                  ]}
                />
                <button type="button" className="dnd-icon-btn" onClick={openNewDecisionModal}>
                  <Icon name="plus" size={14} />
                  Add
                </button>
              </div>
            </div>
            <div className="dnd-muted" style={{ fontSize: 12, marginBottom: 8 }}>
              Universal options (Speak / React and No Action / Wait) are always available in every state.
            </div>
            {visibleDecisions.length === 0 ? (
              <p className="dnd-muted">No standing decisions match this state filter.</p>
            ) : (
              <div className="dnd-list">
                {visibleDecisions.map((d) => {
                  const lockReason = decisionLockReason(d)
                  return (
                  <div key={d.id} className={`dnd-item${!d.enabled || lockReason ? ' dnd-item--dim' : ''}`}>
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <input
                          type="checkbox"
                          checked={d.enabled}
                          aria-label={`Enable ${d.label}`}
                          onChange={() => toggleStanding(d)}
                        />
                        <span>{d.label}</span>
                        <StatusBadge tone="neutral">{d.nodeId > 0 ? nodeNameById(d.nodeId) : 'Global'}</StatusBadge>
                        {d.targetNodeId > 0 && (
                          <StatusBadge tone="warn">{'->'} {nodeNameById(d.targetNodeId)}</StatusBadge>
                        )}
                        {d.mechanicKind && <StatusBadge tone="info">{d.mechanicKind}</StatusBadge>}
                        {d.toolId > 0 && <StatusBadge tone="ok">{toolNameById(d.toolId)}</StatusBadge>}
                        {lockReason && <StatusBadge tone="danger">{lockReason}</StatusBadge>}
                        {d.weight !== undefined && Math.abs(d.weight - 1) > 0.01 && (
                          <StatusBadge tone={d.weight > 1 ? 'warn' : 'neutral'}>
                            Weight {d.weight.toFixed(d.weight % 1 === 0 ? 0 : 1)}x
                          </StatusBadge>
                        )}
                        <StatusBadge tone="neutral">{d.category}</StatusBadge>
                      </div>
                      {d.triggerWhen && <div className="dnd-item__desc"><strong>When:</strong> {d.triggerWhen}</div>}
                      {d.description && <div className="dnd-item__desc">{d.description}</div>}
                      {d.setStateNote && <div className="dnd-item__desc"><strong>State note:</strong> {d.setStateNote}</div>}
                    </div>
                    <div className="dnd-row">
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        aria-label={`Edit ${d.label}`}
                        onClick={() => openEditDecisionModal(d)}
                      >
                        <Icon name="edit" size={13} />
                      </button>
                      <button
                        type="button"
                        className="dnd-icon-btn dnd-icon-btn--danger"
                        aria-label={`Delete ${d.label}`}
                        onClick={() => deleteStanding(d)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="layers" size={16} />
                Pinned & NPC Lore
              </h3>
              <span className="dnd-muted">{pinnedAndNpcLore.length} shown</span>
            </div>
            {pinnedAndNpcLore.length === 0 ? (
              <p className="dnd-muted">No pinned or character lore yet.</p>
            ) : (
              <div className="dnd-list">
                {pinnedAndNpcLore.map((entry) => (
                  <div key={entry.id} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{entry.title}</span>
                        <StatusBadge tone={entry.characterId === 0 ? 'info' : 'ok'}>
                          {entry.characterId === 0 ? 'World' : character.name}
                        </StatusBadge>
                      </div>
                      <div className="dnd-item__desc">{entry.content}</div>
                    </div>
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      onClick={() => onOpenLoreEntry(entry.id)}
                    >
                      <Icon name="chevronRight" size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <Modal
        open={decisionModalOpen}
        onClose={() => setDecisionModalOpen(false)}
        title={editingDecision ? 'Edit Standing Decision' : 'New Standing Decision'}
      >
        <div className="dnd-form-grid">
          <TextField
            label="Action label"
            value={decLabel}
            onChange={(e) => setDecLabel(e.target.value)}
            placeholder="Share a guarded rumor"
          />
          <TextField
            label="When to trigger (for D3 router)"
            value={decTriggerWhen}
            onChange={(e) => setDecTriggerWhen(e.target.value)}
            placeholder="Example: Customer slides gold without asking for vegetables"
          />
          <div>
            <label className="dnd-field-label">Action / Behavior</label>
            <textarea
              className="dnd-textarea"
              value={decDesc}
              onChange={(e) => setDecDesc(e.target.value)}
              placeholder="What the NPC does and says when chosen..."
            />
          </div>
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Available in state node</label>
              <Select
                ariaLabel="Available in state node"
                width="100%"
                value={decNodeId}
                onChange={setDecNodeId}
                options={[
                  { value: '0', label: 'Global (Any Node)' },
                  ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                ]}
              />
            </div>
            <div>
              <label className="dnd-field-label">On pick, move to node</label>
              <Select
                ariaLabel="Target state node"
                width="100%"
                value={decTargetNodeId}
                onChange={setDecTargetNodeId}
                options={[
                  { value: '0', label: 'Stay in current node' },
                  ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                ]}
              />
            </div>
          </div>
          <TextField
            label="State transition note (optional)"
            value={decStateNote}
            onChange={(e) => setDecStateNote(e.target.value)}
            placeholder="Example: Lowered voice and checking for guards"
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Stat / Combat Mechanic</label>
              <Select
                ariaLabel="Decision mechanic"
                width="100%"
                value={decMechanic}
                onChange={setDecMechanic}
                options={[
                  { value: '', label: 'None (Roleplay only)' },
                  { value: 'attack', label: 'Attack (linked tool roll)' },
                  { value: 'flee', label: 'Flee / Disengage (DEX roll)' },
                  { value: 'heal', label: 'Heal (item effect dice -> HP)' },
                  { value: 'stat_check', label: 'Stat Check (tool or ability)' },
                  { value: 'defend', label: 'Defend / Take Cover' },
                ]}
              />
            </div>
            <div>
              <label className="dnd-field-label">Linked Stat Tool</label>
              <Select
                ariaLabel="Linked stat tool"
                width="100%"
                value={decToolId}
                onChange={setDecToolId}
                options={[
                  { value: '0', label: 'None' },
                  ...tools.map((t) => ({ value: String(t.id), label: `${t.name} (${t.stat})` })),
                ]}
              />
            </div>
          </div>
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Requires Inventory Item</label>
              <Select
                ariaLabel="Required inventory item"
                width="100%"
                value={decReqItemId}
                onChange={(v) => {
                  setDecReqItemId(v)
                  if (v !== '0' && decConsumeQty === 0) setDecConsumeQty(1)
                  if (v === '0') setDecConsumeQty(0)
                }}
                options={[
                  { value: '0', label: 'No item condition' },
                  ...inventory.map((i) => ({ value: String(i.id), label: `${i.name} (${i.quantity} left)` })),
                ]}
              />
            </div>
            <TextField
              label="Only when HP <= %"
              type="number"
              value={decMaxHpPct}
              onChange={(e) => setDecMaxHpPct(Math.min(100, Math.max(1, Number(e.target.value))))}
            />
          </div>
          {decReqItemId !== '0' && (
            <div className="dnd-two-col">
              <TextField
                label="Min Item Qty Required"
                type="number"
                value={decMinQty}
                onChange={(e) => setDecMinQty(Math.max(1, Number(e.target.value)))}
              />
              <TextField
                label="Consume Qty When Chosen"
                type="number"
                value={decConsumeQty}
                onChange={(e) => setDecConsumeQty(Math.max(0, Number(e.target.value)))}
              />
            </div>
          )}
          <div className="dnd-two-col">
            <TextField
              label="Category"
              value={decCategory}
              onChange={(e) => setDecCategory(e.target.value)}
              placeholder="Social, Lore, Trade, Defense, Alert"
            />
            <TextField
              label="Priority Weight (0.1x - 10x)"
              type="number"
              step="0.1"
              min="0.1"
              max="10"
              value={decWeight}
              onChange={(e) => setDecWeight(Math.min(10, Math.max(0.1, Number(e.target.value) || 1)))}
            />
          </div>
          <div className="dnd-row">
            <span className="dnd-muted" style={{ fontSize: 12 }}>Weight presets:</span>
            {[0.25, 0.5, 1, 1.5, 2, 3, 5].map((w) => (
              <button
                key={w}
                type="button"
                className="dnd-icon-btn"
                onClick={() => setDecWeight(w)}
              >
                {w}x
              </button>
            ))}
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setDecisionModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={saveDecisionModal}>
              Save
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={historyModalOpen}
        onClose={() => setHistoryModalOpen(false)}
        title="Edit Historical Decision (Guide Future Turns)"
      >
        <div className="dnd-form-grid">
          <p className="dnd-muted" style={{ margin: 0, fontSize: 13 }}>
            Corrected turns are pinned at the front of D3&apos;s rolling history window (up to 5 DM corrections + 5 recent turns, capped at 1,400 chars) so future turns follow your ruling.
          </p>
          <div>
            <label className="dnd-field-label">Correct Decision</label>
            <Select
              ariaLabel="Corrected decision choice"
              width="100%"
              value={histChosenDecisionId}
              onChange={(val) => {
                setHistChosenDecisionId(val)
                const found = decisions.find((d) => String(d.id) === val)
                if (found) setHistChosenLabel(found.label)
              }}
              options={[
                { value: 'custom', label: 'Custom label...' },
                ...decisions.map((d) => ({
                  value: String(d.id),
                  label: `${d.label} (${d.nodeId > 0 ? nodeNameById(d.nodeId) : 'Global'})`,
                })),
              ]}
            />
          </div>
          <TextField
            label="Chosen Action Label"
            value={histChosenLabel}
            onChange={(e) => setHistChosenLabel(e.target.value)}
            placeholder="Haggle, Defense, Sell..."
          />
          <div>
            <label className="dnd-field-label">Scene / Situation</label>
            <textarea
              className="dnd-textarea"
              value={histSituation}
              onChange={(e) => setHistSituation(e.target.value)}
            />
          </div>
          <TextField
            label="DM Precedent Note (why this choice was right)"
            value={histDmNote}
            onChange={(e) => setHistDmNote(e.target.value)}
            placeholder="Example: Any offer below posted price must trigger Haggle, not Sell."
          />
          <div>
            <label className="dnd-field-label">Dialogue / Output (optional)</label>
            <textarea
              className="dnd-textarea"
              value={histDialogue}
              onChange={(e) => setHistDialogue(e.target.value)}
            />
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setHistoryModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              disabled={savingHistory}
              onClick={() => void saveHistoryEdit()}
            >
              {savingHistory ? 'Saving...' : 'Save Precedent'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
