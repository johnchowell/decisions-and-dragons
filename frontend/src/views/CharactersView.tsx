import { useEffect, useState } from 'react'
import { Icon, Modal, SegmentedControl, Select, StatusBadge, TextField, useConfirm, useToast } from '@web/library'
import {
  api,
  type Character,
  type CharacterInput,
  type CharacterTreeState,
  type DecisionNode,
  type InventoryItem,
  type InventoryItemInput,
  type NpcStatBlock,
  type NpcStatBlockInput,
  type NpcTool,
  type NpcToolInput,
  type StandingDecision,
} from '../api'
import { DecisionTreePanel } from '../components/DecisionTreePanel'

export interface CharactersViewProps {
  characters: Character[]
  selectedCharacterId: number
  decisions: StandingDecision[]
  nodes: DecisionNode[]
  treeState: CharacterTreeState | null
  statBlock: NpcStatBlock | null
  tools: NpcTool[]
  inventory: InventoryItem[]
  onSelectCharacter: (id: number) => void
  onRefreshAll: () => Promise<void>
}

const MECHANIC_OPTIONS = [
  { value: '', label: 'None (Roleplay only)' },
  { value: 'attack', label: 'Attack (linked tool roll)' },
  { value: 'flee', label: 'Flee / Disengage (DEX roll)' },
  { value: 'heal', label: 'Heal (item effect dice -> HP)' },
  { value: 'stat_check', label: 'Stat Check (tool or ability)' },
  { value: 'defend', label: 'Defend / Take Cover' },
]

const STAT_TOOL_PRESETS: { label: string; input: (speedFt: number) => NpcToolInput }[] = [
  {
    label: 'Flee / Disengage (DEX)',
    input: (speedFt) => ({
      name: 'Disengage & Flee',
      kind: 'ability_check',
      stat: 'DEX',
      proficient: true,
      rangeText: `${speedFt} ft`,
      movementHint: `Break away and sprint up to ${speedFt} ft toward cover or an exit`,
      description: 'Acrobatic DEX check to disengage from melee and escape danger.',
      enabled: true,
    }),
  },
  {
    label: 'Melee Strike (STR)',
    input: () => ({
      name: 'Melee Strike',
      kind: 'melee_attack',
      stat: 'STR',
      proficient: true,
      damageDice: '1d8',
      damageType: 'bludgeoning',
      addStatToDamage: true,
      rangeText: '5 ft',
      movementHint: 'Step into melee reach to strike',
      description: 'Direct STR melee weapon attack.',
      enabled: true,
    }),
  },
  {
    label: 'Ranged Shot (DEX)',
    input: () => ({
      name: 'Ranged Shot',
      kind: 'ranged_attack',
      stat: 'DEX',
      proficient: true,
      damageDice: '1d6',
      damageType: 'piercing',
      addStatToDamage: true,
      rangeText: '30/120 ft',
      movementHint: 'Backpedal behind half cover before firing',
      description: 'DEX ranged attack from distance.',
      enabled: true,
    }),
  },
  {
    label: 'Intimidate (CHA)',
    input: () => ({
      name: 'Intimidate / Rally',
      kind: 'ability_check',
      stat: 'CHA',
      proficient: true,
      rangeText: '30 ft',
      movementHint: 'Hold ground and project presence',
      description: 'Forceful CHA check to intimidate threats or rally allies.',
      enabled: true,
    }),
  },
  {
    label: 'Spot / Sense (WIS)',
    input: () => ({
      name: 'Spot Threat / Insight',
      kind: 'ability_check',
      stat: 'WIS',
      proficient: true,
      rangeText: '60 ft',
      movementHint: 'Scan exits, traps, or hidden attackers',
      description: 'WIS perception or insight check to read intentions or spot danger.',
      enabled: true,
    }),
  },
  {
    label: 'Arcane / Gadget (INT)',
    input: () => ({
      name: 'Arcane / Gadget Blast',
      kind: 'spell_attack',
      stat: 'INT',
      proficient: true,
      damageDice: '1d10',
      damageType: 'force',
      addStatToDamage: false,
      rangeText: '60 ft',
      movementHint: 'Keep safe distance and clear line of sight',
      description: 'INT-based spell or gadget attack.',
      enabled: true,
    }),
  },
  {
    label: 'Brace / Endure (CON)',
    input: () => ({
      name: 'Brace for Impact',
      kind: 'saving_throw',
      stat: 'CON',
      proficient: true,
      rangeText: 'Self',
      movementHint: 'Plant feet and take cover',
      description: 'CON endurance save to absorb incoming blows or maintain focus.',
      enabled: true,
    }),
  },
]

const emptyInvForm = (): InventoryItemInput => ({
  name: '',
  quantity: 1,
  maxQuantity: 1,
  kind: 'healing',
  effectDice: '2d4+2',
  notes: '',
})

const emptyStatForm = (): NpcStatBlockInput => ({
  armorClass: 12,
  maxHp: 22,
  currentHp: 22,
  speedFt: 30,
  str: 10,
  dex: 12,
  con: 12,
  int: 10,
  wis: 11,
  cha: 10,
  proficiencyBonus: 2,
  savingThrows: '',
  skills: '',
  notes: '',
})

const emptyToolForm = (): NpcToolInput => ({
  name: '',
  kind: 'melee_attack',
  stat: 'STR',
  proficient: true,
  attackBonus: 0,
  damageDice: '1d8',
  damageType: 'bludgeoning',
  addStatToDamage: true,
  damageBonus: 0,
  rangeText: '5 ft',
  movementHint: '',
  description: '',
  enabled: true,
})

function fmtMod(score: number): string {
  const m = Math.floor((score - 10) / 2)
  return m >= 0 ? `+${m}` : String(m)
}

const emptyChar = (): CharacterInput => ({
  name: '',
  role: '',
  summary: '',
  personality: '',
  voiceNotes: '',
  currentLocation: '',
  mood: 'Neutral',
  lmModel: '',
})

export function CharactersView({
  characters,
  selectedCharacterId,
  decisions,
  nodes,
  treeState,
  statBlock,
  tools,
  inventory,
  onSelectCharacter,
  onRefreshAll,
}: CharactersViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Character | null>(null)
  const [form, setForm] = useState<CharacterInput>(emptyChar)

  const [selectedNodeId, setSelectedNodeId] = useState<number>(0)
  const [nodeName, setNodeName] = useState('')
  const [nodeDesc, setNodeDesc] = useState('')
  const [nodeMood, setNodeMood] = useState('')
  const [nodeParentId, setNodeParentId] = useState<string>('0')
  const [nodeIsRoot, setNodeIsRoot] = useState(false)
  const [savingNode, setSavingNode] = useState(false)

  const [newNodeModalOpen, setNewNodeModalOpen] = useState(false)
  const [newNodeName, setNewNodeName] = useState('')
  const [newNodeDesc, setNewNodeDesc] = useState('')
  const [newNodeMood, setNewNodeMood] = useState('')
  const [newNodeParentId, setNewNodeParentId] = useState<string>('0')

  const [decFilter, setDecFilter] = useState<'node' | 'global' | 'all'>('node')
  const [newDecLabel, setNewDecLabel] = useState('')
  const [newDecTriggerWhen, setNewDecTriggerWhen] = useState('')
  const [newDecDesc, setNewDecDesc] = useState('')
  const [newDecCategory, setNewDecCategory] = useState('Action')
  const [newDecNodeId, setNewDecNodeId] = useState<string>('0')
  const [newDecTargetNodeId, setNewDecTargetNodeId] = useState<string>('0')
  const [newDecStateNote, setNewDecStateNote] = useState('')
  const [newDecMechanic, setNewDecMechanic] = useState('')
  const [newDecToolId, setNewDecToolId] = useState<string>('0')
  const [newDecReqItemId, setNewDecReqItemId] = useState<string>('0')
  const [newDecConsumeQty, setNewDecConsumeQty] = useState<number>(0)
  const [newDecMaxHpPct, setNewDecMaxHpPct] = useState<number>(100)
  const [newDecWeight, setNewDecWeight] = useState<number>(1)

  const [editDecModalOpen, setEditDecModalOpen] = useState(false)
  const [editingDec, setEditingDec] = useState<StandingDecision | null>(null)
  const [editDecLabel, setEditDecLabel] = useState('')
  const [editDecTriggerWhen, setEditDecTriggerWhen] = useState('')
  const [editDecDesc, setEditDecDesc] = useState('')
  const [editDecCategory, setEditDecCategory] = useState('Action')
  const [editDecNodeId, setEditDecNodeId] = useState<string>('0')
  const [editDecTargetNodeId, setEditDecTargetNodeId] = useState<string>('0')
  const [editDecStateNote, setEditDecStateNote] = useState('')
  const [editDecMechanic, setEditDecMechanic] = useState('')
  const [editDecToolId, setEditDecToolId] = useState<string>('0')
  const [editDecReqItemId, setEditDecReqItemId] = useState<string>('0')
  const [editDecMinQty, setEditDecMinQty] = useState<number>(1)
  const [editDecConsumeQty, setEditDecConsumeQty] = useState<number>(0)
  const [editDecMaxHpPct, setEditDecMaxHpPct] = useState<number>(100)
  const [editDecWeight, setEditDecWeight] = useState<number>(1)

  const [invModalOpen, setInvModalOpen] = useState(false)
  const [editingInv, setEditingInv] = useState<InventoryItem | null>(null)
  const [invForm, setInvForm] = useState<InventoryItemInput>(emptyInvForm)

  const [statForm, setStatForm] = useState<NpcStatBlockInput>(emptyStatForm)
  const [savingStats, setSavingStats] = useState(false)

  const [toolModalOpen, setToolModalOpen] = useState(false)
  const [editingTool, setEditingTool] = useState<NpcTool | null>(null)
  const [toolForm, setToolForm] = useState<NpcToolInput>(emptyToolForm)

  useEffect(() => {
    if (statBlock) {
      setStatForm({
        armorClass: statBlock.armorClass,
        maxHp: statBlock.maxHp,
        currentHp: statBlock.currentHp,
        speedFt: statBlock.speedFt,
        str: statBlock.str,
        dex: statBlock.dex,
        con: statBlock.con,
        int: statBlock.int,
        wis: statBlock.wis,
        cha: statBlock.cha,
        proficiencyBonus: statBlock.proficiencyBonus,
        savingThrows: statBlock.savingThrows,
        skills: statBlock.skills,
        notes: statBlock.notes,
      })
    } else {
      setStatForm(emptyStatForm())
    }
  }, [statBlock])

  const selected = characters.find((c) => c.id === selectedCharacterId) ?? null
  const rootNode = nodes.find((n) => n.isRoot) ?? nodes[0] ?? null
  const activeInspectNode = nodes.find((n) => n.id === selectedNodeId) ?? rootNode
  const nodeNameById = (id: number) => nodes.find((n) => n.id === id)?.name ?? `#${id}`

  useEffect(() => {
    if (nodes.length === 0) {
      setSelectedNodeId(0)
      return
    }
    if (!nodes.some((n) => n.id === selectedNodeId)) {
      const next = treeState?.currentNodeId && nodes.some((n) => n.id === treeState.currentNodeId)
        ? treeState.currentNodeId
        : (nodes.find((n) => n.isRoot)?.id ?? nodes[0].id)
      setSelectedNodeId(next)
    }
  }, [nodes, treeState, selectedNodeId])

  useEffect(() => {
    if (!activeInspectNode) return
    setNodeName(activeInspectNode.name)
    setNodeDesc(activeInspectNode.description)
    setNodeMood(activeInspectNode.moodOverride)
    setNodeParentId(String(activeInspectNode.parentNodeId))
    setNodeIsRoot(activeInspectNode.isRoot)
    setNewDecNodeId(String(activeInspectNode.id))
  }, [activeInspectNode?.id, activeInspectNode?.name, activeInspectNode?.description, activeInspectNode?.moodOverride, activeInspectNode?.parentNodeId, activeInspectNode?.isRoot])

  const openCreate = () => {
    setEditing(null)
    setForm(emptyChar())
    setModalOpen(true)
  }

  const openEdit = (c: Character) => {
    setEditing(c)
    setForm({
      name: c.name,
      role: c.role,
      summary: c.summary,
      personality: c.personality,
      voiceNotes: c.voiceNotes,
      currentLocation: c.currentLocation,
      mood: c.mood,
      lmModel: c.lmModel,
    })
    setModalOpen(true)
  }

  const saveChar = async () => {
    if (!form.name.trim()) {
      toast('NPC name is required.', 'err')
      return
    }
    try {
      if (editing) {
        await api.updateCharacter(editing.id, form)
        toast('NPC updated', 'ok')
      } else {
        const created = await api.createCharacter(form)
        onSelectCharacter(created.id)
        toast('NPC created', 'ok')
      }
      setModalOpen(false)
      await onRefreshAll()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  }

  const deleteChar = async (c: Character) => {
    const ok = await confirm({
      title: 'Delete NPC',
      message: `Delete ${c.name}, their standing decisions, character-only lore, and turn history? Shared world lore stays intact.`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteCharacter(c.id)
      await onRefreshAll()
      toast('NPC deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const openCreateNode = (parentId?: number) => {
    setNewNodeName('')
    setNewNodeDesc('')
    setNewNodeMood('')
    setNewNodeParentId(String(parentId ?? activeInspectNode?.id ?? rootNode?.id ?? 0))
    setNewNodeModalOpen(true)
  }

  const createNode = async () => {
    if (!selected || !newNodeName.trim()) {
      toast('Node name is required.', 'err')
      return
    }
    try {
      const created = await api.createNode(selected.id, {
        name: newNodeName.trim(),
        description: newNodeDesc.trim(),
        moodOverride: newNodeMood.trim(),
        parentNodeId: Number(newNodeParentId) || 0,
      })
      setNewNodeModalOpen(false)
      setSelectedNodeId(created.id)
      await onRefreshAll()
      toast(`Added state node: ${created.name}`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create node', 'err')
    }
  }

  const saveSelectedNode = async () => {
    if (!activeInspectNode || !nodeName.trim()) {
      toast('Node name is required.', 'err')
      return
    }
    setSavingNode(true)
    try {
      await api.updateNode(activeInspectNode.id, {
        name: nodeName.trim(),
        description: nodeDesc.trim(),
        moodOverride: nodeMood.trim(),
        parentNodeId: nodeIsRoot ? 0 : (Number(nodeParentId) || 0),
        isRoot: nodeIsRoot,
      })
      await onRefreshAll()
      toast('State node saved', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    } finally {
      setSavingNode(false)
    }
  }

  const deleteSelectedNode = async () => {
    if (!activeInspectNode) return
    const ok = await confirm({
      title: 'Delete state node',
      message: `Delete "${activeInspectNode.name}"? Decisions in this node will become Global, and child nodes will move up one level.`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteNode(activeInspectNode.id)
      setSelectedNodeId(0)
      await onRefreshAll()
      toast('State node deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const jumpNpcToNode = async (nodeId: number, resetPath = false) => {
    if (!selected) return
    try {
      await api.setTreeState(selected.id, { nodeId, resetPath })
      await onRefreshAll()
      toast(resetPath ? 'Reset NPC to root state' : `NPC moved to ${nodeNameById(nodeId)}`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'State update failed', 'err')
    }
  }

  const addStanding = async () => {
    if (!selected || !newDecLabel.trim()) return
    try {
      const reqId = Number(newDecReqItemId) || 0
      await api.createDecision(selected.id, {
        label: newDecLabel.trim(),
        triggerWhen: newDecTriggerWhen.trim(),
        description: newDecDesc.trim(),
        category: newDecCategory.trim() || 'Action',
        needsLm: false,
        enabled: true,
        nodeId: Number(newDecNodeId) || 0,
        targetNodeId: Number(newDecTargetNodeId) || 0,
        setStateNote: newDecStateNote.trim(),
        mechanicKind: newDecMechanic,
        toolId: Number(newDecToolId) || 0,
        requiredItemId: reqId,
        requiredItemMinQty: reqId > 0 ? 1 : 1,
        consumeItemQty: reqId > 0 ? Math.max(0, newDecConsumeQty) : 0,
        maxHpPercent: Math.min(100, Math.max(1, newDecMaxHpPct)),
        weight: Math.min(10, Math.max(0.1, Number(newDecWeight) || 1)),
      })
      setNewDecLabel('')
      setNewDecTriggerWhen('')
      setNewDecDesc('')
      setNewDecWeight(1)
      setNewDecTargetNodeId('0')
      setNewDecStateNote('')
      setNewDecMechanic('')
      setNewDecToolId('0')
      setNewDecReqItemId('0')
      setNewDecConsumeQty(0)
      setNewDecMaxHpPct(100)
      await onRefreshAll()
      toast('Standing decision added', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add decision', 'err')
    }
  }

  const openEditDecision = (d: StandingDecision) => {
    setEditingDec(d)
    setEditDecLabel(d.label)
    setEditDecTriggerWhen(d.triggerWhen)
    setEditDecDesc(d.description)
    setEditDecCategory(d.category)
    setEditDecNodeId(String(d.nodeId ?? 0))
    setEditDecTargetNodeId(String(d.targetNodeId ?? 0))
    setEditDecStateNote(d.setStateNote ?? '')
    setEditDecMechanic(d.mechanicKind ?? '')
    setEditDecToolId(String(d.toolId ?? 0))
    setEditDecReqItemId(String(d.requiredItemId ?? 0))
    setEditDecMinQty(d.requiredItemMinQty || 1)
    setEditDecConsumeQty(d.consumeItemQty || 0)
    setEditDecMaxHpPct(d.maxHpPercent || 100)
    setEditDecWeight(d.weight ?? 1)
    setEditDecModalOpen(true)
  }

  const saveEditDecision = async () => {
    if (!editingDec || !editDecLabel.trim()) {
      toast('Label is required.', 'err')
      return
    }
    try {
      const reqId = Number(editDecReqItemId) || 0
      await api.updateDecision(editingDec.id, {
        label: editDecLabel.trim(),
        triggerWhen: editDecTriggerWhen.trim(),
        description: editDecDesc.trim(),
        category: editDecCategory.trim() || 'Action',
        needsLm: false,
        enabled: editingDec.enabled,
        sortOrder: editingDec.sortOrder,
        nodeId: Number(editDecNodeId) || 0,
        targetNodeId: Number(editDecTargetNodeId) || 0,
        setStateNote: editDecStateNote.trim(),
        mechanicKind: editDecMechanic,
        toolId: Number(editDecToolId) || 0,
        requiredItemId: reqId,
        requiredItemMinQty: reqId > 0 ? Math.max(1, editDecMinQty) : 1,
        consumeItemQty: reqId > 0 ? Math.max(0, editDecConsumeQty) : 0,
        maxHpPercent: Math.min(100, Math.max(1, editDecMaxHpPct)),
        weight: Math.min(10, Math.max(0.1, Number(editDecWeight) || 1)),
      })
      setEditDecModalOpen(false)
      await onRefreshAll()
      toast('Decision updated', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'err')
    }
  }

  const openNewInv = () => {
    setEditingInv(null)
    setInvForm(emptyInvForm())
    setInvModalOpen(true)
  }

  const openEditInv = (item: InventoryItem) => {
    setEditingInv(item)
    setInvForm({
      name: item.name,
      quantity: item.quantity,
      maxQuantity: item.maxQuantity,
      kind: item.kind,
      effectDice: item.effectDice,
      notes: item.notes,
    })
    setInvModalOpen(true)
  }

  const saveInv = async () => {
    if (!selected || !invForm.name.trim()) {
      toast('Item name is required.', 'err')
      return
    }
    try {
      if (editingInv) {
        await api.updateInventoryItem(editingInv.id, invForm)
        toast('Inventory item updated', 'ok')
      } else {
        await api.createInventoryItem(selected.id, invForm)
        toast('Inventory item added', 'ok')
      }
      setInvModalOpen(false)
      await onRefreshAll()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  }

  const adjustInv = async (id: number, delta: number) => {
    try {
      await api.adjustInventory(id, delta)
      await onRefreshAll()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'err')
    }
  }

  const restockInv = async () => {
    if (!selected) return
    try {
      await api.restockInventory(selected.id)
      await onRefreshAll()
      toast('Inventory restocked', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restock failed', 'err')
    }
  }

  const deleteInv = async (item: InventoryItem) => {
    const ok = await confirm({
      title: 'Delete inventory item',
      message: `Remove "${item.name}" from ${selected?.name ?? 'this NPC'}? Decisions requiring it will be unlinked.`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteInventoryItem(item.id)
      await onRefreshAll()
      toast('Inventory item deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const addPresetTool = async (preset: (typeof STAT_TOOL_PRESETS)[number]) => {
    if (!selected) return
    try {
      await api.createTool(selected.id, preset.input(statForm.speedFt || 30))
      await onRefreshAll()
      toast(`Added tool: ${preset.label}`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add tool', 'err')
    }
  }

  const toolNameById = (id: number) => tools.find((t) => t.id === id)?.name ?? `Tool #${id}`
  const itemById = (id: number) => inventory.find((i) => i.id === id) ?? null

  const deleteDecision = async (d: StandingDecision) => {
    const ok = await confirm({
      title: 'Delete standing decision',
      message: `Remove "${d.label}"?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteDecision(d.id)
      await onRefreshAll()
      toast('Decision deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  const filteredDecisions = decisions.filter((d) => {
    if (decFilter === 'all') return true
    if (decFilter === 'global') return d.nodeId === 0
    return activeInspectNode ? d.nodeId === activeInspectNode.id : true
  })

  const saveStatBlock = async () => {
    if (!selected) return
    setSavingStats(true)
    try {
      await api.updateStatBlock(selected.id, statForm)
      await onRefreshAll()
      toast('Stat block saved', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    } finally {
      setSavingStats(false)
    }
  }

  const openNewTool = () => {
    setEditingTool(null)
    setToolForm(emptyToolForm())
    setToolModalOpen(true)
  }

  const openEditTool = (t: NpcTool) => {
    setEditingTool(t)
    setToolForm({
      name: t.name,
      kind: t.kind,
      stat: t.stat,
      proficient: t.proficient,
      attackBonus: t.attackBonus,
      damageDice: t.damageDice,
      damageType: t.damageType,
      addStatToDamage: t.addStatToDamage,
      damageBonus: t.damageBonus,
      rangeText: t.rangeText,
      movementHint: t.movementHint,
      description: t.description,
      enabled: t.enabled,
    })
    setToolModalOpen(true)
  }

  const saveTool = async () => {
    if (!selected || !toolForm.name.trim()) {
      toast('Tool name is required.', 'err')
      return
    }
    try {
      if (editingTool) {
        await api.updateTool(editingTool.id, toolForm)
        toast('Combat tool updated', 'ok')
      } else {
        await api.createTool(selected.id, toolForm)
        toast('Combat tool added', 'ok')
      }
      setToolModalOpen(false)
      await onRefreshAll()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'err')
    }
  }

  const toggleTool = async (t: NpcTool) => {
    try {
      await api.updateTool(t.id, { name: t.name, enabled: !t.enabled })
      await onRefreshAll()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'err')
    }
  }

  const deleteTool = async (t: NpcTool) => {
    const ok = await confirm({
      title: 'Delete combat tool',
      message: `Remove "${t.name}" from ${selected?.name ?? 'this NPC'}?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteTool(t.id)
      await onRefreshAll()
      toast('Combat tool deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Delete failed', 'err')
    }
  }

  return (
    <div className="dnd-page">
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h3 className="dnd-card__title">
            <Icon name="users" size={16} />
            NPC Roster
          </h3>
          <button type="button" className="lib-btn lib-btn--primary dnd-btn" onClick={openCreate}>
            <Icon name="plus" size={15} />
            New Character
          </button>
        </div>

        <div className="dnd-char-grid">
          {characters.map((c) => {
            const active = c.id === selectedCharacterId
            return (
              <div
                key={c.id}
                className={`dnd-item${active ? ' dnd-item--active' : ''}`}
                style={{ flexDirection: 'column', alignItems: 'stretch', cursor: 'pointer' }}
                onClick={() => onSelectCharacter(c.id)}
              >
                <div className="dnd-row dnd-row--between">
                  <strong style={{ fontSize: 15 }}>{c.name}</strong>
                  <StatusBadge tone={active ? 'ok' : 'neutral'}>{c.mood || 'Neutral'}</StatusBadge>
                </div>
                <div className="dnd-muted">{c.role || 'Unassigned role'}</div>
                {c.currentLocation && (
                  <div className="dnd-muted" style={{ fontSize: 12 }}>
                    <Icon name="mapPin" size={12} /> {c.currentLocation}
                  </div>
                )}
                {c.summary && <div className="dnd-item__desc">{c.summary}</div>}
                <div className="dnd-row dnd-row--between" style={{ marginTop: 6 }}>
                  <span className="dnd-muted dnd-mono" style={{ fontSize: 11.5 }}>
                    D3 Action Engine
                  </span>
                  <div className="dnd-row" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="dnd-icon-btn" onClick={() => openEdit(c)}>
                      <Icon name="edit" size={13} />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn dnd-icon-btn--danger"
                      onClick={() => deleteChar(c)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {selected && (
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="network" size={16} />
              Decision Tree for {selected.name}
            </h3>
            <div className="dnd-row">
              {treeState && <StatusBadge tone="warn">Active: {treeState.currentNodeName}</StatusBadge>}
              <button type="button" className="lib-btn dnd-btn" onClick={() => openCreateNode(activeInspectNode?.id)}>
                <Icon name="plus" size={14} />
                Add Child Node
              </button>
              {activeInspectNode && treeState?.currentNodeId !== activeInspectNode.id && (
                <button
                  type="button"
                  className="dnd-icon-btn"
                  onClick={() => void jumpNpcToNode(activeInspectNode.id, false)}
                >
                  <Icon name="compass" size={13} />
                  Move NPC Here
                </button>
              )}
              {rootNode && (
                <button
                  type="button"
                  className="dnd-icon-btn"
                  onClick={() => void jumpNpcToNode(rootNode.id, true)}
                >
                  <Icon name="refresh" size={13} />
                  Reset to Root
                </button>
              )}
            </div>
          </div>

          <div className="dnd-muted" style={{ marginBottom: 10 }}>
            Click a node in the tree to edit its state context or attach decisions. Set <strong>Moves to node</strong> on any decision to advance this NPC to a new node when chosen.
          </div>

          <DecisionTreePanel
            nodes={nodes}
            decisions={decisions}
            treeState={treeState}
            selectedNodeId={activeInspectNode?.id ?? null}
            onSelectNode={(id) => setSelectedNodeId(id)}
          />

          <div className="dnd-two-col" style={{ marginTop: 16, marginBottom: 16 }}>
            {activeInspectNode && (
              <div className="dnd-form-grid">
                <div className="dnd-row dnd-row--between">
                  <div className="dnd-field-label" style={{ marginBottom: 0 }}>
                    Node Inspector: {activeInspectNode.name}
                  </div>
                  <div className="dnd-row">
                    {activeInspectNode.isRoot && <StatusBadge tone="info">Root</StatusBadge>}
                    {treeState?.currentNodeId === activeInspectNode.id && <StatusBadge tone="ok">Current State</StatusBadge>}
                  </div>
                </div>
                <div className="dnd-two-col">
                  <TextField
                    label="Node Name"
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    placeholder="Secret Deal, Hostile, Guarded..."
                  />
                  <TextField
                    label="Mood Override (optional)"
                    value={nodeMood}
                    onChange={(e) => setNodeMood(e.target.value)}
                    placeholder="Whispering, Alert, Cheery..."
                  />
                </div>
                {!nodeIsRoot && (
                  <div>
                    <label className="dnd-field-label">Parent Node</label>
                    <Select
                      ariaLabel="Parent node"
                      width="100%"
                      value={nodeParentId}
                      onChange={setNodeParentId}
                      options={[
                        { value: '0', label: 'None (top-level)' },
                        ...nodes
                          .filter((n) => n.id !== activeInspectNode.id)
                          .map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                      ]}
                    />
                  </div>
                )}
                <div>
                  <label className="dnd-field-label">State Context / Behavior Instructions</label>
                  <textarea
                    className="dnd-textarea"
                    style={{ minHeight: 62 }}
                    value={nodeDesc}
                    onChange={(e) => setNodeDesc(e.target.value)}
                    placeholder="Describe how the NPC behaves while in this tree state..."
                  />
                </div>
                <div className="dnd-row dnd-row--between">
                  <label className="dnd-checkbox-row">
                    <input
                      type="checkbox"
                      checked={nodeIsRoot}
                      onChange={(e) => setNodeIsRoot(e.target.checked)}
                    />
                    <span>Root (starting) node</span>
                  </label>
                  <div className="dnd-row">
                    {nodes.length > 1 && (
                      <button type="button" className="dnd-icon-btn dnd-icon-btn--danger" onClick={() => void deleteSelectedNode()}>
                        <Icon name="trash" size={13} />
                        Delete Node
                      </button>
                    )}
                    <button
                      type="button"
                      className="lib-btn lib-btn--primary dnd-btn"
                      disabled={savingNode}
                      onClick={() => void saveSelectedNode()}
                    >
                      <Icon name="save" size={13} />
                      {savingNode ? 'Saving...' : 'Save Node'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="dnd-form-grid">
              <div className="dnd-field-label" style={{ marginBottom: 0 }}>Add Decision to Tree</div>
              <div className="dnd-row">
                <input
                  className="dnd-input"
                  style={{ flex: 2 }}
                  placeholder="Decision label..."
                  value={newDecLabel}
                  onChange={(e) => setNewDecLabel(e.target.value)}
                />
                <input
                  className="dnd-input"
                  style={{ flex: 1 }}
                  placeholder="Category"
                  value={newDecCategory}
                  onChange={(e) => setNewDecCategory(e.target.value)}
                />
              </div>
              <div className="dnd-two-col">
                <div>
                  <label className="dnd-field-label">Available in Node</label>
                  <Select
                    ariaLabel="New decision available node"
                    width="100%"
                    value={newDecNodeId}
                    onChange={setNewDecNodeId}
                    options={[
                      { value: '0', label: 'Global (Any Node)' },
                      ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                    ]}
                  />
                </div>
                <div>
                  <label className="dnd-field-label">Moves To Node</label>
                  <Select
                    ariaLabel="New decision target node"
                    width="100%"
                    value={newDecTargetNodeId}
                    onChange={setNewDecTargetNodeId}
                    options={[
                      { value: '0', label: 'Stay in current node' },
                      ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                    ]}
                  />
                </div>
              </div>
              <input
                className="dnd-input"
                placeholder="When to trigger (optional)..."
                value={newDecTriggerWhen}
                onChange={(e) => setNewDecTriggerWhen(e.target.value)}
              />
              <input
                className="dnd-input"
                placeholder="Action / behavior description..."
                value={newDecDesc}
                onChange={(e) => setNewDecDesc(e.target.value)}
              />
              <input
                className="dnd-input"
                placeholder="State transition note (optional)..."
                value={newDecStateNote}
                onChange={(e) => setNewDecStateNote(e.target.value)}
              />
              <div className="dnd-two-col">
                <div>
                  <label className="dnd-field-label">Stat / Combat Mechanic</label>
                  <Select
                    ariaLabel="New decision mechanic"
                    width="100%"
                    value={newDecMechanic}
                    onChange={setNewDecMechanic}
                    options={MECHANIC_OPTIONS}
                  />
                </div>
                <div>
                  <label className="dnd-field-label">Linked Stat Tool (optional)</label>
                  <Select
                    ariaLabel="New decision tool"
                    width="100%"
                    value={newDecToolId}
                    onChange={setNewDecToolId}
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
                    ariaLabel="New decision required item"
                    width="100%"
                    value={newDecReqItemId}
                    onChange={(v) => {
                      setNewDecReqItemId(v)
                      if (v !== '0' && newDecConsumeQty === 0) setNewDecConsumeQty(1)
                      if (v === '0') setNewDecConsumeQty(0)
                    }}
                    options={[
                      { value: '0', label: 'No item condition' },
                      ...inventory.map((i) => ({ value: String(i.id), label: `${i.name} (${i.quantity} left)` })),
                    ]}
                  />
                </div>
                <div className="dnd-two-col">
                  <TextField
                    label="Consume Qty"
                    type="number"
                    value={newDecConsumeQty}
                    onChange={(e) => setNewDecConsumeQty(Math.max(0, Number(e.target.value)))}
                  />
                  <TextField
                    label="Max HP %"
                    type="number"
                    value={newDecMaxHpPct}
                    onChange={(e) => setNewDecMaxHpPct(Math.min(100, Math.max(1, Number(e.target.value))))}
                  />
                </div>
              </div>
              <div className="dnd-two-col">
                <TextField
                  label="Priority Weight (0.1x - 10x)"
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="10"
                  value={newDecWeight}
                  onChange={(e) => setNewDecWeight(Math.min(10, Math.max(0.1, Number(e.target.value) || 1)))}
                />
                <div className="dnd-row" style={{ alignItems: 'flex-end', paddingBottom: 2 }}>
                  {[0.5, 1, 2, 3, 5].map((w) => (
                    <button
                      key={w}
                      type="button"
                      className={`dnd-icon-btn${Math.abs(newDecWeight - w) < 0.01 ? ' dnd-btn' : ''}`}
                      onClick={() => setNewDecWeight(w)}
                    >
                      {w}x
                    </button>
                  ))}
                </div>
              </div>
              <div className="dnd-row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="lib-btn dnd-btn" onClick={addStanding}>
                  <Icon name="plus" size={14} />
                  Add Decision
                </button>
              </div>
            </div>
          </div>

          <div className="dnd-row dnd-row--between" style={{ marginBottom: 10 }}>
            <SegmentedControl<'node' | 'global' | 'all'>
              ariaLabel="Filter decisions by tree node"
              value={decFilter}
              onChange={setDecFilter}
              options={[
                { value: 'node', label: activeInspectNode ? `In: ${activeInspectNode.name}` : 'Selected Node' },
                { value: 'global', label: 'Global Only' },
                { value: 'all', label: `All (${decisions.length})` },
              ]}
            />
            <span className="dnd-muted">{filteredDecisions.length} shown</span>
          </div>

          {filteredDecisions.length === 0 ? (
            <p className="dnd-muted">No decisions in this filter yet.</p>
          ) : (
            <div className="dnd-list">
              {filteredDecisions.map((d) => (
                <div key={d.id} className={`dnd-item${d.enabled ? '' : ' dnd-item--dim'}`}>
                  <div className="dnd-item__body">
                    <div className="dnd-item__title">
                      <span>{d.label}</span>
                      <StatusBadge tone="neutral">{d.nodeId > 0 ? nodeNameById(d.nodeId) : 'Global'}</StatusBadge>
                      {d.targetNodeId > 0 && (
                        <StatusBadge tone="warn">{'->'} {nodeNameById(d.targetNodeId)}</StatusBadge>
                      )}
                      {d.mechanicKind && <StatusBadge tone="info">{d.mechanicKind}</StatusBadge>}
                      {d.toolId > 0 && <StatusBadge tone="ok">Tool: {toolNameById(d.toolId)}</StatusBadge>}
                      {d.requiredItemId > 0 && (() => {
                        const req = itemById(d.requiredItemId)
                        const ok = req !== null && req.quantity >= Math.max(1, d.requiredItemMinQty || 1)
                        return (
                          <StatusBadge tone={ok ? 'ok' : 'danger'}>
                            {req ? `${ok ? 'Needs' : 'Locked'}: ${req.name} (${req.quantity} left)` : 'Locked: missing item'}
                          </StatusBadge>
                        )
                      })()}
                      {d.maxHpPercent > 0 && d.maxHpPercent < 100 && (
                        <StatusBadge tone="neutral">HP {'<='} {d.maxHpPercent}%</StatusBadge>
                      )}
                      {d.weight !== undefined && Math.abs(d.weight - 1) > 0.01 && (
                        <StatusBadge tone={d.weight > 1 ? 'warn' : 'neutral'}>
                          Weight {d.weight.toFixed(d.weight % 1 === 0 ? 0 : 1)}x
                        </StatusBadge>
                      )}
                      <StatusBadge tone="neutral">{d.category}</StatusBadge>
                      {!d.enabled && <StatusBadge tone="warn">Disabled</StatusBadge>}
                    </div>
                    {d.triggerWhen && <div className="dnd-item__desc"><strong>When:</strong> {d.triggerWhen}</div>}
                    {d.description && <div className="dnd-item__desc">{d.description}</div>}
                    {d.setStateNote && <div className="dnd-item__desc"><strong>State note:</strong> {d.setStateNote}</div>}
                  </div>
                  <div className="dnd-row">
                    <button type="button" className="dnd-icon-btn" onClick={() => openEditDecision(d)}>
                      <Icon name="edit" size={13} />
                    </button>
                    <button type="button" className="dnd-icon-btn dnd-icon-btn--danger" onClick={() => void deleteDecision(d)}>
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="blocks" size={16} />
              Inventory & Consumables for {selected.name}
            </h3>
            <div className="dnd-row">
              {inventory.some((i) => i.quantity < i.maxQuantity) && (
                <button type="button" className="dnd-icon-btn" onClick={() => void restockInv()}>
                  <Icon name="refresh" size={13} />
                  Restock All
                </button>
              )}
              <button type="button" className="lib-btn dnd-btn" onClick={openNewInv}>
                <Icon name="plus" size={14} />
                Add Item
              </button>
            </div>
          </div>

          {inventory.length === 0 ? (
            <p className="dnd-muted">No inventory items yet. Add potions, bombs, ammo, or consumables to unlock conditional decisions.</p>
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
                      <StatusBadge tone="neutral">{item.kind}</StatusBadge>
                      {item.effectDice && <StatusBadge tone="info">{item.effectDice}</StatusBadge>}
                    </div>
                    {item.notes && <div className="dnd-item__desc">{item.notes}</div>}
                  </div>
                  <div className="dnd-row">
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      disabled={item.quantity <= 0}
                      onClick={() => void adjustInv(item.id, -1)}
                    >
                      -1
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      onClick={() => void adjustInv(item.id, 1)}
                    >
                      +1
                    </button>
                    <button type="button" className="dnd-icon-btn" onClick={() => openEditInv(item)}>
                      <Icon name="edit" size={13} />
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn dnd-icon-btn--danger"
                      onClick={() => void deleteInv(item)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="shield" size={16} />
              Stat Block for {selected.name}
            </h3>
            <button
              type="button"
              className="lib-btn lib-btn--primary dnd-btn"
              disabled={savingStats}
              onClick={saveStatBlock}
            >
              <Icon name="save" size={14} />
              {savingStats ? 'Saving...' : 'Save Stat Block'}
            </button>
          </div>

          <div className="dnd-form-grid">
            <div className="dnd-two-col">
              <div className="dnd-two-col">
                <TextField
                  label="Armor Class"
                  type="number"
                  value={statForm.armorClass}
                  onChange={(e) => setStatForm((s) => ({ ...s, armorClass: Number(e.target.value) }))}
                />
                <TextField
                  label="Speed (ft)"
                  type="number"
                  value={statForm.speedFt}
                  onChange={(e) => setStatForm((s) => ({ ...s, speedFt: Number(e.target.value) }))}
                />
              </div>
              <div className="dnd-two-col">
                <TextField
                  label="Current HP"
                  type="number"
                  value={statForm.currentHp}
                  onChange={(e) => setStatForm((s) => ({ ...s, currentHp: Number(e.target.value) }))}
                />
                <TextField
                  label="Max HP"
                  type="number"
                  value={statForm.maxHp}
                  onChange={(e) => setStatForm((s) => ({ ...s, maxHp: Number(e.target.value) }))}
                />
              </div>
            </div>

            <div className="dnd-six-col">
              {(
                [
                  ['STR', 'str'],
                  ['DEX', 'dex'],
                  ['CON', 'con'],
                  ['INT', 'int'],
                  ['WIS', 'wis'],
                  ['CHA', 'cha'],
                ] as const
              ).map(([label, key]) => (
                <TextField
                  key={key}
                  label={`${label} (${fmtMod(statForm[key])})`}
                  type="number"
                  value={statForm[key]}
                  onChange={(e) => setStatForm((s) => ({ ...s, [key]: Number(e.target.value) }))}
                />
              ))}
            </div>

            <div className="dnd-two-col">
              <div className="dnd-two-col">
                <TextField
                  label="Proficiency Bonus"
                  type="number"
                  value={statForm.proficiencyBonus}
                  onChange={(e) => setStatForm((s) => ({ ...s, proficiencyBonus: Number(e.target.value) }))}
                />
                <TextField
                  label="Proficient Saves"
                  value={statForm.savingThrows}
                  placeholder="STR,CON"
                  onChange={(e) => setStatForm((s) => ({ ...s, savingThrows: e.target.value }))}
                />
              </div>
              <TextField
                label="Proficient Skills"
                value={statForm.skills}
                placeholder="Insight,Perception"
                onChange={(e) => setStatForm((s) => ({ ...s, skills: e.target.value }))}
              />
            </div>

            <TextField
              label="Stat Block Notes"
              value={statForm.notes}
              onChange={(e) => setStatForm((s) => ({ ...s, notes: e.target.value }))}
            />
          </div>
        </div>
      )}

      {selected && (
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="wrench" size={16} />
              Combat Tools & Stat Actions for {selected.name}
            </h3>
            <button type="button" className="lib-btn dnd-btn" onClick={openNewTool}>
              <Icon name="plus" size={14} />
              Add Custom Tool
            </button>
          </div>

          <div style={{ marginBottom: 12 }}>
            <div className="dnd-field-label">Quick Stat Tool Presets (one click to add)</div>
            <div className="dnd-row">
              {STAT_TOOL_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="dnd-icon-btn"
                  onClick={() => void addPresetTool(p)}
                >
                  <Icon name="plus" size={12} />
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {tools.length === 0 ? (
            <p className="dnd-muted">No combat tools configured for this NPC yet.</p>
          ) : (
            <div className="dnd-list">
              {tools.map((t) => (
                <div key={t.id} className={`dnd-item${t.enabled ? '' : ' dnd-item--dim'}`}>
                  <div className="dnd-item__body">
                    <div className="dnd-item__title">
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        aria-label={`Enable ${t.name}`}
                        onChange={() => void toggleTool(t)}
                      />
                      <span>{t.name}</span>
                      <StatusBadge tone="info">{t.kind}</StatusBadge>
                      <StatusBadge tone="neutral">{t.stat}{t.proficient ? ' +PB' : ''}</StatusBadge>
                      {t.damageDice && (
                        <StatusBadge tone="warn">
                          {t.damageDice}{t.addStatToDamage ? ` + ${t.stat}` : ''} {t.damageType}
                        </StatusBadge>
                      )}
                      {t.rangeText && <StatusBadge tone="neutral">{t.rangeText}</StatusBadge>}
                    </div>
                    {t.movementHint && (
                      <div className="dnd-item__desc">Movement hint: {t.movementHint}</div>
                    )}
                    {t.description && <div className="dnd-item__desc">{t.description}</div>}
                  </div>
                  <div className="dnd-row">
                    <button type="button" className="dnd-icon-btn" onClick={() => openEditTool(t)}>
                      <Icon name="edit" size={13} />
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn dnd-icon-btn--danger"
                      onClick={() => void deleteTool(t)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {selected && (
        <div className="dnd-card">
          <div className="dnd-card__head">
            <h3 className="dnd-card__title">
              <Icon name="blocks" size={16} />
              Inventory & Consumables for {selected.name}
            </h3>
            <div className="dnd-row">
              {inventory.some((i) => i.quantity < i.maxQuantity) && (
                <button type="button" className="dnd-icon-btn" onClick={() => void restockInv()}>
                  <Icon name="refresh" size={13} />
                  Restock All
                </button>
              )}
              <button type="button" className="lib-btn dnd-btn" onClick={openNewInv}>
                <Icon name="plus" size={14} />
                Add Item
              </button>
            </div>
          </div>

          {inventory.length === 0 ? (
            <p className="dnd-muted">No inventory items yet. Add potions, bombs, ammo, or consumables to unlock conditional decisions.</p>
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
                      <StatusBadge tone="neutral">{item.kind}</StatusBadge>
                      {item.effectDice && <StatusBadge tone="info">{item.effectDice}</StatusBadge>}
                    </div>
                    {item.notes && <div className="dnd-item__desc">{item.notes}</div>}
                  </div>
                  <div className="dnd-row">
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      disabled={item.quantity <= 0}
                      onClick={() => void adjustInv(item.id, -1)}
                    >
                      -1
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      onClick={() => void adjustInv(item.id, 1)}
                    >
                      +1
                    </button>
                    <button type="button" className="dnd-icon-btn" onClick={() => openEditInv(item)}>
                      <Icon name="edit" size={13} />
                    </button>
                    <button
                      type="button"
                      className="dnd-icon-btn dnd-icon-btn--danger"
                      onClick={() => void deleteInv(item)}
                    >
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Create NPC'}
        width="min(560px, 100%)"
      >
        <div className="dnd-form-grid">
          <div className="dnd-two-col">
            <TextField
              label="Name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
            <TextField
              label="Role"
              value={form.role}
              onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Location"
              value={form.currentLocation}
              onChange={(e) => setForm((f) => ({ ...f, currentLocation: e.target.value }))}
            />
            <TextField
              label="Current Mood"
              value={form.mood}
              onChange={(e) => setForm((f) => ({ ...f, mood: e.target.value }))}
            />
          </div>
          <div>
            <label className="dnd-field-label">Summary</label>
            <textarea
              className="dnd-textarea"
              value={form.summary}
              onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))}
            />
          </div>
          <div>
            <label className="dnd-field-label">Personality</label>
            <textarea
              className="dnd-textarea"
              style={{ minHeight: 62 }}
              value={form.personality}
              onChange={(e) => setForm((f) => ({ ...f, personality: e.target.value }))}
            />
          </div>
          <div>
            <label className="dnd-field-label">Voice Notes</label>
            <textarea
              className="dnd-textarea"
              style={{ minHeight: 62 }}
              value={form.voiceNotes}
              onChange={(e) => setForm((f) => ({ ...f, voiceNotes: e.target.value }))}
            />
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={saveChar}>
              Save NPC
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={toolModalOpen}
        onClose={() => setToolModalOpen(false)}
        title={editingTool ? `Edit ${editingTool.name}` : 'New Combat Tool'}
        width="min(560px, 100%)"
      >
        <div className="dnd-form-grid">
          <TextField
            label="Tool / Attack Name"
            value={toolForm.name}
            placeholder="Oak Cudgel, Heavy Crossbow, Arcane Bolt..."
            onChange={(e) => setToolForm((t) => ({ ...t, name: e.target.value }))}
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Action Kind</label>
              <Select
                ariaLabel="Tool kind"
                width="100%"
                value={toolForm.kind ?? 'melee_attack'}
                onChange={(v) => setToolForm((t) => ({ ...t, kind: v }))}
                options={[
                  { value: 'melee_attack', label: 'Melee Attack' },
                  { value: 'ranged_attack', label: 'Ranged Attack' },
                  { value: 'spell_attack', label: 'Spell Attack' },
                  { value: 'ability_check', label: 'Ability Check' },
                  { value: 'saving_throw', label: 'Saving Throw' },
                  { value: 'utility', label: 'Utility / Movement' },
                ]}
              />
            </div>
            <div>
              <label className="dnd-field-label">Stat</label>
              <Select
                ariaLabel="Tool stat"
                width="100%"
                value={toolForm.stat ?? 'STR'}
                onChange={(v) => setToolForm((t) => ({ ...t, stat: v }))}
                options={[
                  { value: 'STR', label: 'STR' },
                  { value: 'DEX', label: 'DEX' },
                  { value: 'CON', label: 'CON' },
                  { value: 'INT', label: 'INT' },
                  { value: 'WIS', label: 'WIS' },
                  { value: 'CHA', label: 'CHA' },
                ]}
              />
            </div>
          </div>

          <div className="dnd-two-col">
            <TextField
              label="Damage Dice (blank if check)"
              value={toolForm.damageDice ?? ''}
              placeholder="1d8 or 2d6+1d4"
              onChange={(e) => setToolForm((t) => ({ ...t, damageDice: e.target.value }))}
            />
            <TextField
              label="Damage Type"
              value={toolForm.damageType ?? ''}
              placeholder="bludgeoning, piercing, force"
              onChange={(e) => setToolForm((t) => ({ ...t, damageType: e.target.value }))}
            />
          </div>

          <div className="dnd-two-col">
            <TextField
              label="Range"
              value={toolForm.rangeText ?? ''}
              placeholder="5 ft, 100/400 ft"
              onChange={(e) => setToolForm((t) => ({ ...t, rangeText: e.target.value }))}
            />
            <TextField
              label="Extra Attack Bonus"
              type="number"
              value={toolForm.attackBonus ?? 0}
              onChange={(e) => setToolForm((t) => ({ ...t, attackBonus: Number(e.target.value) }))}
            />
          </div>

          <div className="dnd-row">
            <label className="dnd-checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(toolForm.proficient)}
                onChange={(e) => setToolForm((t) => ({ ...t, proficient: e.target.checked }))}
              />
              <span>Add Proficiency Bonus</span>
            </label>
            <label className="dnd-checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(toolForm.addStatToDamage)}
                onChange={(e) => setToolForm((t) => ({ ...t, addStatToDamage: e.target.checked }))}
              />
              <span>Add Stat Modifier to Damage</span>
            </label>
          </div>

          <TextField
            label="Tactical Movement Hint"
            value={toolForm.movementHint ?? ''}
            placeholder="Step behind oak bar for half cover..."
            onChange={(e) => setToolForm((t) => ({ ...t, movementHint: e.target.value }))}
          />
          <div>
            <label className="dnd-field-label">Description for D3 Router</label>
            <textarea
              className="dnd-textarea"
              style={{ minHeight: 62 }}
              value={toolForm.description ?? ''}
              onChange={(e) => setToolForm((t) => ({ ...t, description: e.target.value }))}
            />
          </div>

          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setToolModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={saveTool}>
              Save Tool
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={newNodeModalOpen}
        onClose={() => setNewNodeModalOpen(false)}
        title="New State Node"
      >
        <div className="dnd-form-grid">
          <TextField
            label="Node Name"
            value={newNodeName}
            onChange={(e) => setNewNodeName(e.target.value)}
            placeholder="Secret Deal, Guarded, Hostile..."
          />
          <div>
            <label className="dnd-field-label">Parent Node</label>
            <Select
              ariaLabel="New node parent"
              width="100%"
              value={newNodeParentId}
              onChange={setNewNodeParentId}
              options={[
                { value: '0', label: 'None (top-level)' },
                ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
              ]}
            />
          </div>
          <TextField
            label="Mood Override (optional)"
            value={newNodeMood}
            onChange={(e) => setNewNodeMood(e.target.value)}
            placeholder="Whispering, Suspicious, Hostile..."
          />
          <div>
            <label className="dnd-field-label">State Context / Behavior Instructions</label>
            <textarea
              className="dnd-textarea"
              value={newNodeDesc}
              onChange={(e) => setNewNodeDesc(e.target.value)}
              placeholder="How this NPC behaves while at this node..."
            />
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setNewNodeModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void createNode()}>
              Create Node
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={editDecModalOpen}
        onClose={() => setEditDecModalOpen(false)}
        title="Edit Standing Decision"
      >
        <div className="dnd-form-grid">
          <TextField
            label="Action label"
            value={editDecLabel}
            onChange={(e) => setEditDecLabel(e.target.value)}
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Available in Node</label>
              <Select
                ariaLabel="Edit decision available node"
                width="100%"
                value={editDecNodeId}
                onChange={setEditDecNodeId}
                options={[
                  { value: '0', label: 'Global (Any Node)' },
                  ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                ]}
              />
            </div>
            <div>
              <label className="dnd-field-label">On pick, move to node</label>
              <Select
                ariaLabel="Edit decision target node"
                width="100%"
                value={editDecTargetNodeId}
                onChange={setEditDecTargetNodeId}
                options={[
                  { value: '0', label: 'Stay in current node' },
                  ...nodes.map((n) => ({ value: String(n.id), label: n.isRoot ? `${n.name} (Root)` : n.name })),
                ]}
              />
            </div>
          </div>
          <TextField
            label="When to trigger (for D3 router)"
            value={editDecTriggerWhen}
            onChange={(e) => setEditDecTriggerWhen(e.target.value)}
          />
          <div>
            <label className="dnd-field-label">Action / Behavior</label>
            <textarea
              className="dnd-textarea"
              value={editDecDesc}
              onChange={(e) => setEditDecDesc(e.target.value)}
            />
          </div>
          <TextField
            label="State transition note (optional)"
            value={editDecStateNote}
            onChange={(e) => setEditDecStateNote(e.target.value)}
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Stat / Combat Mechanic</label>
              <Select
                ariaLabel="Edit decision mechanic"
                width="100%"
                value={editDecMechanic}
                onChange={setEditDecMechanic}
                options={MECHANIC_OPTIONS}
              />
            </div>
            <div>
              <label className="dnd-field-label">Linked Stat Tool</label>
              <Select
                ariaLabel="Edit decision tool"
                width="100%"
                value={editDecToolId}
                onChange={setEditDecToolId}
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
                ariaLabel="Edit decision required item"
                width="100%"
                value={editDecReqItemId}
                onChange={(v) => {
                  setEditDecReqItemId(v)
                  if (v === '0') setEditDecConsumeQty(0)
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
              value={editDecMaxHpPct}
              onChange={(e) => setEditDecMaxHpPct(Math.min(100, Math.max(1, Number(e.target.value))))}
            />
          </div>
          {editDecReqItemId !== '0' && (
            <div className="dnd-two-col">
              <TextField
                label="Min Item Qty Required"
                type="number"
                value={editDecMinQty}
                onChange={(e) => setEditDecMinQty(Math.max(1, Number(e.target.value)))}
              />
              <TextField
                label="Consume Qty When Chosen"
                type="number"
                value={editDecConsumeQty}
                onChange={(e) => setEditDecConsumeQty(Math.max(0, Number(e.target.value)))}
              />
            </div>
          )}
          <div className="dnd-two-col">
            <TextField
              label="Category"
              value={editDecCategory}
              onChange={(e) => setEditDecCategory(e.target.value)}
            />
            <TextField
              label="Priority Weight (0.1x - 10x)"
              type="number"
              step="0.1"
              min="0.1"
              max="10"
              value={editDecWeight}
              onChange={(e) => setEditDecWeight(Math.min(10, Math.max(0.1, Number(e.target.value) || 1)))}
            />
          </div>
          <div className="dnd-row">
            <span className="dnd-muted" style={{ fontSize: 12 }}>Weight presets:</span>
            {[0.25, 0.5, 1, 1.5, 2, 3, 5].map((w) => (
              <button
                key={w}
                type="button"
                className="dnd-icon-btn"
                onClick={() => setEditDecWeight(w)}
              >
                {w}x
              </button>
            ))}
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setEditDecModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void saveEditDecision()}>
              Save
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={invModalOpen}
        onClose={() => setInvModalOpen(false)}
        title={editingInv ? 'Edit Inventory Item' : 'Add Inventory Item'}
      >
        <div className="dnd-form-grid">
          <TextField
            label="Item Name"
            value={invForm.name}
            placeholder="Potion of Healing, Smoke Bomb, Arrows..."
            onChange={(e) => setInvForm((f) => ({ ...f, name: e.target.value }))}
          />
          <div className="dnd-two-col">
            <TextField
              label="Current Quantity"
              type="number"
              value={invForm.quantity}
              onChange={(e) => setInvForm((f) => ({ ...f, quantity: Math.max(0, Number(e.target.value)) }))}
            />
            <TextField
              label="Max / Restock Quantity"
              type="number"
              value={invForm.maxQuantity ?? invForm.quantity}
              onChange={(e) => setInvForm((f) => ({ ...f, maxQuantity: Math.max(1, Number(e.target.value)) }))}
            />
          </div>
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Kind</label>
              <Select
                ariaLabel="Inventory item kind"
                width="100%"
                value={invForm.kind ?? 'consumable'}
                onChange={(v) => setInvForm((f) => ({ ...f, kind: v }))}
                options={[
                  { value: 'healing', label: 'Healing' },
                  { value: 'consumable', label: 'Consumable' },
                  { value: 'ammo', label: 'Ammo' },
                  { value: 'gear', label: 'Gear' },
                ]}
              />
            </div>
            <TextField
              label="Effect Dice (optional)"
              value={invForm.effectDice ?? ''}
              placeholder="2d4+2"
              onChange={(e) => setInvForm((f) => ({ ...f, effectDice: e.target.value }))}
            />
          </div>
          <TextField
            label="Notes"
            value={invForm.notes ?? ''}
            placeholder="Restores 2d4+2 HP as an action"
            onChange={(e) => setInvForm((f) => ({ ...f, notes: e.target.value }))}
          />
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setInvModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void saveInv()}>
              Save Item
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
