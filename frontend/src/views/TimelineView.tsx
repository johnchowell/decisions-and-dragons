import { useCallback, useEffect, useMemo, useState } from 'react'
import {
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
  type CampaignScene,
  type CampaignTimelineEvent,
  type CampaignTimelineStepResponse,
  type Character,
  type CharacterTreeState,
  type DecisionNode,
  type NpcStatBlock,
  type PartyMember,
  type SceneInitiativeEntry,
} from '../api'

export interface TimelineViewProps {
  characters: Character[]
  onSelectCharacterInDirector: (characterId: number) => void
  onRefreshCharacterData: () => Promise<void>
}

interface NpcQuickSnapshot {
  stat: NpcStatBlock | null
  activeNodeId: number
  activeNodeName: string
  nodes: DecisionNode[]
  mood: string
}

const CONDITION_OPTIONS = ['prone', 'restrained', 'disarmed', 'silenced', 'incapacitated'] as const

const SCENE_PRESETS: { label: string; kind: string; combat: boolean; text: string }[] = [
  {
    label: 'Passive: Bargain / Haggle',
    kind: 'narration',
    combat: false,
    text: 'Thornwick offers 2 copper instead of the posted price and asks for a discount.',
  },
  {
    label: 'Passive: Lore Investigation',
    kind: 'narration',
    combat: false,
    text: 'Kaelen spreads an encrypted Dextra-04 schematic and asks for a technical and lore analysis.',
  },
  {
    label: 'Passive: Interrogate / Probe Secret',
    kind: 'narration',
    combat: false,
    text: 'Sister Mirelle asks direct questions about hidden motives, Strahd, and the anonymous patron.',
  },
  {
    label: 'Combat: Armed Ambush',
    kind: 'combat',
    combat: true,
    text: 'Hostile armed raiders and security drones burst into the area with weapons drawn and charge the group!',
  },
  {
    label: 'Combat: Restrain & Disarm',
    kind: 'combat',
    combat: true,
    text: 'Heavy drones clamp iron straps across the target and knock their weapon away across the floor!',
  },
  {
    label: 'Combat: Knock Prone',
    kind: 'combat',
    combat: true,
    text: 'A kinetic shockwave sweeps legs out from under the target and slams them flat onto the floor!',
  },
  {
    label: 'Aftermath: Threat Leaves',
    kind: 'narration',
    combat: false,
    text: 'The hostile threat has left, the room is secure, and everyone lowers their weapons peacefully.',
  },
]

const EVENT_KIND_OPTIONS = [
  { value: 'narration', label: 'Scene Beat / Narration' },
  { value: 'combat', label: 'Combat Beat' },
  { value: 'world_event', label: 'World Event / Milestone' },
  { value: 'dm_note', label: 'DM Note / Ruling' },
]

function kindBadge(kind: string): { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' } {
  switch (kind) {
    case 'npc_enter': return { label: 'Entered', tone: 'ok' }
    case 'npc_leave': return { label: 'Left', tone: 'neutral' }
    case 'npc_action': return { label: 'NPC Action', tone: 'info' }
    case 'combat': return { label: 'Combat', tone: 'danger' }
    case 'world_event': return { label: 'World Event', tone: 'warn' }
    case 'dm_note': return { label: 'DM Note', tone: 'warn' }
    default: return { label: 'Scene Beat', tone: 'neutral' }
  }
}

export function TimelineView({
  characters,
  onSelectCharacterInDirector,
  onRefreshCharacterData,
}: TimelineViewProps) {
  const toast = useToast()
  const confirm = useConfirm()

  const [scenes, setScenes] = useState<CampaignScene[]>([])
  const [selectedSceneId, setSelectedSceneId] = useState<number>(0)
  const [events, setEvents] = useState<CampaignTimelineEvent[]>([])
  const [snapshots, setSnapshots] = useState<Record<number, NpcQuickSnapshot>>({})
  const [party, setParty] = useState<PartyMember[]>([])
  const [loading, setLoading] = useState(true)

  // Combat Initiative & Round Tracker
  const [initiativeOrder, setInitiativeOrder] = useState<SceneInitiativeEntry[]>([])
  const [initiativeRound, setInitiativeRound] = useState<number>(1)
  const [initiativeTurnIdx, setInitiativeTurnIdx] = useState<number>(0)
  const [rollingInit, setRollingInit] = useState(false)

  // Party Member Modal
  const [partyModalOpen, setPartyModalOpen] = useState(false)
  const [editingParty, setEditingParty] = useState<PartyMember | null>(null)
  const [pmName, setPmName] = useState('')
  const [pmClass, setPmClass] = useState('')
  const [pmRace, setPmRace] = useState('')
  const [pmAc, setPmAc] = useState(15)
  const [pmMaxHp, setPmMaxHp] = useState(36)
  const [pmDexMod, setPmDexMod] = useState(2)
  const [pmNotes, setPmNotes] = useState('')

  // Add NPC to scene state
  const [addNpcId, setAddNpcId] = useState<string>('')
  const [membershipNote, setMembershipNote] = useState('')

  // Run scene beat / manual event form
  const [inGameTime, setInGameTime] = useState('')
  const [eventKind, setEventKind] = useState('narration')
  const [eventTitle, setEventTitle] = useState('')
  const [eventText, setEventText] = useState('')
  const [pinEvent, setPinEvent] = useState(false)
  const [respondMode, setRespondMode] = useState<'auto' | 'all' | 'selected'>('auto')
  const [selectedResponderIds, setSelectedResponderIds] = useState<number[]>([])
  const [maxResponders, setMaxResponders] = useState<number>(3)
  const [combatMode, setCombatMode] = useState(false)
  const [runningStep, setRunningStep] = useState(false)
  const [latestStep, setLatestStep] = useState<CampaignTimelineStepResponse | null>(null)

  // Timeline filter
  const [timelineFilter, setTimelineFilter] = useState<'scene' | 'all' | 'pinned'>('scene')

  // Scene create/edit modal
  const [sceneModalOpen, setSceneModalOpen] = useState(false)
  const [editingScene, setEditingScene] = useState<CampaignScene | null>(null)
  const [sceneTitle, setSceneTitle] = useState('')
  const [sceneLocation, setSceneLocation] = useState('')
  const [sceneSummary, setSceneSummary] = useState('')
  const [sceneStatus, setSceneStatus] = useState('active')

  // Event edit modal
  const [eventModalOpen, setEventModalOpen] = useState(false)
  const [editingEvent, setEditingEvent] = useState<CampaignTimelineEvent | null>(null)
  const [editEvTime, setEditEvTime] = useState('')
  const [editEvKind, setEditEvKind] = useState('narration')
  const [editEvTitle, setEditEvTitle] = useState('')
  const [editEvDesc, setEditEvDesc] = useState('')
  const [editEvPinned, setEditEvPinned] = useState(false)

  const charById = useMemo(() => new Map(characters.map((c) => [c.id, c])), [characters])

  const loadSnapshots = useCallback(async (npcIds: number[]) => {
    const entries = await Promise.all(
      npcIds.map(async (cid) => {
        try {
          const [stat, nodes, ts] = await Promise.all([
            api.getStatBlock(cid),
            api.listNodes(cid),
            api.getTreeState(cid),
          ])
          const activeNode: DecisionNode | undefined =
            nodes.find((n) => n.id === (ts as CharacterTreeState).currentNodeId) ?? nodes.find((n) => n.isRoot)
          const ch = charById.get(cid)
          return [
            cid,
            {
              stat,
              activeNodeId: activeNode?.id ?? 0,
              activeNodeName: activeNode?.name ?? 'Default',
              nodes,
              mood: activeNode?.moodOverride || ch?.mood || 'Neutral',
            } satisfies NpcQuickSnapshot,
          ] as const
        } catch {
          return [
            cid,
            { stat: null, activeNodeId: 0, activeNodeName: 'Default', nodes: [], mood: 'Neutral' } satisfies NpcQuickSnapshot,
          ] as const
        }
      }),
    )
    setSnapshots(Object.fromEntries(entries))
  }, [charById])

  const refreshTimeline = useCallback(async (preferSceneId?: number) => {
    try {
      const [sceneList, allEvents, partyList] = await Promise.all([
        api.listScenes(),
        api.listTimelineEvents(undefined, 150),
        api.listParty(),
      ])
      setScenes(sceneList)
      setEvents(allEvents)
      setParty(partyList)
      const active = sceneList.find((s) => s.status === 'active') ?? sceneList[0]
      const targetId = preferSceneId && sceneList.some((s) => s.id === preferSceneId)
        ? preferSceneId
        : (selectedSceneId && sceneList.some((s) => s.id === selectedSceneId)
          ? selectedSceneId
          : (active?.id ?? 0))
      setSelectedSceneId(targetId)
      const targetScene = sceneList.find((s) => s.id === targetId) ?? active
      if (targetScene) {
        await loadSnapshots(targetScene.activeNpcIds)
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load campaign timeline', 'err')
    } finally {
      setLoading(false)
    }
  }, [selectedSceneId, loadSnapshots, toast])

  useEffect(() => {
    void refreshTimeline()
  }, [])

  const currentScene = useMemo(
    () => scenes.find((s) => s.id === selectedSceneId) ?? scenes.find((s) => s.status === 'active') ?? scenes[0] ?? null,
    [scenes, selectedSceneId],
  )

  useEffect(() => {
    if (currentScene) {
      void loadSnapshots(currentScene.activeNpcIds)
      setSelectedResponderIds((prev) => prev.filter((id) => currentScene.activeNpcIds.includes(id)))
    }
  }, [currentScene?.id, currentScene?.activeNpcIds.join(','), loadSnapshots])

  const presentNpcs = useMemo(
    () => (currentScene?.activeNpcIds ?? []).map((id) => charById.get(id)).filter((c): c is Character => Boolean(c)),
    [currentScene, charById],
  )

  const absentNpcs = useMemo(() => {
    const presentSet = new Set(currentScene?.activeNpcIds ?? [])
    return characters.filter((c) => !presentSet.has(c.id))
  }, [characters, currentScene])

  useEffect(() => {
    if (absentNpcs.length > 0 && !absentNpcs.some((c) => String(c.id) === addNpcId)) {
      setAddNpcId(String(absentNpcs[0].id))
    } else if (absentNpcs.length === 0) {
      setAddNpcId('')
    }
  }, [absentNpcs, addNpcId])

  const visibleEvents = useMemo(() => {
    if (timelineFilter === 'pinned') return events.filter((e) => e.pinned)
    if (timelineFilter === 'scene' && currentScene) return events.filter((e) => e.sceneId === currentScene.id)
    return events
  }, [events, timelineFilter, currentScene])

  const sceneNameById = (id: number) => scenes.find((s) => s.id === id)?.title ?? `Scene ${id}`

  const openNewSceneModal = () => {
    setEditingScene(null)
    setSceneTitle('')
    setSceneLocation('')
    setSceneSummary('')
    setSceneStatus('active')
    setSceneModalOpen(true)
  }

  const openEditSceneModal = (sc: CampaignScene) => {
    setEditingScene(sc)
    setSceneTitle(sc.title)
    setSceneLocation(sc.location)
    setSceneSummary(sc.summary)
    setSceneStatus(sc.status)
    setSceneModalOpen(true)
  }

  const saveScene = async () => {
    if (!sceneTitle.trim()) {
      toast('Scene title is required.', 'err')
      return
    }
    try {
      let saved: CampaignScene
      if (editingScene) {
        saved = await api.updateScene(editingScene.id, {
          title: sceneTitle.trim(),
          location: sceneLocation.trim(),
          summary: sceneSummary.trim(),
          status: sceneStatus,
        })
      } else {
        saved = await api.createScene({
          title: sceneTitle.trim(),
          location: sceneLocation.trim(),
          summary: sceneSummary.trim(),
          status: sceneStatus,
          activeNpcIds: currentScene ? currentScene.activeNpcIds : characters.map((c) => c.id),
        })
      }
      setSceneModalOpen(false)
      await refreshTimeline(saved.id)
      toast(editingScene ? 'Scene updated' : 'Scene created', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save scene', 'err')
    }
  }

  const activateCurrentScene = async (id: number) => {
    try {
      await api.activateScene(id)
      await refreshTimeline(id)
      toast('Active campaign scene updated — D3 now uses this scene state.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not activate scene', 'err')
    }
  }

  const removeScene = async (sc: CampaignScene) => {
    const ok = await confirm({
      title: 'Delete campaign scene',
      message: `Delete "${sc.title}" and its timeline events?`,
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteScene(sc.id)
      await refreshTimeline()
      toast('Scene deleted', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete scene', 'err')
    }
  }

  const handleAddNpc = async (npcId?: number) => {
    if (!currentScene) return
    const targetId = npcId ?? Number(addNpcId)
    if (!targetId) return
    try {
      await api.addNpcToScene(currentScene.id, targetId, {
        inGameTime: inGameTime.trim() || undefined,
        note: membershipNote.trim() || undefined,
      })
      setMembershipNote('')
      await refreshTimeline(currentScene.id)
      const name = charById.get(targetId)?.name ?? 'NPC'
      toast(`${name} entered "${currentScene.title}" (logged to timeline)`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not add NPC to scene', 'err')
    }
  }

  const handleRemoveNpc = async (npcId: number) => {
    if (!currentScene) return
    try {
      await api.removeNpcFromScene(
        currentScene.id,
        npcId,
        inGameTime.trim() || undefined,
        membershipNote.trim() || undefined,
      )
      setMembershipNote('')
      await refreshTimeline(currentScene.id)
      const name = charById.get(npcId)?.name ?? 'NPC'
      toast(`${name} left "${currentScene.title}" (logged to timeline)`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not remove NPC from scene', 'err')
    }
  }

  const handleLogEventOnly = async () => {
    if (!currentScene) return
    if (!eventText.trim() && !eventTitle.trim()) {
      toast('Enter an event description or title.', 'err')
      return
    }
    try {
      await api.createTimelineEvent({
        sceneId: currentScene.id,
        inGameTime: inGameTime.trim(),
        kind: eventKind,
        title: eventTitle.trim() || eventText.trim().slice(0, 70),
        description: eventText.trim(),
        presentNpcIds: currentScene.activeNpcIds,
        pinned: pinEvent,
      })
      setEventTitle('')
      setEventText('')
      setPinEvent(false)
      await refreshTimeline(currentScene.id)
      toast('Event logged to campaign timeline', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not log timeline event', 'err')
    }
  }

  const handleRunSceneBeat = async () => {
    if (!currentScene) return
    if (!eventText.trim()) {
      toast('Describe what happened in the scene first.', 'err')
      return
    }
    if (presentNpcs.length === 0) {
      toast('Add at least one NPC to this scene first.', 'err')
      return
    }
    if (respondMode === 'selected' && selectedResponderIds.length === 0) {
      toast('Select at least one NPC to respond.', 'err')
      return
    }
    setRunningStep(true)
    try {
      const res = await api.runTimelineStep({
        sceneId: currentScene.id,
        eventText: eventText.trim(),
        inGameTime: inGameTime.trim() || undefined,
        kind: eventKind,
        title: eventTitle.trim() || undefined,
        pinned: pinEvent,
        mode: respondMode,
        targetCharacterIds: respondMode === 'selected' ? selectedResponderIds : undefined,
        maxRespondingNpcs: maxResponders,
        combatMode,
      })
      setLatestStep(res)
      setEventTitle('')
      setEventText('')
      setPinEvent(false)
      await Promise.all([refreshTimeline(currentScene.id), onRefreshCharacterData()])
      toast(
        res.turns.length > 0
          ? `${res.turns.length} NPC${res.turns.length === 1 ? '' : 's'} reacted and logged to timeline.`
          : 'Beat logged — all NPCs chose to stay quiet.',
        'ok',
      )
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Scene beat failed', 'err')
    } finally {
      setRunningStep(false)
    }
  }

  const togglePinEvent = async (ev: CampaignTimelineEvent) => {
    try {
      await api.updateTimelineEvent(ev.id, { pinned: !ev.pinned })
      await refreshTimeline(currentScene?.id)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update pin', 'err')
    }
  }

  const openEditEvent = (ev: CampaignTimelineEvent) => {
    setEditingEvent(ev)
    setEditEvTime(ev.inGameTime)
    setEditEvKind(ev.kind)
    setEditEvTitle(ev.title)
    setEditEvDesc(ev.description)
    setEditEvPinned(ev.pinned)
    setEventModalOpen(true)
  }

  const saveEditEvent = async () => {
    if (!editingEvent) return
    try {
      await api.updateTimelineEvent(editingEvent.id, {
        inGameTime: editEvTime.trim(),
        kind: editEvKind,
        title: editEvTitle.trim(),
        description: editEvDesc.trim(),
        pinned: editEvPinned,
      })
      setEventModalOpen(false)
      await refreshTimeline(currentScene?.id)
      toast('Timeline event updated', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update event', 'err')
    }
  }

  const removeEvent = async (ev: CampaignTimelineEvent) => {
    try {
      await api.deleteTimelineEvent(ev.id)
      await refreshTimeline(currentScene?.id)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete event', 'err')
    }
  }

  const toggleResponder = (id: number) => {
    setSelectedResponderIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const handleQuickNpcHp = async (npcId: number, body: { delta?: number; currentHp?: number }) => {
    try {
      await api.adjustHp(npcId, body)
      if (currentScene) await loadSnapshots(currentScene.activeNpcIds)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update NPC HP', 'err')
    }
  }

  const handleToggleNpcCondition = async (npcId: number, cond: string) => {
    const cur = snapshots[npcId]?.stat?.conditions ?? []
    const next = cur.includes(cond) ? cur.filter((c) => c !== cond) : [...cur, cond]
    try {
      await api.updateConditions(npcId, next)
      if (currentScene) await loadSnapshots(currentScene.activeNpcIds)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update NPC condition', 'err')
    }
  }

  const handleJumpNpcNode = async (npcId: number, nodeId: number) => {
    try {
      await api.setTreeState(npcId, { nodeId, resetPath: false })
      if (currentScene) await loadSnapshots(currentScene.activeNpcIds)
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not move NPC state node', 'err')
    }
  }

  const handleResetSceneNpcs = async () => {
    if (!currentScene) return
    try {
      const res = await api.resetSceneNpcs(currentScene.id, {
        resetToRoot: true,
        clearConditions: true,
        restoreFullHp: true,
      })
      await Promise.all([loadSnapshots(currentScene.activeNpcIds), onRefreshCharacterData()])
      toast(`Reset ${res.resetCount} scene NPCs to Root, full HP, and clear conditions.`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not reset scene NPCs', 'err')
    }
  }

  const handleRollInitiative = async () => {
    if (!currentScene) return
    setRollingInit(true)
    try {
      const res = await api.rollSceneInitiative(currentScene.id)
      setInitiativeOrder(res.order)
      setInitiativeRound(1)
      setInitiativeTurnIdx(0)
      toast(`Rolled 5e initiative for ${res.order.length} combatants.`, 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Initiative roll failed', 'err')
    } finally {
      setRollingInit(false)
    }
  }

  const handleNextInitiativeTurn = () => {
    if (initiativeOrder.length === 0) return
    const nextIdx = (initiativeTurnIdx + 1) % initiativeOrder.length
    setInitiativeTurnIdx(nextIdx)
    if (nextIdx === 0) setInitiativeRound((r) => r + 1)
  }

  const handleSeedStarlightParty = async () => {
    try {
      const seeded = await api.seedStarlightParty()
      setParty(seeded)
      toast('Starlight Irregulars party ready.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not seed party', 'err')
    }
  }

  const openPartyModal = (pm?: PartyMember) => {
    setEditingParty(pm ?? null)
    setPmName(pm?.name ?? '')
    setPmClass(pm?.classRole ?? 'Fighter')
    setPmRace(pm?.race ?? 'Human')
    setPmAc(pm?.armorClass ?? 15)
    setPmMaxHp(pm?.maxHp ?? 36)
    setPmDexMod(pm?.dexMod ?? 2)
    setPmNotes(pm?.notes ?? '')
    setPartyModalOpen(true)
  }

  const savePartyMember = async () => {
    if (!pmName.trim()) {
      toast('Party member name is required.', 'err')
      return
    }
    try {
      const payload = {
        name: pmName.trim(),
        classRole: pmClass.trim() || 'Adventurer',
        race: pmRace.trim(),
        armorClass: pmAc,
        maxHp: pmMaxHp,
        dexMod: pmDexMod,
        notes: pmNotes.trim(),
        active: editingParty ? editingParty.active : true,
      }
      if (editingParty) await api.updatePartyMember(editingParty.id, payload)
      else await api.createPartyMember(payload)
      setPartyModalOpen(false)
      setParty(await api.listParty())
      toast(editingParty ? 'Party member updated.' : 'Party member added.', 'ok')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save party member', 'err')
    }
  }

  const handlePartyHp = async (pm: PartyMember, body: { delta?: number; currentHp?: number }) => {
    try {
      await api.adjustPartyHp(pm.id, body)
      setParty(await api.listParty())
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not adjust party HP', 'err')
    }
  }

  const handleDeleteParty = async (pm: PartyMember) => {
    try {
      await api.deletePartyMember(pm.id)
      setParty(await api.listParty())
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete party member', 'err')
    }
  }

  const insertIntoBeat = (snippet: string) => {
    setEventText((prev) => (prev.trim() ? `${prev.trim()} ${snippet}` : snippet))
  }

  if (loading && !currentScene) {
    return (
      <div className="dnd-page">
        <div className="dnd-card">
          <p className="dnd-muted">Loading campaign timeline...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="dnd-page">
      {/* Full-width Campaign Scene & Active Cast Header */}
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h2 className="dnd-card__title" style={{ fontSize: 16 }}>
            <Icon name="clock" size={17} />
            Campaign Timeline & Active Scene State
          </h2>
          <div className="dnd-row">
            {scenes.length > 0 && (
              <Select
                ariaLabel="Select campaign scene"
                width={230}
                value={String(currentScene?.id ?? '')}
                onChange={(v) => setSelectedSceneId(Number(v))}
                options={scenes.map((s) => ({
                  value: String(s.id),
                  label: s.status === 'active' ? `${s.title} (Active)` : s.title,
                }))}
              />
            )}
            {currentScene && currentScene.status !== 'active' && (
              <button
                type="button"
                className="lib-btn dnd-btn"
                onClick={() => void activateCurrentScene(currentScene.id)}
              >
                Set Active for D3
              </button>
            )}
            <button type="button" className="lib-btn dnd-btn" onClick={openNewSceneModal}>
              <Icon name="plus" size={14} />
              New Scene
            </button>
            {currentScene && (
              <>
                <button type="button" className="dnd-icon-btn" onClick={() => openEditSceneModal(currentScene)}>
                  <Icon name="edit" size={14} />
                  Edit Scene
                </button>
                {scenes.length > 1 && (
                  <button
                    type="button"
                    className="dnd-icon-btn dnd-icon-btn--danger"
                    onClick={() => void removeScene(currentScene)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {currentScene && (
          <div style={{ marginBottom: 14 }}>
            <div className="dnd-row" style={{ marginBottom: 6 }}>
              <strong style={{ fontSize: 15 }}>{currentScene.title}</strong>
              <StatusBadge tone={currentScene.status === 'active' ? 'ok' : 'neutral'}>
                {currentScene.status === 'active' ? 'Active D3 State' : currentScene.status}
              </StatusBadge>
              {currentScene.location && <StatusBadge tone="info">{currentScene.location}</StatusBadge>}
              <StatusBadge tone="neutral">{presentNpcs.length} NPCs in scene</StatusBadge>
            </div>
            {currentScene.summary && (
              <div className="dnd-muted" style={{ fontSize: 13.5 }}>{currentScene.summary}</div>
            )}
          </div>
        )}

        {/* Present NPC Cast Roster with Inline HP, Conditions, Node Jump & Initiative */}
        <div style={{ borderTop: '1px solid var(--lib-line-soft)', paddingTop: 12 }}>
          <div className="dnd-row dnd-row--between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <div className="dnd-field-label" style={{ margin: 0 }}>
              NPCs Present in This Scene (all visible to D3 on every turn)
            </div>
            <div className="dnd-row" style={{ flexWrap: 'wrap' }}>
              {currentScene && presentNpcs.length > 0 && (
                <>
                  <button
                    type="button"
                    className="lib-btn dnd-btn"
                    disabled={rollingInit}
                    onClick={() => void handleRollInitiative()}
                  >
                    <Icon name="zap" size={13} />
                    {rollingInit ? 'Rolling...' : 'Roll Initiative (All)'}
                  </button>
                  <button
                    type="button"
                    className="dnd-icon-btn"
                    title="Reset all scene NPCs to Root node, full HP, and clear conditions"
                    onClick={() => void handleResetSceneNpcs()}
                  >
                    <Icon name="refresh" size={13} />
                    Reset Scene
                  </button>
                </>
              )}
              {absentNpcs.length > 0 && (
                <>
                  <input
                    className="dnd-input"
                    style={{ width: 170 }}
                    placeholder="Arrival/exit note"
                    value={membershipNote}
                    onChange={(e) => setMembershipNote(e.target.value)}
                  />
                  <Select
                    ariaLabel="Add NPC to scene"
                    width={170}
                    value={addNpcId}
                    onChange={setAddNpcId}
                    options={absentNpcs.map((c) => ({ value: String(c.id), label: c.name }))}
                  />
                  <button type="button" className="lib-btn dnd-btn" onClick={() => void handleAddNpc()}>
                    <Icon name="plus" size={13} />
                    Add NPC
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Combat Initiative & Round Tracker Bar */}
          {initiativeOrder.length > 0 && (
            <div
              style={{
                border: '1px solid var(--lib-line-soft)',
                borderRadius: 8,
                padding: '10px 12px',
                marginBottom: 12,
                background: 'var(--lib-surface-2, rgba(255,255,255,0.02))',
              }}
            >
              <div className="dnd-row dnd-row--between" style={{ marginBottom: 8 }}>
                <div className="dnd-row">
                  <Icon name="shield" size={14} />
                  <strong style={{ fontSize: 13 }}>Initiative Order</strong>
                  <StatusBadge tone="warn">Round {initiativeRound}</StatusBadge>
                </div>
                <div className="dnd-row">
                  <button type="button" className="lib-btn dnd-btn" onClick={handleNextInitiativeTurn}>
                    <Icon name="chevronRight" size={13} />
                    Next Turn
                  </button>
                  <button type="button" className="dnd-icon-btn" onClick={() => setInitiativeOrder([])}>
                    <Icon name="x" size={13} />
                  </button>
                </div>
              </div>
              <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                {initiativeOrder.map((entry, i) => {
                  const active = i === initiativeTurnIdx
                  return (
                    <button
                      key={`${entry.kind}-${entry.entityId}`}
                      type="button"
                      className="dnd-icon-btn"
                      onClick={() => setInitiativeTurnIdx(i)}
                      style={{
                        borderColor: active ? 'var(--lib-accent, #d99b38)' : undefined,
                        background: active ? 'rgba(217, 155, 56, 0.16)' : undefined,
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      <span className="dnd-mono">{entry.total}</span>
                      <span>{entry.name}</span>
                      <StatusBadge tone={entry.kind === 'party' ? 'ok' : 'info'}>
                        {entry.kind === 'party' ? 'PC' : entry.activeNodeName}
                      </StatusBadge>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {presentNpcs.length === 0 ? (
            <p className="dnd-muted" style={{ margin: 0 }}>
              No NPCs are currently in this scene. Add NPCs above so the decision model tracks them here.
            </p>
          ) : (
            <div className="dnd-roster-grid">
              {presentNpcs.map((npc) => {
                const snap = snapshots[npc.id]
                const sb = snap?.stat
                const hpText = sb ? `HP ${sb.currentHp}/${sb.maxHp}` : ''
                const conds = sb?.conditions ?? []
                return (
                  <div key={npc.id} className="dnd-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                    <div className="dnd-row dnd-row--between">
                      <div className="dnd-item__body">
                        <div className="dnd-item__title">
                          <span>{npc.name}</span>
                          <StatusBadge tone="warn">{snap?.activeNodeName ?? 'Default'}</StatusBadge>
                          <StatusBadge tone="info">{snap?.mood ?? npc.mood}</StatusBadge>
                          {hpText && (
                            <StatusBadge tone={sb && sb.currentHp <= sb.maxHp * 0.4 ? 'danger' : 'ok'}>
                              {hpText}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="dnd-item__desc">
                          {npc.role || 'NPC'}{npc.currentLocation ? ` · ${npc.currentLocation}` : ''}
                        </div>
                      </div>
                      <div className="dnd-row">
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          title="Insert NPC name into beat"
                          onClick={() => insertIntoBeat(npc.name)}
                        >
                          <Icon name="plus" size={13} />
                        </button>
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          title="Open in NPC Director"
                          onClick={() => onSelectCharacterInDirector(npc.id)}
                        >
                          <Icon name="compass" size={13} />
                        </button>
                        <button
                          type="button"
                          className="dnd-icon-btn dnd-icon-btn--danger"
                          title={`Remove ${npc.name} from scene`}
                          onClick={() => void handleRemoveNpc(npc.id)}
                        >
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                    </div>

                    {/* Quick DM Combat & State Controls */}
                    {sb && (
                      <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                        <button type="button" className="dnd-icon-btn" onClick={() => void handleQuickNpcHp(npc.id, { delta: -10 })}>-10</button>
                        <button type="button" className="dnd-icon-btn" onClick={() => void handleQuickNpcHp(npc.id, { delta: -5 })}>-5</button>
                        <button type="button" className="dnd-icon-btn" onClick={() => void handleQuickNpcHp(npc.id, { delta: 5 })}>+5</button>
                        <button type="button" className="dnd-icon-btn" onClick={() => void handleQuickNpcHp(npc.id, { currentHp: sb.maxHp })}>Full</button>
                        {snap && snap.nodes.length > 1 && (
                          <Select
                            ariaLabel={`Jump ${npc.name} node`}
                            width={145}
                            value={String(snap.activeNodeId)}
                            onChange={(v) => void handleJumpNpcNode(npc.id, Number(v))}
                            options={snap.nodes.map((n) => ({
                              value: String(n.id),
                              label: n.isRoot ? `${n.name} (Root)` : n.name,
                            }))}
                          />
                        )}
                      </div>
                    )}
                    <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 4 }}>
                      {CONDITION_OPTIONS.map((c) => {
                        const on = conds.includes(c)
                        return (
                          <button
                            key={c}
                            type="button"
                            className="dnd-icon-btn"
                            onClick={() => void handleToggleNpcCondition(npc.id, c)}
                            style={{
                              fontSize: 11,
                              padding: '2px 7px',
                              borderColor: on ? '#e05a5a' : undefined,
                              background: on ? 'rgba(224, 90, 90, 0.2)' : undefined,
                              color: on ? '#ffb4b4' : undefined,
                            }}
                          >
                            {c}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Party Roster (Player Characters visible in D3 context) */}
        <div style={{ borderTop: '1px solid var(--lib-line-soft)', paddingTop: 12, marginTop: 14 }}>
          <div className="dnd-row dnd-row--between" style={{ marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
            <div className="dnd-field-label" style={{ margin: 0 }}>
              Adventuring Party Roster (fed to D3 context; click any hero to insert into scene beat)
            </div>
            <div className="dnd-row">
              {party.length === 0 && (
                <button type="button" className="lib-btn dnd-btn" onClick={() => void handleSeedStarlightParty()}>
                  <Icon name="sparkle" size={13} />
                  Seed Starlight Irregulars
                </button>
              )}
              <button type="button" className="lib-btn dnd-btn" onClick={() => openPartyModal()}>
                <Icon name="plus" size={13} />
                Add Party Member
              </button>
            </div>
          </div>

          {party.length === 0 ? (
            <p className="dnd-muted" style={{ margin: 0 }}>
              No party members yet. Seed the Starlight Irregulars or add your own player characters.
            </p>
          ) : (
            <div className="dnd-roster-grid">
              {party.map((pm) => (
                <div key={pm.id} className="dnd-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                  <div className="dnd-row dnd-row--between">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          style={{ padding: '2px 8px', fontWeight: 600 }}
                          title={`Insert ${pm.name} into scene text`}
                          onClick={() => insertIntoBeat(pm.name)}
                        >
                          {pm.name}
                        </button>
                        <StatusBadge tone="info">{pm.classRole}</StatusBadge>
                        <StatusBadge tone={pm.currentHp <= pm.maxHp * 0.4 ? 'danger' : 'ok'}>
                          HP {pm.currentHp}/{pm.maxHp}
                        </StatusBadge>
                        <StatusBadge tone="neutral">AC {pm.armorClass}</StatusBadge>
                      </div>
                      {pm.notes && <div className="dnd-item__desc">{pm.notes}</div>}
                    </div>
                    <div className="dnd-row">
                      <button type="button" className="dnd-icon-btn" onClick={() => openPartyModal(pm)}>
                        <Icon name="edit" size={13} />
                      </button>
                      <button
                        type="button"
                        className="dnd-icon-btn dnd-icon-btn--danger"
                        onClick={() => void handleDeleteParty(pm)}
                      >
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="dnd-row" style={{ gap: 4 }}>
                    <button type="button" className="dnd-icon-btn" onClick={() => void handlePartyHp(pm, { delta: -5 })}>-5 HP</button>
                    <button type="button" className="dnd-icon-btn" onClick={() => void handlePartyHp(pm, { delta: 5 })}>+5 HP</button>
                    <button type="button" className="dnd-icon-btn" onClick={() => void handlePartyHp(pm, { currentHp: pm.maxHp })}>Full</button>
                    <span className="dnd-muted dnd-mono" style={{ fontSize: 11, marginLeft: 'auto' }}>
                      DEX {pm.dexMod >= 0 ? `+${pm.dexMod}` : pm.dexMod}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Two-Column Timeline Workspace */}
      <div className="dnd-director-grid">
        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="sparkle" size={16} />
                Advance Scene & Route Present NPCs
              </h3>
            </div>

            <div className="dnd-form-grid">
              <div className="dnd-two-col">
                <TextField
                  label="In-Game Time (optional)"
                  value={inGameTime}
                  onChange={(e) => setInGameTime(e.target.value)}
                  placeholder="Day 4 · Market Noon"
                />
                <div>
                  <label className="dnd-field-label">Event Kind</label>
                  <Select
                    ariaLabel="Event kind"
                    width="100%"
                    value={eventKind}
                    onChange={setEventKind}
                    options={EVENT_KIND_OPTIONS}
                  />
                </div>
              </div>

              <TextField
                label="Short Headline (optional)"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="Bandits storm the market square..."
              />

              <div>
                <div className="dnd-row dnd-row--between" style={{ marginBottom: 6 }}>
                  <label className="dnd-field-label" style={{ margin: 0 }}>What happens in the scene</label>
                  <span className="dnd-muted" style={{ fontSize: 11 }}>Quick passive &amp; combat templates:</span>
                </div>
                <div className="dnd-row" style={{ flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
                  {SCENE_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      className="dnd-icon-btn"
                      style={{ fontSize: 11, padding: '3px 8px' }}
                      onClick={() => {
                        setEventText(p.text)
                        setEventKind(p.kind)
                        setCombatMode(p.combat)
                      }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <textarea
                  className="dnd-textarea"
                  placeholder="Describe player actions, dialogue, arrivals, or world events. Every present NPC sees the campaign timeline, party roster, and who else is in the room..."
                  value={eventText}
                  onChange={(e) => setEventText(e.target.value)}
                />
              </div>

              <div className="dnd-row dnd-row--between">
                <SegmentedControl<'auto' | 'all' | 'selected'>
                  ariaLabel="Who responds"
                  label="NPCs:"
                  value={respondMode}
                  onChange={setRespondMode}
                  options={[
                    { value: 'auto', label: 'Auto (D3 picks)' },
                    { value: 'all', label: 'All Present' },
                    { value: 'selected', label: 'Selected' },
                  ]}
                />
                {respondMode === 'auto' && (
                  <div className="dnd-row">
                    <span className="dnd-muted" style={{ fontSize: 12 }}>Max reacting:</span>
                    <input
                      className="dnd-input"
                      type="number"
                      min={1}
                      max={6}
                      style={{ width: 64 }}
                      value={maxResponders}
                      onChange={(e) => setMaxResponders(Math.min(6, Math.max(1, Number(e.target.value) || 1)))}
                    />
                  </div>
                )}
              </div>

              {respondMode === 'selected' && presentNpcs.length > 0 && (
                <div className="dnd-row" style={{ flexWrap: 'wrap' }}>
                  {presentNpcs.map((npc) => (
                    <label key={npc.id} className="dnd-checkbox-row">
                      <input
                        type="checkbox"
                        checked={selectedResponderIds.includes(npc.id)}
                        onChange={() => toggleResponder(npc.id)}
                      />
                      <span>{npc.name}</span>
                    </label>
                  ))}
                </div>
              )}

              <div className="dnd-row">
                <label className="dnd-checkbox-row">
                  <input
                    type="checkbox"
                    checked={combatMode}
                    onChange={(e) => setCombatMode(e.target.checked)}
                  />
                  <span>Combat turn (roll dice)</span>
                </label>
                <label className="dnd-checkbox-row">
                  <input
                    type="checkbox"
                    checked={pinEvent}
                    onChange={(e) => setPinEvent(e.target.checked)}
                  />
                  <span>Pin milestone to D3 context</span>
                </label>
              </div>

              <div className="dnd-row dnd-row--between">
                <button
                  type="button"
                  className="dnd-icon-btn"
                  disabled={runningStep}
                  onClick={() => void handleLogEventOnly()}
                >
                  <Icon name="plus" size={14} />
                  Log Event Only
                </button>
                <button
                  type="button"
                  className="lib-btn lib-btn--primary"
                  disabled={runningStep}
                  onClick={() => void handleRunSceneBeat()}
                >
                  <Icon name="sparkle" size={14} />
                  {runningStep ? 'Routing scene...' : 'Run Scene Beat (D3 + Timeline)'}
                </button>
              </div>
            </div>
          </div>

          {/* Latest Multi-NPC Beat Results */}
          {latestStep && (
            <div className="dnd-card">
              <div className="dnd-card__head">
                <h3 className="dnd-card__title">
                  <Icon name="activity" size={16} />
                  Latest Scene Beat Reactions
                </h3>
                <span className="dnd-muted dnd-mono" style={{ fontSize: 12 }}>
                  Gate {latestStep.gateD3LatencyMs} ms · {latestStep.turns.length} reacted
                </span>
              </div>

              {latestStep.evaluations.length > 0 && (
                <div className="dnd-row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
                  {latestStep.evaluations.map((ev) => (
                    <StatusBadge key={ev.characterId} tone={ev.wantsToInterject ? (ev.triggeredCombat ? 'danger' : 'ok') : 'neutral'}>
                      {ev.characterName}: {ev.wantsToInterject ? ev.reactionMode : 'Quiet'} ({Math.round(ev.interjectScore * 100)}%)
                    </StatusBadge>
                  ))}
                </div>
              )}

              {latestStep.turns.length === 0 ? (
                <p className="dnd-muted" style={{ margin: 0 }}>
                  Beat logged to the timeline. No NPC chose to interject.
                </p>
              ) : (
                <div className="dnd-list">
                  {latestStep.turns.map((turn) => {
                    const npc = charById.get(turn.log.characterId)
                    return (
                      <div key={turn.log.id} className="dnd-item">
                        <div className="dnd-item__body">
                          <div className="dnd-item__title">
                            <span>{npc?.name ?? `NPC #${turn.log.characterId}`}</span>
                            <StatusBadge tone="ok">{turn.log.chosenLabel}</StatusBadge>
                            {turn.log.fromNodeName && turn.log.toNodeName && turn.log.fromNodeName !== turn.log.toNodeName && (
                              <StatusBadge tone="warn">
                                {turn.log.fromNodeName} {'->'} {turn.log.toNodeName}
                              </StatusBadge>
                            )}
                            {turn.healedHp ? <StatusBadge tone="ok">+{turn.healedHp} HP</StatusBadge> : null}
                            {turn.consumedItemSummary && <StatusBadge tone="warn">{turn.consumedItemSummary}</StatusBadge>}
                          </div>
                          {turn.movementChoice && (
                            <div className="dnd-muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                              Movement: {turn.movementChoice}
                            </div>
                          )}
                          {turn.roll && (
                            <div className="dnd-mono" style={{ fontSize: 12, color: 'var(--lib-ok)', marginTop: 4 }}>
                              {turn.roll.summary}
                            </div>
                          )}
                          {turn.actionDescription && (
                            <div style={{ marginTop: 6, fontSize: 13.5, lineHeight: 1.5 }}>{turn.actionDescription}</div>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Full Campaign Timeline Stream */}
        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="list" size={16} />
                Campaign Timeline Log
              </h3>
              <SegmentedControl<'scene' | 'all' | 'pinned'>
                ariaLabel="Timeline scope filter"
                value={timelineFilter}
                onChange={setTimelineFilter}
                options={[
                  { value: 'scene', label: 'This Scene' },
                  { value: 'all', label: `All (${events.length})` },
                  { value: 'pinned', label: 'Pinned' },
                ]}
              />
            </div>
            <div className="dnd-muted" style={{ fontSize: 12, marginBottom: 10 }}>
              Rolling D3 context feeds the active scene cast plus up to 4 pinned milestones and 8 recent events (capped at 1,150 chars) into every NPC decision.
            </div>

            {visibleEvents.length === 0 ? (
              <p className="dnd-muted">No timeline events recorded in this view yet.</p>
            ) : (
              <div className="dnd-list">
                {visibleEvents.map((ev) => {
                  const badge = kindBadge(ev.kind)
                  const actor = ev.actorCharacterId > 0 ? charById.get(ev.actorCharacterId) : null
                  const presentNames = ev.presentNpcIds
                    .map((id) => charById.get(id)?.name)
                    .filter((n): n is string => Boolean(n))
                  return (
                    <div key={ev.id} className="dnd-item">
                      <div className="dnd-item__body">
                        <div className="dnd-item__title">
                          <span>{ev.title || badge.label}</span>
                          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                          {ev.pinned && <StatusBadge tone="warn">Pinned</StatusBadge>}
                          {ev.inGameTime && <StatusBadge tone="neutral">{ev.inGameTime}</StatusBadge>}
                          {timelineFilter !== 'scene' && (
                            <StatusBadge tone="neutral">{sceneNameById(ev.sceneId)}</StatusBadge>
                          )}
                        </div>
                        {ev.description && <div className="dnd-item__desc">{ev.description}</div>}
                        <div className="dnd-muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                          {actor ? `Actor: ${actor.name} · ` : ''}
                          {presentNames.length > 0 ? `Present: ${presentNames.join(', ')}` : 'No NPCs present'}
                        </div>
                      </div>
                      <div className="dnd-row">
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          title={ev.pinned ? 'Unpin from D3 context' : 'Pin milestone to D3 context'}
                          onClick={() => void togglePinEvent(ev)}
                        >
                          <Icon name="star" size={13} />
                        </button>
                        <button
                          type="button"
                          className="dnd-icon-btn"
                          title="Edit event"
                          onClick={() => openEditEvent(ev)}
                        >
                          <Icon name="edit" size={13} />
                        </button>
                        <button
                          type="button"
                          className="dnd-icon-btn dnd-icon-btn--danger"
                          title="Delete event"
                          onClick={() => void removeEvent(ev)}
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
        </div>
      </div>

      {/* Create / Edit Scene Modal */}
      <Modal
        open={sceneModalOpen}
        onClose={() => setSceneModalOpen(false)}
        title={editingScene ? 'Edit Campaign Scene' : 'New Campaign Scene'}
      >
        <div className="dnd-form-grid">
          <TextField
            label="Scene Title"
            value={sceneTitle}
            onChange={(e) => setSceneTitle(e.target.value)}
            placeholder="Central Market Ambush, Tavern Negotiations..."
          />
          <TextField
            label="Location"
            value={sceneLocation}
            onChange={(e) => setSceneLocation(e.target.value)}
            placeholder="Central Market - Leufuld Province"
          />
          <div>
            <label className="dnd-field-label">Scene Status</label>
            <Select
              ariaLabel="Scene status"
              width="100%"
              value={sceneStatus}
              onChange={setSceneStatus}
              options={[
                { value: 'active', label: 'Active (used as D3 state)' },
                { value: 'planned', label: 'Planned' },
                { value: 'completed', label: 'Completed' },
              ]}
            />
          </div>
          <div>
            <label className="dnd-field-label">Scene Context / Summary</label>
            <textarea
              className="dnd-textarea"
              value={sceneSummary}
              onChange={(e) => setSceneSummary(e.target.value)}
              placeholder="Ongoing situation, lighting, factions, and stakes shared across all NPCs here..."
            />
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setSceneModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void saveScene()}>
              Save Scene
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit Event Modal */}
      <Modal
        open={eventModalOpen}
        onClose={() => setEventModalOpen(false)}
        title="Edit Timeline Event"
      >
        <div className="dnd-form-grid">
          <div className="dnd-two-col">
            <TextField
              label="In-Game Time"
              value={editEvTime}
              onChange={(e) => setEditEvTime(e.target.value)}
            />
            <div>
              <label className="dnd-field-label">Event Kind</label>
              <Select
                ariaLabel="Edit event kind"
                width="100%"
                value={editEvKind}
                onChange={setEditEvKind}
                options={[
                  ...EVENT_KIND_OPTIONS,
                  { value: 'npc_action', label: 'NPC Action' },
                  { value: 'npc_enter', label: 'NPC Entered' },
                  { value: 'npc_leave', label: 'NPC Left' },
                ]}
              />
            </div>
          </div>
          <TextField
            label="Headline"
            value={editEvTitle}
            onChange={(e) => setEditEvTitle(e.target.value)}
          />
          <div>
            <label className="dnd-field-label">Event Details</label>
            <textarea
              className="dnd-textarea"
              value={editEvDesc}
              onChange={(e) => setEditEvDesc(e.target.value)}
            />
          </div>
          <label className="dnd-checkbox-row">
            <input
              type="checkbox"
              checked={editEvPinned}
              onChange={(e) => setEditEvPinned(e.target.checked)}
            />
            <span>Pin this milestone in D3&apos;s rolling context window</span>
          </label>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setEventModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void saveEditEvent()}>
              Save Event
            </button>
          </div>
        </div>
      </Modal>

      {/* Party Member Modal */}
      <Modal
        open={partyModalOpen}
        onClose={() => setPartyModalOpen(false)}
        title={editingParty ? `Edit Party Member: ${editingParty.name}` : 'Add Party Member'}
      >
        <div className="dnd-form-grid">
          <div className="dnd-two-col">
            <TextField
              label="Character Name"
              value={pmName}
              onChange={(e) => setPmName(e.target.value)}
              placeholder="Captain Lyra Vance"
            />
            <TextField
              label="Class / Role"
              value={pmClass}
              onChange={(e) => setPmClass(e.target.value)}
              placeholder="Battlemaster Fighter"
            />
          </div>
          <div className="dnd-two-col">
            <TextField
              label="Race / Species"
              value={pmRace}
              onChange={(e) => setPmRace(e.target.value)}
              placeholder="Human"
            />
            <div className="dnd-row">
              <div>
                <label className="dnd-field-label">AC</label>
                <input
                  className="dnd-input"
                  type="number"
                  style={{ width: 64 }}
                  value={pmAc}
                  onChange={(e) => setPmAc(Number(e.target.value) || 10)}
                />
              </div>
              <div>
                <label className="dnd-field-label">Max HP</label>
                <input
                  className="dnd-input"
                  type="number"
                  style={{ width: 72 }}
                  value={pmMaxHp}
                  onChange={(e) => setPmMaxHp(Number(e.target.value) || 20)}
                />
              </div>
              <div>
                <label className="dnd-field-label">DEX Mod</label>
                <input
                  className="dnd-input"
                  type="number"
                  style={{ width: 64 }}
                  value={pmDexMod}
                  onChange={(e) => setPmDexMod(Number(e.target.value) || 0)}
                />
              </div>
            </div>
          </div>
          <div>
            <label className="dnd-field-label">Party Role &amp; Lore Notes</label>
            <textarea
              className="dnd-textarea"
              value={pmNotes}
              onChange={(e) => setPmNotes(e.target.value)}
              placeholder="Key abilities, personality, or ties to the NPCs..."
            />
          </div>
          <div className="dnd-modal-actions">
            <button type="button" className="lib-btn lib-btn--ghost" onClick={() => setPartyModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="lib-btn lib-btn--primary" onClick={() => void savePartyMember()}>
              {editingParty ? 'Save Member' : 'Add Member'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
