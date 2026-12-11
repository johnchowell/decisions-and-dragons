import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  downloadText,
  Icon,
  MarkdownEditor,
  Modal,
  SegmentedControl,
  Select,
  StatCard,
  StatCardGrid,
  StatusBadge,
  TextField,
  TreeGraph,
  useConfirm,
  useToast,
  type TreeGraphNode,
  type TreeGraphProps,
} from '@web/library'
import {
  api,
  type CampaignGraphNode,
  type CampaignGraphSnapshot,
  type CampaignScene,
  type Character,
  type LoreEntry,
  type PartyMember,
  type PartyMovementEntry,
} from '../api'

export interface CampaignGraphViewProps {
  characters: Character[]
  onSelectCharacterInDirector: (characterId: number) => void
  onOpenLoreEntry: (loreId: number) => void
}

type ExtraEdge = NonNullable<TreeGraphProps['extraEdges']>[number]

const KIND_OPTIONS = [
  { value: 'event', label: 'Story Event' },
  { value: 'location', label: 'Location / Hub' },
  { value: 'twist', label: 'Plot Twist' },
  { value: 'combat', label: 'Combat Encounter' },
  { value: 'branch', label: 'Branch / Detour' },
  { value: 'milestone', label: 'World Milestone' },
]

const STATUS_OPTIONS = [
  { value: 'planned', label: 'Planned' },
  { value: 'active', label: 'Active (Current)' },
  { value: 'completed', label: 'Completed' },
  { value: 'skipped', label: 'Skipped' },
]

const TRAVEL_OPTIONS = [
  { value: 'ship', label: 'Starship / Cruiser' },
  { value: 'shuttle', label: 'Escape Shuttle / Mini-Ship' },
  { value: 'walk', label: 'On Foot' },
  { value: 'captured', label: 'Captured / Escorted' },
  { value: 'simulation', label: 'Simulation / Vision' },
  { value: 'teleport', label: 'Teleport / Jump Gate' },
  { value: 'other', label: 'Other' },
]

const LORE_CATEGORY_OPTIONS = [
  { value: 'Plot', label: 'Plot' },
  { value: 'Secret', label: 'Secret' },
  { value: 'Location', label: 'Location' },
  { value: 'History', label: 'History' },
  { value: 'Faction', label: 'Faction' },
  { value: 'Items', label: 'Items' },
  { value: 'World', label: 'World' },
  { value: 'Setting', label: 'Setting' },
]

function statusTone(status: string): 'ok' | 'warn' | 'info' | 'danger' | 'neutral' {
  switch (status) {
    case 'active': return 'warn'
    case 'completed': return 'ok'
    case 'skipped': return 'neutral'
    default: return 'info'
  }
}

function graphNodeKind(n: CampaignGraphNode): string {
  if (n.status === 'active') return 'decision'
  if (n.kind === 'twist' || n.kind === 'combat') return 'error'
  if (n.kind === 'location' || n.kind === 'milestone') return 'input'
  if (n.kind === 'branch') return 'trigger'
  return 'default'
}

export function CampaignGraphView({
  characters,
  onSelectCharacterInDirector,
  onOpenLoreEntry,
}: CampaignGraphViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [graph, setGraph] = useState<CampaignGraphSnapshot | null>(null)
  const [allLore, setAllLore] = useState<LoreEntry[]>([])
  const [party, setParty] = useState<PartyMember[]>([])
  const [scenes, setScenes] = useState<CampaignScene[]>([])
  const [loading, setLoading] = useState(true)
  const [seeding, setSeeding] = useState(false)
  const [exporting, setExporting] = useState(false)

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

  // Graph UI controls
  const [selectedNodeId, setSelectedNodeId] = useState<number>(0)
  const [linkMode, setLinkMode] = useState(false)
  const [showMovementTrail, setShowMovementTrail] = useState(true)
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal')
  const [filterMode, setFilterMode] = useState<'all' | 'active_done' | 'planned' | 'twists_combat'>('all')

  // Selected Node Editor state
  const [edTitle, setEdTitle] = useState('')
  const [edKind, setEdKind] = useState('event')
  const [edStatus, setEdStatus] = useState('planned')
  const [edLocation, setEdLocation] = useState('')
  const [edTime, setEdTime] = useState('')
  const [edEdgeLabel, setEdEdgeLabel] = useState('')
  const [edSummary, setEdSummary] = useState('')
  const [edNotesMd, setEdNotesMd] = useState('')
  const [edParentIds, setEdParentIds] = useState<number[]>([])
  const [edLinkedLoreIds, setEdLinkedLoreIds] = useState<number[]>([])
  const [edLinkedCharIds, setEdLinkedCharIds] = useState<number[]>([])
  const [edLinkedSceneId, setEdLinkedSceneId] = useState<number>(0)
  const [savingNode, setSavingNode] = useState(false)
  const [attachLoreId, setAttachLoreId] = useState<string>('')

  // Move Party Modal
  const [moveModalOpen, setMoveModalOpen] = useState(false)
  const [mvToNodeId, setMvToNodeId] = useState<string>('')
  const [mvScope, setMvScope] = useState<'all' | 'subset'>('all')
  const [mvMemberIds, setMvMemberIds] = useState<number[]>([])
  const [mvMethod, setMvMethod] = useState('ship')
  const [mvTime, setMvTime] = useState('')
  const [mvNotes, setMvNotes] = useState('')
  const [mvMarkDone, setMvMarkDone] = useState(true)
  const [mvSyncPins, setMvSyncPins] = useState(true)
  const [mvLogTimeline, setMvLogTimeline] = useState(true)
  const [movingParty, setMovingParty] = useState(false)

  // Quick New Lore Modal (attached directly to selected node)
  const [loreModalOpen, setLoreModalOpen] = useState(false)
  const [newLoreTitle, setNewLoreTitle] = useState('')
  const [newLoreCat, setNewLoreCat] = useState('Plot')
  const [newLoreTags, setNewLoreTags] = useState('')
  const [newLoreContent, setNewLoreContent] = useState('')
  const [newLorePinned, setNewLorePinned] = useState(true)

  const refresh = useCallback(async (preferNodeId?: number) => {
    try {
      const [g, loreList, partyList, sceneList] = await Promise.all([
        api.getCampaignGraph(),
        api.listLore(),
        api.listParty(),
        api.listScenes(),
      ])
      setGraph(g)
      setAllLore(loreList)
      setParty(partyList)
      setScenes(sceneList)
      const nextId = preferNodeId && g.nodes.some((n) => n.id === preferNodeId)
        ? preferNodeId
        : (selectedNodeId && g.nodes.some((n) => n.id === selectedNodeId)
          ? selectedNodeId
          : (g.activeNodeId || g.nodes[0]?.id || 0))
      setSelectedNodeId(nextId)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load campaign graph', 'err')
    } finally {
      setLoading(false)
    }
  }, [selectedNodeId, toast])

  useEffect(() => {
    void refresh()
  }, [])

  const nodes = graph?.nodes ?? []
  const movements = graph?.movements ?? []
  const partyLocations = graph?.partyLocations ?? []
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const loreById = useMemo(() => new Map(allLore.map((l) => [l.id, l])), [allLore])
  const charById = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])
  const partyById = useMemo(() => new Map(party.map((p) => [p.id, p])), [party])

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId],
  )

  // Hydrate editor whenever selected node changes
  useEffect(() => {
    if (!selectedNode) return
    setEdTitle(selectedNode.title)
    setEdKind(selectedNode.kind)
    setEdStatus(selectedNode.status)
    setEdLocation(selectedNode.locationName)
    setEdTime(selectedNode.inGameTime)
    setEdEdgeLabel(selectedNode.edgeLabel)
    setEdSummary(selectedNode.summary)
    setEdNotesMd(selectedNode.notesMarkdown)
    setEdParentIds([...selectedNode.parentIds])
    setEdLinkedLoreIds([...selectedNode.linkedLoreIds])
    setEdLinkedCharIds([...selectedNode.linkedCharacterIds])
    setEdLinkedSceneId(selectedNode.linkedSceneId)
  }, [selectedNode?.id, selectedNode?.updatedUtc])

  // Compute party members sitting on each node
  const partyNamesByNodeId = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const loc of partyLocations) {
      if (loc.currentNodeId > 0) {
        const list = map.get(loc.currentNodeId) ?? []
        list.push(loc.name)
        map.set(loc.currentNodeId, list)
      }
    }
    return map
  }, [partyLocations])

  // Build TreeGraph spanning tree + converging cross-edges + movement trail overlay
  const treeModel = useMemo(() => {
    if (nodes.length === 0) return null

    const primaryParent = new Map<number, number>()
    const childrenByParent = new Map<number, CampaignGraphNode[]>()
    const extraEdges: ExtraEdge[] = []
    const rootNodes: CampaignGraphNode[] = []

    // Deterministic spanning tree: first valid parent (preventing cycles) is tree parent; extra parents become cross edges
    const visitedInOrder = new Set<number>()
    const canReach = (start: number, target: number): boolean => {
      let cur: number | undefined = start
      const seen = new Set<number>()
      while (cur !== undefined && !seen.has(cur)) {
        if (cur === target) return true
        seen.add(cur)
        cur = primaryParent.get(cur)
      }
      return false
    }

    for (const n of nodes) {
      const validParents = n.parentIds.filter((pid) => pid !== n.id && nodeById.has(pid))
      let chosenParent = 0
      for (const pid of validParents) {
        if (!canReach(pid, n.id)) {
          chosenParent = pid
          break
        }
      }
      if (chosenParent > 0) {
        primaryParent.set(n.id, chosenParent)
        const list = childrenByParent.get(chosenParent) ?? []
        list.push(n)
        childrenByParent.set(chosenParent, list)
        for (const pid of validParents) {
          if (pid !== chosenParent) {
            extraEdges.push({
              id: `cross-${pid}-${n.id}`,
              from: `node:${pid}`,
              to: `node:${n.id}`,
              label: n.edgeLabel || 'Converges',
              kind: 'cross',
              lit: n.status === 'active' || n.status === 'completed',
            })
          }
        }
      } else {
        rootNodes.push(n)
      }
      visitedInOrder.add(n.id)
    }

    // Add movement trail edges if two nodes were traveled between without a direct tree edge
    if (showMovementTrail) {
      const seenMv = new Set<string>()
      for (const mv of movements) {
        if (mv.fromNodeId > 0 && mv.toNodeId > 0 && mv.fromNodeId !== mv.toNodeId) {
          if (!nodeById.has(mv.fromNodeId) || !nodeById.has(mv.toNodeId)) continue
          const isDirectTreeEdge = primaryParent.get(mv.toNodeId) === mv.fromNodeId
          const key = `${mv.fromNodeId}->${mv.toNodeId}`
          if (!isDirectTreeEdge && !seenMv.has(key)) {
            seenMv.add(key)
            extraEdges.push({
              id: `mv-${mv.id}`,
              from: `node:${mv.fromNodeId}`,
              to: `node:${mv.toNodeId}`,
              label: `Party (${mv.travelMethod})`,
              kind: 'transition',
              lit: true,
            })
          }
        }
      }
    }

    const buildSubtree = (n: CampaignGraphNode, isRootLevel: boolean): TreeGraphNode => {
      const hereParty = partyNamesByNodeId.get(n.id) ?? []
      const parts: string[] = []
      if (hereParty.length > 0) {
        parts.push(`PARTY: ${hereParty.join(', ')}`)
      } else {
        parts.push(n.status)
      }
      if (n.linkedLoreIds.length > 0) parts.push(`${n.linkedLoreIds.length} lore`)
      if (n.locationName) parts.push(n.locationName.slice(0, 26))

      const kids = (childrenByParent.get(n.id) ?? []).map((c) => buildSubtree(c, false))
      return {
        id: `node:${n.id}`,
        label: n.title,
        kind: graphNodeKind(n),
        sublabel: parts.join(' · '),
        edge: isRootLevel ? (n.inGameTime || undefined) : (n.edgeLabel || n.inGameTime || undefined),
        children: kids.length > 0 ? kids : undefined,
      }
    }

    let root: TreeGraphNode
    if (rootNodes.length === 1) {
      root = buildSubtree(rootNodes[0], true)
    } else {
      root = {
        id: 'campaign-origin',
        label: 'Campaign Lore Threads',
        kind: 'input',
        sublabel: `${nodes.length} events · ${partyLocations.length} PCs`,
        children: rootNodes.map((r) => buildSubtree(r, true)),
      }
    }

    const litIds = new Set<string>()
    if (selectedNodeId > 0) litIds.add(`node:${selectedNodeId}`)
    if (showMovementTrail) {
      for (const mv of movements) {
        if (mv.fromNodeId > 0) litIds.add(`node:${mv.fromNodeId}`)
        if (mv.toNodeId > 0) litIds.add(`node:${mv.toNodeId}`)
      }
    }
    for (const loc of partyLocations) {
      if (loc.currentNodeId > 0) litIds.add(`node:${loc.currentNodeId}`)
    }
    if (graph?.activeNodeId) litIds.add(`node:${graph.activeNodeId}`)

    const dimIds: string[] = []
    for (const n of nodes) {
      let dimmed = n.status === 'skipped'
      if (filterMode === 'active_done' && n.status !== 'active' && n.status !== 'completed') dimmed = true
      if (filterMode === 'planned' && n.status !== 'planned') dimmed = true
      if (filterMode === 'twists_combat' && n.kind !== 'twist' && n.kind !== 'combat') dimmed = true
      if (dimmed) dimIds.push(`node:${n.id}`)
    }

    const activeId = graph?.activeNodeId ? `node:${graph.activeNodeId}` : undefined
    return { root, extraEdges, litIds: Array.from(litIds), dimIds, activeId }
  }, [nodes, movements, partyLocations, partyNamesByNodeId, nodeById, selectedNodeId, showMovementTrail, filterMode, graph?.activeNodeId])

  const unlinkedLore = useMemo(() => {
    const linked = new Set(edLinkedLoreIds)
    return allLore.filter((l) => !linked.has(l.id))
  }, [allLore, edLinkedLoreIds])

  useEffect(() => {
    if (unlinkedLore.length > 0 && !unlinkedLore.some((l) => String(l.id) === attachLoreId)) {
      setAttachLoreId(String(unlinkedLore[0].id))
    } else if (unlinkedLore.length === 0) {
      setAttachLoreId('')
    }
  }, [unlinkedLore, attachLoreId])

  const handleSeedCanonGraph = async () => {
    setSeeding(true)
    try {
      const g = await api.seedCanonCampaignGraph()
      setGraph(g)
      setSelectedNodeId(g.activeNodeId || g.nodes[0]?.id || 0)
      toast(`Campaign event graph seeded with ${g.nodes.length} canon nodes and party trail.`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not seed campaign graph', 'err')
    } finally {
      setSeeding(false)
    }
  }

  const handleGraphNodeClick = async (tn: TreeGraphNode) => {
    if (!tn.id.startsWith('node:')) return
    const clickedId = Number(tn.id.slice(5))
    if (!clickedId) return

    if (linkMode && selectedNodeId > 0 && selectedNodeId !== clickedId) {
      try {
        await api.toggleGraphEdge(selectedNodeId, clickedId)
        setLinkMode(false)
        await refresh(selectedNodeId)
        const srcName = nodeById.get(selectedNodeId)?.title ?? 'Event'
        const dstName = nodeById.get(clickedId)?.title ?? 'Event'
        toast(`Toggled causal link: ${srcName} -> ${dstName}`, 'ok')
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not link event nodes', 'err')
      }
      return
    }

    setSelectedNodeId(clickedId)
  }

  const handleGraphEdgeClick = async (edge: { from: string; to: string; label?: string }) => {
    if (!edge.from.startsWith('node:') || !edge.to.startsWith('node:')) return
    const fromId = Number(edge.from.slice(5))
    const toId = Number(edge.to.slice(5))
    const fromTitle = nodeById.get(fromId)?.title ?? `Node ${fromId}`
    const toTitle = nodeById.get(toId)?.title ?? `Node ${toId}`
    const ok = await confirm({
      title: 'Remove event link',
      message: `Disconnect "${fromTitle}" -> "${toTitle}"?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.toggleGraphEdge(fromId, toId)
      await refresh(selectedNodeId)
      toast('Link removed.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove link', 'err')
    }
  }

  const handleCreateNode = async (parentId?: number) => {
    try {
      const parent = parentId ? nodeById.get(parentId) : null
      const created = await api.createGraphNode({
        title: parent ? `Next after ${parent.title.slice(0, 22)}` : 'New Campaign Event',
        kind: 'event',
        status: 'planned',
        locationName: parent?.locationName ?? '',
        inGameTime: '',
        summary: '',
        notesMarkdown: '### Scene Notes\n> Read-aloud box for the players.\n\n- [ ] Key clue or lore reveal\n- [ ] Skill check DC',
        parentIds: parentId ? [parentId] : [],
        edgeLabel: parentId ? 'Leads to' : '',
        linkedLoreIds: [],
        linkedCharacterIds: parent ? [...parent.linkedCharacterIds] : [],
        linkedSceneId: parent?.linkedSceneId ?? 0,
      })
      await refresh(created.id)
      toast(parent ? `Added branch event under "${parent.title}".` : 'Created new event node.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create event node', 'err')
    }
  }

  const handleSaveNode = async () => {
    if (!selectedNode) return
    if (!edTitle.trim()) {
      toast('Event title is required.', 'err')
      return
    }
    setSavingNode(true)
    try {
      await api.updateGraphNode(selectedNode.id, {
        title: edTitle.trim(),
        kind: edKind,
        status: edStatus,
        locationName: edLocation.trim(),
        inGameTime: edTime.trim(),
        edgeLabel: edEdgeLabel.trim(),
        summary: edSummary.trim(),
        notesMarkdown: edNotesMd,
        parentIds: edParentIds,
        linkedLoreIds: edLinkedLoreIds,
        linkedCharacterIds: edLinkedCharIds,
        linkedSceneId: edLinkedSceneId,
      })
      await refresh(selectedNode.id)
      toast('Campaign event saved.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save event node', 'err')
    } finally {
      setSavingNode(false)
    }
  }

  const handleDeleteNode = async () => {
    if (!selectedNode) return
    const ok = await confirm({
      title: 'Delete campaign event node',
      message: `Delete "${selectedNode.title}" from the event graph?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteGraphNode(selectedNode.id)
      setSelectedNodeId(0)
      await refresh()
      toast('Event node deleted.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete event node', 'err')
    }
  }

  const handleAttachExistingLore = async () => {
    if (!selectedNode || !attachLoreId) return
    const lid = Number(attachLoreId)
    if (!lid || edLinkedLoreIds.includes(lid)) return
    const nextIds = [...edLinkedLoreIds, lid]
    setEdLinkedLoreIds(nextIds)
    try {
      await api.updateGraphNode(selectedNode.id, { title: edTitle || selectedNode.title, linkedLoreIds: nextIds })
      await refresh(selectedNode.id)
      toast('Lore attached to event node.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not attach lore', 'err')
    }
  }

  const handleDetachLore = async (lid: number) => {
    if (!selectedNode) return
    const nextIds = edLinkedLoreIds.filter((id) => id !== lid)
    setEdLinkedLoreIds(nextIds)
    try {
      await api.updateGraphNode(selectedNode.id, { title: edTitle || selectedNode.title, linkedLoreIds: nextIds })
      await refresh(selectedNode.id)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not detach lore', 'err')
    }
  }

  const handleToggleLorePin = async (entry: LoreEntry) => {
    try {
      await api.updateLore(entry.id, {
        characterId: entry.characterId,
        title: entry.title,
        category: entry.category,
        content: entry.content,
        tags: entry.tags,
        pinned: !entry.pinned,
      })
      await refresh(selectedNode?.id)
      toast(!entry.pinned ? `Pinned "${entry.title}" for D3.` : `Unpinned "${entry.title}".`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update lore pin', 'err')
    }
  }

  const handleSyncNodeLore = async (pinned: boolean) => {
    if (!selectedNode) return
    try {
      const res = await api.syncNodeLorePins(selectedNode.id, pinned)
      await refresh(selectedNode.id)
      toast(
        pinned
          ? `Pinned ${res.updatedLoreCount} lore entr${res.updatedLoreCount === 1 ? 'y' : 'ies'} for D3.`
          : `Unpinned ${res.updatedLoreCount} lore entr${res.updatedLoreCount === 1 ? 'y' : 'ies'}.`,
        'ok',
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not sync lore pins', 'err')
    }
  }

  const handleCreateAndAttachLore = async () => {
    if (!selectedNode) return
    if (!newLoreTitle.trim() || !newLoreContent.trim()) {
      toast('Lore title and content are required.', 'err')
      return
    }
    try {
      const created = await api.createLore({
        characterId: 0,
        title: newLoreTitle.trim(),
        category: newLoreCat,
        content: newLoreContent.trim(),
        tags: newLoreTags.trim(),
        pinned: newLorePinned,
      })
      const nextIds = [...edLinkedLoreIds, created.id]
      await api.updateGraphNode(selectedNode.id, { title: edTitle || selectedNode.title, linkedLoreIds: nextIds })
      setLoreModalOpen(false)
      setNewLoreTitle('')
      setNewLoreTags('')
      setNewLoreContent('')
      await refresh(selectedNode.id)
      toast(`Created and linked lore "${created.title}".`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create lore entry', 'err')
    }
  }

  const openMovePartyModal = (destNodeId?: number) => {
    const target = destNodeId ?? selectedNode?.id ?? nodes[0]?.id ?? 0
    const dest = nodeById.get(target)
    setMvToNodeId(target ? String(target) : '')
    setMvScope('all')
    setMvMemberIds(party.filter((p) => p.active).map((p) => p.id))
    setMvMethod('ship')
    setMvTime(dest?.inGameTime ?? '')
    setMvNotes('')
    setMvMarkDone(true)
    setMvSyncPins(true)
    setMvLogTimeline(true)
    setMoveModalOpen(true)
  }

  const handleConfirmMoveParty = async () => {
    const destId = Number(mvToNodeId)
    if (!destId) {
      toast('Select a destination event node.', 'err')
      return
    }
    if (mvScope === 'subset' && mvMemberIds.length === 0) {
      toast('Select at least one party member to move.', 'err')
      return
    }
    setMovingParty(true)
    try {
      const res = await api.moveParty({
        toNodeId: destId,
        partyMemberIds: mvScope === 'subset' ? mvMemberIds : [],
        inGameTime: mvTime.trim() || undefined,
        travelMethod: mvMethod,
        notes: mvNotes.trim() || undefined,
        markPreviousCompleted: mvMarkDone,
        syncLorePins: mvSyncPins,
        logToTimeline: mvLogTimeline,
      })
      setMoveModalOpen(false)
      await refresh(destId)
      toast(
        `Party moved to "${res.movement.toNodeTitle}"` + (res.pinnedLoreCount > 0 ? ` (${res.pinnedLoreCount} lore pinned).` : '.'),
        'ok',
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not move party', 'err')
    } finally {
      setMovingParty(false)
    }
  }

  const handleDeleteMovement = async (mv: PartyMovementEntry) => {
    try {
      await api.deletePartyMovement(mv.id)
      await refresh(selectedNode?.id)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete movement record', 'err')
    }
  }

  const insertWritingTemplate = () => {
    const tpl = [
      '### Read-Aloud Scene Box',
      '> Describe what the players immediately see, hear, and sense.',
      '',
      '### Skill Checks & Clues',
      '- **Perception / Investigation (DC 14)**: Hidden clue or detail.',
      '- **Insight (DC 15)**: NPC motive or secret tension.',
      '',
      '### DM Checklist',
      '- [ ] Key lore reveal delivered',
      '- [ ] Branch outcome recorded',
    ].join('\n')
    setEdNotesMd((prev) => (prev.trim() ? `${prev.trim()}\n\n${tpl}` : tpl))
  }

  const toggleParentId = (pid: number) => {
    setEdParentIds((prev) => (prev.includes(pid) ? prev.filter((x) => x !== pid) : [...prev, pid]))
  }

  const toggleLinkedChar = (cid: number) => {
    setEdLinkedCharIds((prev) => (prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]))
  }

  const distinctPartyNodeIds = new Set(partyLocations.map((l) => l.currentNodeId).filter((id) => id > 0))
  const partySplit = distinctPartyNodeIds.size > 1
  const completedCount = nodes.filter((n) => n.status === 'completed').length
  const totalLinkedLore = new Set(nodes.flatMap((n) => n.linkedLoreIds)).size

  if (loading) {
    return (
      <div className="dnd-page">
        <div className="dnd-card">
          <p className="dnd-muted">Loading campaign graph and writer...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="dnd-page">
      {/* Full-Width Interactive Campaign Event Graph Card */}
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h2 className="dnd-card__title" style={{ fontSize: 16 }}>
            <Icon name="map" size={17} />
            Interactive Campaign Event Graph &amp; Party Movement
          </h2>
          <div className="dnd-row" style={{ flexWrap: 'wrap' }}>
            {nodes.length === 0 && (
              <button
                type="button"
                className="lib-btn lib-btn--primary"
                disabled={seeding}
                onClick={() => void handleSeedCanonGraph()}
              >
                <Icon name="sparkle" size={14} />
                {seeding ? 'Building graph...' : 'Build Graph From Canon Lore'}
              </button>
            )}
            <button
              type="button"
              className="lib-btn dnd-btn"
              disabled={exporting}
              onClick={() => void handleExportLoreJson()}
            >
              <Icon name="download" size={14} />
              {exporting ? 'Exporting...' : 'Export Lore JSON'}
            </button>
            <button type="button" className="lib-btn dnd-btn" onClick={() => void handleCreateNode()}>
              <Icon name="plus" size={14} />
              New Event
            </button>
            {selectedNode && (
              <>
                <button
                  type="button"
                  className="lib-btn dnd-btn"
                  onClick={() => void handleCreateNode(selectedNode.id)}
                >
                  <Icon name="chevronRight" size={14} />
                  Add Branch
                </button>
                <button
                  type="button"
                  className={linkMode ? 'lib-btn lib-btn--primary' : 'lib-btn dnd-btn'}
                  onClick={() => setLinkMode((v) => !v)}
                >
                  <Icon name="link" size={14} />
                  {linkMode ? 'Click Target Node to Link...' : 'Link From Selected'}
                </button>
                <button
                  type="button"
                  className="lib-btn lib-btn--primary"
                  onClick={() => openMovePartyModal(selectedNode.id)}
                >
                  <Icon name="mapPin" size={14} />
                  Move Party Here
                </button>
              </>
            )}
          </div>
        </div>

        <div className="dnd-row dnd-row--between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <SegmentedControl<'all' | 'active_done' | 'planned' | 'twists_combat'>
            ariaLabel="Filter campaign graph nodes"
            label="Show:"
            value={filterMode}
            onChange={setFilterMode}
            options={[
              { value: 'all', label: `All (${nodes.length})` },
              { value: 'active_done', label: 'Traveled' },
              { value: 'planned', label: 'Planned' },
              { value: 'twists_combat', label: 'Twists & Combat' },
            ]}
          />
          <div className="dnd-row" style={{ flexWrap: 'wrap' }}>
            <label className="dnd-checkbox-row">
              <input
                type="checkbox"
                checked={showMovementTrail}
                onChange={(e) => setShowMovementTrail(e.target.checked)}
              />
              <span>Highlight party trail</span>
            </label>
            <SegmentedControl<'horizontal' | 'vertical'>
              ariaLabel="Graph orientation"
              value={orientation}
              onChange={setOrientation}
              options={[
                { value: 'horizontal', label: 'Left to Right' },
                { value: 'vertical', label: 'Top to Bottom' },
              ]}
            />
          </div>
        </div>

        {linkMode && selectedNode && (
          <div
            style={{
              marginBottom: 10,
              padding: '8px 12px',
              borderRadius: 6,
              background: 'rgba(217, 155, 56, 0.14)',
              border: '1px solid var(--lib-accent)',
              fontSize: 13,
            }}
          >
            Link mode active: click any other node on the graph to connect or disconnect <strong>{selectedNode.title}</strong> to it. Click any edge directly to unlink.
          </div>
        )}

        {!treeModel ? (
          <div className="dnd-item">
            <div className="dnd-item__body">
              <div className="dnd-item__title">No campaign event nodes yet</div>
              <div className="dnd-item__desc">
                Click Build Graph From Canon Lore above to generate an interactive story graph from your Strahd, Shran, Simulation, Bruce&apos;s Ship, and Final Frontier lore—or click New Event to start from scratch.
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              border: '1px solid var(--lib-line-soft)',
              borderRadius: 8,
              background: 'var(--lib-input-bg)',
              overflowX: 'auto',
              padding: '10px 6px',
              marginBottom: 14,
            }}
          >
            <TreeGraph
              root={treeModel.root}
              extraEdges={treeModel.extraEdges}
              litIds={treeModel.litIds}
              activeId={treeModel.activeId}
              dimIds={treeModel.dimIds}
              orientation={orientation}
              autoLayout
              margin={44}
              levelGap={74}
              leafGap={44}
              onNodeClick={(n) => void handleGraphNodeClick(n)}
              onEdgeClick={(e) => void handleGraphEdgeClick(e)}
              ariaLabel="Interactive campaign event graph"
            />
          </div>
        )}

        <StatCardGrid>
          <StatCard label="Completed / Total Events" value={`${completedCount} / ${nodes.length}`} />
          <StatCard
            label={partySplit ? 'Party Status (Split)' : 'Current Party Node'}
            value={
              partySplit
                ? `${distinctPartyNodeIds.size} Locations`
                : (nodeById.get(graph?.activeNodeId ?? 0)?.title || 'Unplaced')
            }
          />
          <StatCard label="Tracked Movement Hops" value={String(movements.length)} />
          <StatCard label="Lore Linked to Graph" value={`${totalLinkedLore} / ${allLore.length}`} />
        </StatCardGrid>
      </div>

      {/* Main Two-Column Campaign Writer & Lore / Movement Control */}
      <div className="dnd-director-grid">
        {/* Left Column: Campaign Writing Desk */}
        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="markdown" size={16} />
                {selectedNode ? `Campaign Writer: ${selectedNode.title}` : 'Campaign Writer'}
              </h3>
              {selectedNode && (
                <div className="dnd-row">
                  <StatusBadge tone={statusTone(selectedNode.status)}>{selectedNode.status}</StatusBadge>
                  <button
                    type="button"
                    className="dnd-icon-btn dnd-icon-btn--danger"
                    title="Delete selected event node"
                    onClick={() => void handleDeleteNode()}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              )}
            </div>

            {!selectedNode ? (
              <p className="dnd-muted" style={{ margin: 0 }}>
                Select a node on the event graph above to write campaign notes, branch outcomes, or attach canon lore.
              </p>
            ) : (
              <div className="dnd-form-grid">
                <TextField
                  label="Event / Location Title"
                  value={edTitle}
                  onChange={(e) => setEdTitle(e.target.value)}
                />

                <div className="dnd-two-col">
                  <div>
                    <label className="dnd-field-label">Node Kind</label>
                    <Select
                      ariaLabel="Node kind"
                      width="100%"
                      value={edKind}
                      onChange={setEdKind}
                      options={KIND_OPTIONS}
                    />
                  </div>
                  <div>
                    <label className="dnd-field-label">Status</label>
                    <Select
                      ariaLabel="Node status"
                      width="100%"
                      value={edStatus}
                      onChange={setEdStatus}
                      options={STATUS_OPTIONS}
                    />
                  </div>
                </div>

                <div className="dnd-two-col">
                  <TextField
                    label="Location Name"
                    value={edLocation}
                    onChange={(e) => setEdLocation(e.target.value)}
                    placeholder="Bruce's Ship — Containment Lab"
                  />
                  <TextField
                    label="In-Game Time / Chapter"
                    value={edTime}
                    onChange={(e) => setEdTime(e.target.value)}
                    placeholder="Act IV · Present Session"
                  />
                </div>

                <div className="dnd-two-col">
                  <TextField
                    label="Incoming Edge Label (on graph)"
                    value={edEdgeLabel}
                    onChange={(e) => setEdEdgeLabel(e.target.value)}
                    placeholder="Captured, Mini-Ship Escape..."
                  />
                  <div>
                    <label className="dnd-field-label">Linked Campaign Scene</label>
                    <Select
                      ariaLabel="Linked campaign scene"
                      width="100%"
                      value={String(edLinkedSceneId)}
                      onChange={(v) => setEdLinkedSceneId(Number(v))}
                      options={[
                        { value: '0', label: 'None' },
                        ...scenes.map((s) => ({ value: String(s.id), label: s.title })),
                      ]}
                    />
                  </div>
                </div>

                <TextField
                  label="One-Line Summary"
                  value={edSummary}
                  onChange={(e) => setEdSummary(e.target.value)}
                  placeholder="Concise summary of what happens at this event..."
                />

                {/* Causal Parent Connections */}
                {nodes.length > 1 && (
                  <div>
                    <label className="dnd-field-label">Preceding Events (Parents in Event Graph)</label>
                    <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 5 }}>
                      {nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => {
                          const on = edParentIds.includes(n.id)
                          return (
                            <button
                              key={n.id}
                              type="button"
                              className="dnd-icon-btn"
                              onClick={() => toggleParentId(n.id)}
                              style={{
                                fontSize: 11.5,
                                padding: '3px 8px',
                                borderColor: on ? 'var(--lib-accent)' : undefined,
                                background: on ? 'var(--lib-accent-tint)' : undefined,
                              }}
                            >
                              {on ? '✓ ' : '+ '}{n.title}
                            </button>
                          )
                        })}
                    </div>
                  </div>
                )}

                {/* Rich Markdown Campaign Notes */}
                <div>
                  <div className="dnd-row dnd-row--between" style={{ marginBottom: 6 }}>
                    <label className="dnd-field-label" style={{ margin: 0 }}>
                      Campaign Notes, Read-Aloud Boxes &amp; DM Secrets (Markdown)
                    </label>
                    <button
                      type="button"
                      className="dnd-icon-btn"
                      style={{ fontSize: 11 }}
                      onClick={insertWritingTemplate}
                    >
                      <Icon name="plus" size={12} />
                      Insert Scene Template
                    </button>
                  </div>
                  <MarkdownEditor
                    value={edNotesMd}
                    onChange={setEdNotesMd}
                    defaultMode="rich"
                    placeholder="Write read-aloud quotes (>), DC checks, branching outcomes, and DM secrets..."
                  />
                </div>

                <div className="dnd-row dnd-row--between">
                  <button
                    type="button"
                    className="lib-btn dnd-btn"
                    onClick={() => openMovePartyModal(selectedNode.id)}
                  >
                    <Icon name="mapPin" size={14} />
                    Move Party Here
                  </button>
                  <button
                    type="button"
                    className="lib-btn lib-btn--primary"
                    disabled={savingNode}
                    onClick={() => void handleSaveNode()}
                  >
                    <Icon name="save" size={14} />
                    {savingNode ? 'Saving...' : 'Save Campaign Event'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Lore Control & Party Movement Tracker */}
        <div className="dnd-col">
          {/* Lore Control Card */}
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="layers" size={16} />
                Lore Control for This Event
              </h3>
              {selectedNode && (
                <div className="dnd-row">
                  <button
                    type="button"
                    className="dnd-icon-btn"
                    title="Pin all lore linked to this event for D3"
                    onClick={() => void handleSyncNodeLore(true)}
                  >
                    <Icon name="starFill" size={13} />
                    Pin All
                  </button>
                  <button
                    type="button"
                    className="dnd-icon-btn"
                    title="Unpin all lore linked to this event"
                    onClick={() => void handleSyncNodeLore(false)}
                  >
                    <Icon name="star" size={13} />
                    Unpin All
                  </button>
                  <button
                    type="button"
                    className="lib-btn dnd-btn"
                    onClick={() => setLoreModalOpen(true)}
                  >
                    <Icon name="plus" size={13} />
                    New Lore
                  </button>
                </div>
              )}
            </div>

            {!selectedNode ? (
              <p className="dnd-muted" style={{ margin: 0 }}>Select an event node to control its linked lore.</p>
            ) : (
              <>
                {unlinkedLore.length > 0 && (
                  <div className="dnd-row" style={{ marginBottom: 10 }}>
                    <Select
                      ariaLabel="Attach existing lore entry"
                      width="100%"
                      value={attachLoreId}
                      onChange={setAttachLoreId}
                      options={unlinkedLore.map((l) => ({
                        value: String(l.id),
                        label: `[${l.category}] ${l.title}`,
                      }))}
                    />
                    <button
                      type="button"
                      className="lib-btn dnd-btn"
                      onClick={() => void handleAttachExistingLore()}
                    >
                      Attach
                    </button>
                  </div>
                )}

                {edLinkedLoreIds.length === 0 ? (
                  <p className="dnd-muted" style={{ margin: '0 0 12px' }}>
                    No lore entries linked to this event yet. Attach existing canon lore or write a new entry above.
                  </p>
                ) : (
                  <div className="dnd-list" style={{ marginBottom: 12 }}>
                    {edLinkedLoreIds.map((lid) => {
                      const entry = loreById.get(lid)
                      if (!entry) return null
                      return (
                        <div key={lid} className="dnd-item">
                          <div className="dnd-item__body">
                            <div className="dnd-item__title">
                              <span>{entry.title}</span>
                              <StatusBadge tone="info">{entry.category}</StatusBadge>
                              {entry.pinned && <StatusBadge tone="warn">Pinned for D3</StatusBadge>}
                            </div>
                            <div className="dnd-item__desc">
                              {entry.content.slice(0, 130)}{entry.content.length > 130 ? '...' : ''}
                            </div>
                          </div>
                          <div className="dnd-row">
                            <button
                              type="button"
                              className="dnd-icon-btn"
                              title={entry.pinned ? 'Unpin lore' : 'Pin lore for D3'}
                              onClick={() => void handleToggleLorePin(entry)}
                            >
                              <Icon name={entry.pinned ? 'starFill' : 'star'} size={13} />
                            </button>
                            <button
                              type="button"
                              className="dnd-icon-btn"
                              title="Open in Lore Tracker"
                              onClick={() => onOpenLoreEntry(entry.id)}
                            >
                              <Icon name="layers" size={13} />
                            </button>
                            <button
                              type="button"
                              className="dnd-icon-btn dnd-icon-btn--danger"
                              title="Detach lore from event"
                              onClick={() => void handleDetachLore(entry.id)}
                            >
                              <Icon name="x" size={13} />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Linked NPCs at this node */}
                <div style={{ borderTop: '1px solid var(--lib-line-soft)', paddingTop: 10 }}>
                  <div className="dnd-field-label" style={{ marginBottom: 6 }}>
                    NPCs Involved at This Event
                  </div>
                  <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 5 }}>
                    {characters.map((ch) => {
                      const on = edLinkedCharIds.includes(ch.id)
                      return (
                        <div key={ch.id} className="dnd-row" style={{ gap: 2 }}>
                          <button
                            type="button"
                            className="dnd-icon-btn"
                            onClick={() => toggleLinkedChar(ch.id)}
                            style={{
                              fontSize: 12,
                              padding: '3px 8px',
                              borderColor: on ? 'var(--lib-accent)' : undefined,
                              background: on ? 'var(--lib-accent-tint)' : undefined,
                            }}
                          >
                            {on ? '✓ ' : '+ '}{ch.name}
                          </button>
                          {on && (
                            <button
                              type="button"
                              className="dnd-icon-btn"
                              title={`Open ${ch.name} in NPC Director`}
                              onClick={() => onSelectCharacterInDirector(ch.id)}
                            >
                              <Icon name="compass" size={12} />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Party Location & Movement Tracker Card */}
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="mapPin" size={16} />
                Party Position &amp; Movement Trail
              </h3>
              <button
                type="button"
                className="lib-btn dnd-btn"
                disabled={nodes.length === 0}
                onClick={() => openMovePartyModal()}
              >
                <Icon name="move" size={13} />
                Move / Split Party
              </button>
            </div>

            {partyLocations.length === 0 ? (
              <p className="dnd-muted" style={{ marginTop: 0 }}>
                No active party members found. Add your players in the Timeline tab to track their movement here.
              </p>
            ) : (
              <div className="dnd-list" style={{ marginBottom: 12 }}>
                {partyLocations.map((loc) => (
                  <div key={loc.partyMemberId} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{loc.name}</span>
                        <StatusBadge tone="info">{loc.classRole}</StatusBadge>
                      </div>
                      <div className="dnd-item__desc">
                        At: <strong>{loc.currentNodeTitle || 'Unplaced'}</strong>
                        {loc.currentLocation ? ` · ${loc.currentLocation}` : ''}
                      </div>
                    </div>
                    {loc.currentNodeId > 0 && (
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        title="Jump to this node on the graph"
                        onClick={() => setSelectedNodeId(loc.currentNodeId)}
                      >
                        <Icon name="mapPin" size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--lib-line-soft)', paddingTop: 10 }}>
              <div className="dnd-field-label" style={{ marginBottom: 6 }}>
                Movement History ({movements.length})
              </div>
              {movements.length === 0 ? (
                <p className="dnd-muted" style={{ margin: 0, fontSize: 12.5 }}>
                  No movement hops recorded yet. Click Move Party Here on any event node to log travel and sync lore pins.
                </p>
              ) : (
                <div className="dnd-list">
                  {movements.map((mv) => {
                    const who = mv.partyMemberIds.length === 0
                      ? 'Whole Party'
                      : mv.partyMemberIds.map((id) => partyById.get(id)?.name ?? `PC ${id}`).join(', ')
                    return (
                      <div key={mv.id} className="dnd-item">
                        <div className="dnd-item__body">
                          <div className="dnd-item__title" style={{ flexWrap: 'wrap' }}>
                            <span>
                              {mv.fromNodeTitle ? `${mv.fromNodeTitle} → ` : ''}
                              <strong>{mv.toNodeTitle}</strong>
                            </span>
                            <StatusBadge tone="warn">{mv.travelMethod}</StatusBadge>
                            <StatusBadge tone="neutral">{who}</StatusBadge>
                            {mv.inGameTime && <span className="dnd-muted dnd-mono" style={{ fontSize: 11 }}>{mv.inGameTime}</span>}
                          </div>
                          {mv.notes && <div className="dnd-item__desc">{mv.notes}</div>}
                        </div>
                        <button
                          type="button"
                          className="dnd-icon-btn dnd-icon-btn--danger"
                          title="Delete movement record"
                          onClick={() => void handleDeleteMovement(mv)}
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Move / Split Party Modal */}
      <Modal
        open={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title="Move Party Across Campaign Graph"
      >
        <div className="dnd-form-grid">
          <div>
            <label className="dnd-field-label">Destination Event / Location</label>
            <Select
              ariaLabel="Destination event node"
              width="100%"
              value={mvToNodeId}
              onChange={(v) => {
                setMvToNodeId(v)
                const n = nodeById.get(Number(v))
                if (n?.inGameTime) setMvTime(n.inGameTime)
              }}
              options={nodes.map((n) => ({
                value: String(n.id),
                label: n.locationName ? `${n.title} (${n.locationName})` : n.title,
              }))}
            />
          </div>

          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Who Is Moving</label>
              <SegmentedControl<'all' | 'subset'>
                ariaLabel="Party move scope"
                value={mvScope}
                onChange={setMvScope}
                options={[
                  { value: 'all', label: 'Whole Party' },
                  { value: 'subset', label: 'Split Party' },
                ]}
              />
            </div>
            <div>
              <label className="dnd-field-label">Travel Method</label>
              <Select
                ariaLabel="Travel method"
                width="100%"
                value={mvMethod}
                onChange={setMvMethod}
                options={TRAVEL_OPTIONS}
              />
            </div>
          </div>

          {mvScope === 'subset' && party.length > 0 && (
            <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {party.map((pm) => (
                <label key={pm.id} className="dnd-checkbox-row">
                  <input
                    type="checkbox"
                    checked={mvMemberIds.includes(pm.id)}
                    onChange={() =>
                      setMvMemberIds((prev) =>
                        prev.includes(pm.id) ? prev.filter((x) => x !== pm.id) : [...prev, pm.id],
                      )
                    }
                  />
                  <span>{pm.name}</span>
                </label>
              ))}
            </div>
          )}

          <TextField
            label="In-Game Time (optional)"
            value={mvTime}
            onChange={(e) => setMvTime(e.target.value)}
            placeholder="Act IV · Session 12"
          />

          <div>
            <label className="dnd-field-label">Movement Notes (how they got there)</label>
            <textarea
              className="dnd-textarea"
              value={mvNotes}
              onChange={(e) => setMvNotes(e.target.value)}
              placeholder="Escaped in Bart's mini-ship, captured by Outlands droids, jumped via wormhole..."
            />
          </div>

          <div className="dnd-form-grid" style={{ gap: 6 }}>
            <label className="dnd-checkbox-row">
              <input type="checkbox" checked={mvMarkDone} onChange={(e) => setMvMarkDone(e.target.checked)} />
              <span>Mark previous active event node as completed</span>
            </label>
            <label className="dnd-checkbox-row">
              <input type="checkbox" checked={mvSyncPins} onChange={(e) => setMvSyncPins(e.target.checked)} />
              <span>Auto-pin destination&apos;s linked lore entries for D3</span>
            </label>
            <label className="dnd-checkbox-row">
              <input type="checkbox" checked={mvLogTimeline} onChange={(e) => setMvLogTimeline(e.target.checked)} />
              <span>Log arrival event to active Campaign Timeline</span>
            </label>
          </div>

          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setMoveModalOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="lib-btn lib-btn--primary"
              disabled={movingParty}
              onClick={() => void handleConfirmMoveParty()}
            >
              <Icon name="mapPin" size={14} />
              {movingParty ? 'Moving...' : 'Confirm Movement'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Quick Create & Attach Lore Modal */}
      <Modal
        open={loreModalOpen}
        onClose={() => setLoreModalOpen(false)}
        title={`New Lore Entry for "${selectedNode?.title ?? ''}"`}
      >
        <div className="dnd-form-grid">
          <TextField
            label="Lore Title"
            value={newLoreTitle}
            onChange={(e) => setNewLoreTitle(e.target.value)}
            placeholder="Secret Containment Override Code"
          />
          <div className="dnd-two-col">
            <div>
              <label className="dnd-field-label">Category</label>
              <Select
                ariaLabel="Lore category"
                width="100%"
                value={newLoreCat}
                onChange={setNewLoreCat}
                options={LORE_CATEGORY_OPTIONS}
              />
            </div>
            <TextField
              label="Tags (comma-separated)"
              value={newLoreTags}
              onChange={(e) => setNewLoreTags(e.target.value)}
              placeholder="Bruce, Ship, Secret"
            />
          </div>
          <div>
            <label className="dnd-field-label">Canon Lore Text</label>
            <textarea
              className="dnd-textarea"
              value={newLoreContent}
              onChange={(e) => setNewLoreContent(e.target.value)}
              placeholder="Enter canonical lore facts that D3 should remember when the party reaches this event..."
            />
          </div>
          <label className="dnd-checkbox-row">
            <input type="checkbox" checked={newLorePinned} onChange={(e) => setNewLorePinned(e.target.checked)} />
            <span>Pin immediately for D3 context</span>
          </label>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setLoreModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void handleCreateAndAttachLore()}>
              Save &amp; Link Lore
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
