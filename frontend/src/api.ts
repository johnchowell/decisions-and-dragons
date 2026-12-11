export interface Character {
  id: number
  name: string
  role: string
  summary: string
  personality: string
  voiceNotes: string
  currentLocation: string
  mood: string
  lmModel: string
  createdUtc: string
  updatedUtc: string
}

export interface CharacterInput {
  name: string
  role: string
  summary: string
  personality: string
  voiceNotes: string
  currentLocation: string
  mood: string
  lmModel: string
}

export interface DecisionNode {
  id: number
  characterId: number
  parentNodeId: number
  name: string
  description: string
  moodOverride: string
  isRoot: boolean
  sortOrder: number
  createdUtc: string
}

export interface DecisionNodeInput {
  name: string
  description?: string
  parentNodeId?: number
  moodOverride?: string
  isRoot?: boolean
  sortOrder?: number
}

export interface CharacterTreeState {
  characterId: number
  currentNodeId: number
  currentNodeName: string
  visitedNodeIds: number[]
  updatedUtc: string
}

export interface SetTreeStateInput {
  nodeId: number
  resetPath?: boolean
}

export interface InventoryItem {
  id: number
  characterId: number
  name: string
  quantity: number
  maxQuantity: number
  kind: string
  effectDice: string
  notes: string
  createdUtc: string
  updatedUtc: string
}

export interface InventoryItemInput {
  name: string
  quantity: number
  maxQuantity?: number
  kind?: string
  effectDice?: string
  notes?: string
}

export interface StandingDecision {
  id: number
  characterId: number
  label: string
  description: string
  triggerWhen: string
  category: string
  needsLm: boolean
  enabled: boolean
  sortOrder: number
  createdUtc: string
  nodeId: number
  targetNodeId: number
  setStateNote: string
  toolId: number
  requiredItemId: number
  requiredItemMinQty: number
  consumeItemQty: number
  mechanicKind: string
  maxHpPercent: number
  weight: number
}

export interface StandingDecisionInput {
  label: string
  description?: string
  triggerWhen?: string
  category?: string
  needsLm?: boolean
  enabled?: boolean
  sortOrder?: number
  nodeId?: number
  targetNodeId?: number
  setStateNote?: string
  toolId?: number
  requiredItemId?: number
  requiredItemMinQty?: number
  consumeItemQty?: number
  mechanicKind?: string
  maxHpPercent?: number
  weight?: number
}

export interface OneTimeOption {
  id: number
  characterId: number
  label: string
  description: string
  consumed: boolean
  consumedAtUtc: string | null
  createdUtc: string
}

export interface OneTimeOptionInput {
  label: string
  description?: string
  consumed?: boolean
}

export interface LoreEntry {
  id: number
  characterId: number
  title: string
  category: string
  content: string
  tags: string
  pinned: boolean
  source: string
  createdUtc: string
  updatedUtc: string
}

export interface LoreEntryInput {
  characterId: number
  title: string
  category?: string
  content: string
  tags?: string
  pinned?: boolean
  source?: string
}

export interface OptionProbability {
  id: string
  label: string
  kind: string
  probability: number
}

export interface NpcStatBlock {
  characterId: number
  armorClass: number
  maxHp: number
  currentHp: number
  speedFt: number
  str: number
  dex: number
  con: number
  int: number
  wis: number
  cha: number
  proficiencyBonus: number
  savingThrows: string
  skills: string
  notes: string
  updatedUtc: string
  conditions?: string[]
}

export interface NpcStatBlockInput {
  armorClass: number
  maxHp: number
  currentHp: number
  speedFt: number
  str: number
  dex: number
  con: number
  int: number
  wis: number
  cha: number
  proficiencyBonus: number
  savingThrows: string
  skills: string
  notes: string
}

export interface NpcTool {
  id: number
  characterId: number
  name: string
  kind: string
  stat: string
  proficient: boolean
  attackBonus: number
  damageDice: string
  damageType: string
  addStatToDamage: boolean
  damageBonus: number
  rangeText: string
  movementHint: string
  description: string
  enabled: boolean
  createdUtc: string
}

export interface NpcToolInput {
  name: string
  kind?: string
  stat?: string
  proficient?: boolean
  attackBonus?: number
  damageDice?: string
  damageType?: string
  addStatToDamage?: boolean
  damageBonus?: number
  rangeText?: string
  movementHint?: string
  description?: string
  enabled?: boolean
}

export interface DiceRollResult {
  kind: string
  label: string
  stat: string
  statScore: number
  abilityModifier: number
  proficiencyApplied: number
  bonus: number
  advantage: string
  d20Rolls: number[]
  d20Kept: number | null
  totalModifier: number
  total: number
  isCrit: boolean
  isFumble: boolean
  formula: string
  damageDiceRolls: number[]
  damageModifier: number
  damageTotal: number | null
  damageType: string
  damageFormula: string
  summary: string
  engine: string
}

export interface AdHocRollRequest {
  toolId?: number
  stat?: string
  kind?: string
  advantage?: string
  bonus?: number
  diceExpression?: string
  label?: string
}

export interface DecisionLogEntry {
  id: number
  characterId: number
  situation: string
  chosenOptionId: string
  chosenLabel: string
  chosenKind: string
  confidenceBp: number
  probabilities: OptionProbability[]
  routedToLm: boolean
  lmReason: string
  lmModel: string
  dialogue: string
  loreDecision: string
  loreEntryId: number
  d3LatencyMs: number
  lmLatencyMs: number
  createdUtc: string
  roll?: DiceRollResult | null
  movementChoice?: string | null
  fromNodeId?: number
  fromNodeName?: string
  toNodeId?: number
  toNodeName?: string
  editedByDm?: boolean
  dmNote?: string
  editedUtc?: string | null
}

export interface UpdateDecisionLogInput {
  situation?: string
  chosenOptionId?: string
  chosenLabel?: string
  chosenKind?: string
  dialogue?: string
  loreDecision?: string
  dmNote?: string
}

export interface RouterSettings {
  defaultLmModel: string
  lmThresholdBp: number
  autoTrackLore: boolean
  lmVerifyChoice: boolean
}

export interface StatusResponse {
  d3: {
    ok: boolean
    status: string
    model: string
    device: string
    mode?: string
    endpoint?: string
    modalities: string[]
    error: string | null
  }
  stt?: {
    ok: boolean
    baseUrl: string
    status: string
    model: string
    device: string
    error: string | null
  }
  settings: RouterSettings
  lorePath?: string
  storageMode?: string
}

export interface DecideRequest {
  situation: string
  inlineOneTimeOptions?: { label: string; description?: string }[]
  forceLm?: boolean
  forceLoreCheck?: boolean
  routerOnly?: boolean
  preserveOneTimeOptions?: boolean
  lmModel?: string
  combatMode?: boolean
  advantage?: 'normal' | 'advantage' | 'disadvantage'
  forcedToolId?: number | null
  verifyChoiceWithLm?: boolean
}

export interface DecideResponse {
  log: DecisionLogEntry
  trace: {
    needsDialogueProbability: number
    needsLoreProbability: number
    lmRoute: string
    relevantLoreId: string | null
    relevantLoreTitle: string | null
    statePrePassLatencyMs?: number
  }
  matchedLore: LoreEntry[]
  createdLoreEntry: LoreEntry | null
  lmWarning: string | null
  roll?: DiceRollResult | null
  movementChoice?: string | null
  treeState?: CharacterTreeState | null
  consumedItemSummary?: string | null
  healedHp?: number | null
  activeConditions?: string[]
  actionDescription?: string
}

export interface LoreRouteRequest {
  query: string
  characterId?: number
  forceLm?: boolean
  saveEntry?: boolean
  lmModel?: string
}

export interface LoreRouteResponse {
  query: string
  coveredByCanon: boolean
  coveredProbability: number
  routedToLm: boolean
  needsLmProbability: number
  lmModel: string
  relevantEntries: LoreEntry[]
  ruling: string | null
  draftEntry: LoreEntry | null
  savedEntry: LoreEntry | null
  d3LatencyMs: number
  lmLatencyMs: number
  lmWarning: string | null
}

export interface SceneListenRequest {
  sceneSetting: string
  characterIds: number[]
  latestUtterance: string
  recentTranscript?: string[]
  mode?: 'auto' | 'roleplay' | 'combat'
  interjectThresholdBp?: number
  verifyChoiceWithLm?: boolean
  autoExecute?: boolean
  advantage?: 'normal' | 'advantage' | 'disadvantage'
  lmModel?: string
}

export interface SceneNpcEvaluation {
  characterId: number
  characterName: string
  wantsToInterject: boolean
  interjectScore: number
  involvesNpcProbability: number
  combatProbability: number
  reactionMode: string
  triggeredCombat: boolean
}

export interface SceneListenResponse {
  latestUtterance: string
  interjected: boolean
  chosenCharacterId: number | null
  chosenCharacterName: string | null
  triggeredCombat: boolean
  evaluations: SceneNpcEvaluation[]
  turn: DecideResponse | null
  gateD3LatencyMs: number
}

export interface CampaignScene {
  id: number
  title: string
  location: string
  summary: string
  status: string
  sortOrder: number
  activeNpcIds: number[]
  createdUtc: string
  updatedUtc: string
}

export interface CampaignSceneInput {
  title: string
  location?: string
  summary?: string
  status?: string
  sortOrder?: number
  activeNpcIds?: number[]
}

export interface CampaignTimelineEvent {
  id: number
  sceneId: number
  inGameTime: string
  kind: string
  title: string
  description: string
  actorCharacterId: number
  presentNpcIds: number[]
  decisionLogId: number
  pinned: boolean
  createdUtc: string
}

export interface CampaignTimelineEventInput {
  sceneId?: number
  inGameTime?: string
  kind?: string
  title?: string
  description?: string
  actorCharacterId?: number
  presentNpcIds?: number[]
  decisionLogId?: number
  pinned?: boolean
}

export interface CampaignTimelineStepRequest {
  eventText: string
  sceneId?: number
  inGameTime?: string
  kind?: string
  title?: string
  pinned?: boolean
  mode?: 'auto' | 'all' | 'selected'
  targetCharacterIds?: number[]
  maxRespondingNpcs?: number
  interjectThresholdBp?: number
  combatMode?: boolean
  routerOnly?: boolean
  forceLm?: boolean
  verifyChoiceWithLm?: boolean
  advantage?: 'normal' | 'advantage' | 'disadvantage'
  lmModel?: string
}

export interface CampaignTimelineStepResponse {
  scene: CampaignScene
  loggedEvent: CampaignTimelineEvent
  evaluations: SceneNpcEvaluation[]
  turns: DecideResponse[]
  turnEvents: CampaignTimelineEvent[]
  gateD3LatencyMs: number
}

export interface PartyMember {
  id: number
  name: string
  playerName: string
  classRole: string
  race: string
  armorClass: number
  maxHp: number
  currentHp: number
  dexMod: number
  conditions: string[]
  notes: string
  active: boolean
  sortOrder: number
  createdUtc: string
}

export interface PartyMemberInput {
  name: string
  playerName?: string
  classRole?: string
  race?: string
  armorClass?: number
  maxHp?: number
  currentHp?: number
  dexMod?: number
  conditions?: string[]
  notes?: string
  active?: boolean
  sortOrder?: number
}

export interface SceneInitiativeEntry {
  kind: 'npc' | 'party'
  entityId: number
  name: string
  role: string
  dexMod: number
  d20Roll: number
  total: number
  currentHp: number
  maxHp: number
  armorClass: number
  activeNodeName: string
  conditions: string[]
}

export interface SceneInitiativeResponse {
  sceneId: number
  sceneTitle: string
  order: SceneInitiativeEntry[]
}

export interface SceneResetRequest {
  resetToRoot?: boolean
  clearConditions?: boolean
  restoreFullHp?: boolean
}

export interface PlaytestBeat {
  id: string
  act: string
  title: string
  mode: 'passive' | 'combat' | string
  characterId: number
  characterName: string
  situation: string
  combatMode?: boolean
  inlineOneTimeLabel?: string | null
  inlineOneTimeDescription?: string | null
  startNodeName?: string | null
  setupHpPercent?: number | null
  setupConditions?: string[] | null
  expectedChoice?: string | null
  expectedNodeName?: string | null
  expectRoll?: boolean
  expectHeal?: boolean
  forbiddenCondition?: string | null
}

export interface PlaytestScenario {
  id: number
  title: string
  description: string
  partySummary: string
  beats: PlaytestBeat[]
  createdUtc: string
  updatedUtc: string
}

export interface PlaytestScenarioInput {
  title: string
  description?: string
  partySummary?: string
  beats?: PlaytestBeat[]
}

export interface PlaytestRunRequest {
  scenarioId?: number
  beats?: PlaytestBeat[]
  beatIndex?: number
  sandbox?: boolean
}

export interface PlaytestBeatResult {
  index: number
  beatId: string
  act: string
  title: string
  mode: string
  characterId: number
  characterName: string
  passed: boolean
  reason: string
  fromNodeName: string
  toNodeName: string
  chosenLabel: string
  chosenKind: string
  activeConditions: string[]
  roll: DiceRollResult | null
  hpBefore: number
  hpAfter: number
  topProbabilities: OptionProbability[]
  latencyMs: number
}

export interface PlaytestRunResponse {
  scenarioTitle: string
  sandbox: boolean
  passedCount: number
  totalCount: number
  totalLatencyMs: number
  results: PlaytestBeatResult[]
}

export interface CampaignGraphNode {
  id: number
  title: string
  kind: 'event' | 'location' | 'twist' | 'combat' | 'branch' | 'milestone' | string
  status: 'planned' | 'active' | 'completed' | 'skipped' | string
  locationName: string
  inGameTime: string
  summary: string
  notesMarkdown: string
  parentIds: number[]
  edgeLabel: string
  linkedLoreIds: number[]
  linkedCharacterIds: number[]
  linkedSceneId: number
  sortOrder: number
  createdUtc: string
  updatedUtc: string
}

export interface CampaignGraphNodeInput {
  title: string
  kind?: string
  status?: string
  locationName?: string
  inGameTime?: string
  summary?: string
  notesMarkdown?: string
  parentIds?: number[]
  edgeLabel?: string
  linkedLoreIds?: number[]
  linkedCharacterIds?: number[]
  linkedSceneId?: number
  sortOrder?: number
}

export interface PartyMovementEntry {
  id: number
  fromNodeId: number
  toNodeId: number
  fromNodeTitle: string
  toNodeTitle: string
  fromLocation: string
  toLocation: string
  partyMemberIds: number[]
  inGameTime: string
  travelMethod: string
  notes: string
  createdUtc: string
}

export interface PartyMemberLocation {
  partyMemberId: number
  name: string
  classRole: string
  currentNodeId: number
  currentNodeTitle: string
  currentLocation: string
  lastMovedUtc: string | null
}

export interface CampaignGraphSnapshot {
  nodes: CampaignGraphNode[]
  movements: PartyMovementEntry[]
  partyLocations: PartyMemberLocation[]
  activeNodeId: number
}

export interface MovePartyRequest {
  toNodeId: number
  partyMemberIds?: number[]
  inGameTime?: string
  travelMethod?: string
  notes?: string
  markPreviousCompleted?: boolean
  syncLorePins?: boolean
  logToTimeline?: boolean
}

export interface MovePartyResponse {
  movement: PartyMovementEntry
  graph: CampaignGraphSnapshot
  pinnedLoreCount: number
}

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      msg = body.error || body.detail || body.title || msg
    } catch {
      // ignore non-json error body
    }
    throw new Error(msg)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

export const api = {
  status: () => req<StatusResponse>('/api/status'),
  updateSettings: (body: Partial<RouterSettings>) =>
    req<RouterSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(body) }),

  listCharacters: () => req<Character[]>('/api/characters'),
  createCharacter: (body: CharacterInput) =>
    req<Character>('/api/characters', { method: 'POST', body: JSON.stringify(body) }),
  updateCharacter: (id: number, body: CharacterInput) =>
    req<Character>(`/api/characters/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteCharacter: (id: number) =>
    req<void>(`/api/characters/${id}`, { method: 'DELETE' }),

  listNodes: (charId: number) => req<DecisionNode[]>(`/api/characters/${charId}/nodes`),
  ensureDefaultCombatTree: (charId: number) =>
    req<{ nodes: DecisionNode[]; decisions: StandingDecision[] }>(`/api/characters/${charId}/combat-tree/ensure`, { method: 'POST' }),
  createNode: (charId: number, body: DecisionNodeInput) =>
    req<DecisionNode>(`/api/characters/${charId}/nodes`, { method: 'POST', body: JSON.stringify(body) }),
  updateNode: (id: number, body: DecisionNodeInput) =>
    req<DecisionNode>(`/api/nodes/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteNode: (id: number) =>
    req<void>(`/api/nodes/${id}`, { method: 'DELETE' }),

  getTreeState: (charId: number) => req<CharacterTreeState>(`/api/characters/${charId}/tree-state`),
  setTreeState: (charId: number, body: SetTreeStateInput) =>
    req<CharacterTreeState>(`/api/characters/${charId}/tree-state`, { method: 'PUT', body: JSON.stringify(body) }),

  listDecisions: (charId: number) => req<StandingDecision[]>(`/api/characters/${charId}/decisions`),
  createDecision: (charId: number, body: StandingDecisionInput) =>
    req<StandingDecision>(`/api/characters/${charId}/decisions`, { method: 'POST', body: JSON.stringify(body) }),
  updateDecision: (id: number, body: StandingDecisionInput) =>
    req<StandingDecision>(`/api/decisions/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteDecision: (id: number) =>
    req<void>(`/api/decisions/${id}`, { method: 'DELETE' }),

  listOneTime: (charId: number) => req<OneTimeOption[]>(`/api/characters/${charId}/one-time`),
  createOneTime: (charId: number, body: OneTimeOptionInput) =>
    req<OneTimeOption>(`/api/characters/${charId}/one-time`, { method: 'POST', body: JSON.stringify(body) }),
  updateOneTime: (id: number, body: OneTimeOptionInput) =>
    req<OneTimeOption>(`/api/one-time/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteOneTime: (id: number) =>
    req<void>(`/api/one-time/${id}`, { method: 'DELETE' }),

  getStatBlock: (charId: number) => req<NpcStatBlock>(`/api/characters/${charId}/statblock`),
  updateStatBlock: (charId: number, body: NpcStatBlockInput) =>
    req<NpcStatBlock>(`/api/characters/${charId}/statblock`, { method: 'PUT', body: JSON.stringify(body) }),
  adjustHp: (charId: number, body: { delta?: number; currentHp?: number }) =>
    req<NpcStatBlock>(`/api/characters/${charId}/hp`, { method: 'POST', body: JSON.stringify(body) }),
  updateConditions: (charId: number, conditions: string[]) =>
    req<NpcStatBlock>(`/api/characters/${charId}/conditions`, { method: 'PUT', body: JSON.stringify({ conditions }) }),

  listInventory: (charId: number) => req<InventoryItem[]>(`/api/characters/${charId}/inventory`),
  createInventoryItem: (charId: number, body: InventoryItemInput) =>
    req<InventoryItem>(`/api/characters/${charId}/inventory`, { method: 'POST', body: JSON.stringify(body) }),
  updateInventoryItem: (id: number, body: InventoryItemInput) =>
    req<InventoryItem>(`/api/inventory/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  adjustInventory: (id: number, delta: number) =>
    req<InventoryItem>(`/api/inventory/${id}/adjust`, { method: 'POST', body: JSON.stringify({ delta }) }),
  restockInventory: (charId: number) =>
    req<InventoryItem[]>(`/api/characters/${charId}/inventory/restock`, { method: 'POST' }),
  deleteInventoryItem: (id: number) =>
    req<void>(`/api/inventory/${id}`, { method: 'DELETE' }),

  listTools: (charId: number) => req<NpcTool[]>(`/api/characters/${charId}/tools`),
  createTool: (charId: number, body: NpcToolInput) =>
    req<NpcTool>(`/api/characters/${charId}/tools`, { method: 'POST', body: JSON.stringify(body) }),
  updateTool: (id: number, body: NpcToolInput) =>
    req<NpcTool>(`/api/tools/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteTool: (id: number) =>
    req<void>(`/api/tools/${id}`, { method: 'DELETE' }),

  roll: (charId: number, body: AdHocRollRequest) =>
    req<DiceRollResult>(`/api/characters/${charId}/roll`, { method: 'POST', body: JSON.stringify(body) }),

  decide: (charId: number, body: DecideRequest) =>
    req<DecideResponse>(`/api/characters/${charId}/decide`, { method: 'POST', body: JSON.stringify(body) }),

  listCharacterHistory: (charId: number, limit = 25) =>
    req<DecisionLogEntry[]>(`/api/characters/${charId}/history?limit=${limit}`),
  listAllHistory: (limit = 60) =>
    req<DecisionLogEntry[]>(`/api/history?limit=${limit}`),
  updateHistory: (id: number, body: UpdateDecisionLogInput) =>
    req<DecisionLogEntry>(`/api/history/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteHistory: (id: number) =>
    req<void>(`/api/history/${id}`, { method: 'DELETE' }),

  listLore: (params?: { characterId?: number; scope?: string; category?: string; q?: string }) => {
    const qs = new URLSearchParams()
    if (params?.characterId != null) qs.set('characterId', String(params.characterId))
    if (params?.scope) qs.set('scope', params.scope)
    if (params?.category) qs.set('category', params.category)
    if (params?.q) qs.set('q', params.q)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return req<LoreEntry[]>(`/api/lore${suffix}`)
  },
  createLore: (body: LoreEntryInput) =>
    req<LoreEntry>('/api/lore', { method: 'POST', body: JSON.stringify(body) }),
  updateLore: (id: number, body: LoreEntryInput) =>
    req<LoreEntry>(`/api/lore/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteLore: (id: number) =>
    req<void>(`/api/lore/${id}`, { method: 'DELETE' }),
  routeLore: (body: LoreRouteRequest) =>
    req<LoreRouteResponse>('/api/lore/route', { method: 'POST', body: JSON.stringify(body) }),
  exportLoreJson: async () => {
    const res = await fetch('/api/lore/export')
    if (!res.ok) throw new Error(`Export failed (${res.status})`)
    return res.text()
  },
  importLoreJson: (payload: unknown) =>
    req<{ imported: { characters: number; loreEntries: number; partyMembers: number; campaignGraphNodes: number; scenes: number }; lorePath: string }>(
      '/api/lore/import',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  listenScene: (body: SceneListenRequest) =>
    req<SceneListenResponse>('/api/scene/listen', { method: 'POST', body: JSON.stringify(body) }),

  listScenes: () => req<CampaignScene[]>('/api/timeline/scenes'),
  createScene: (body: CampaignSceneInput) =>
    req<CampaignScene>('/api/timeline/scenes', { method: 'POST', body: JSON.stringify(body) }),
  updateScene: (id: number, body: CampaignSceneInput) =>
    req<CampaignScene>(`/api/timeline/scenes/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  activateScene: (id: number) =>
    req<CampaignScene>(`/api/timeline/scenes/${id}/activate`, { method: 'POST' }),
  deleteScene: (id: number) =>
    req<void>(`/api/timeline/scenes/${id}`, { method: 'DELETE' }),
  addNpcToScene: (sceneId: number, characterId: number, body?: { inGameTime?: string; note?: string }) =>
    req<{ scene: CampaignScene; timelineEvent: CampaignTimelineEvent | null }>(
      `/api/timeline/scenes/${sceneId}/npcs/${characterId}`,
      { method: 'POST', body: JSON.stringify(body ?? {}) },
    ),
  removeNpcFromScene: (sceneId: number, characterId: number, inGameTime?: string, note?: string) => {
    const qs = new URLSearchParams()
    if (inGameTime) qs.set('inGameTime', inGameTime)
    if (note) qs.set('note', note)
    const suffix = qs.toString() ? `?${qs}` : ''
    return req<{ scene: CampaignScene; timelineEvent: CampaignTimelineEvent | null }>(
      `/api/timeline/scenes/${sceneId}/npcs/${characterId}${suffix}`,
      { method: 'DELETE' },
    )
  },
  listTimelineEvents: (sceneId?: number, limit = 100) => {
    const qs = new URLSearchParams({ limit: String(limit) })
    if (sceneId && sceneId > 0) qs.set('sceneId', String(sceneId))
    return req<CampaignTimelineEvent[]>(`/api/timeline/events?${qs}`)
  },
  createTimelineEvent: (body: CampaignTimelineEventInput) =>
    req<CampaignTimelineEvent>('/api/timeline/events', { method: 'POST', body: JSON.stringify(body) }),
  updateTimelineEvent: (id: number, body: CampaignTimelineEventInput) =>
    req<CampaignTimelineEvent>(`/api/timeline/events/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteTimelineEvent: (id: number) =>
    req<void>(`/api/timeline/events/${id}`, { method: 'DELETE' }),
  runTimelineStep: (body: CampaignTimelineStepRequest) =>
    req<CampaignTimelineStepResponse>('/api/timeline/step', { method: 'POST', body: JSON.stringify(body) }),
  rollSceneInitiative: (sceneId: number) =>
    req<SceneInitiativeResponse>(`/api/timeline/scenes/${sceneId}/initiative`, { method: 'POST' }),
  resetSceneNpcs: (sceneId: number, body?: SceneResetRequest) =>
    req<{ sceneId: number; resetCount: number }>(`/api/timeline/scenes/${sceneId}/reset`, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),

  listParty: () => req<PartyMember[]>('/api/party'),
  createPartyMember: (body: PartyMemberInput) =>
    req<PartyMember>('/api/party', { method: 'POST', body: JSON.stringify(body) }),
  updatePartyMember: (id: number, body: PartyMemberInput) =>
    req<PartyMember>(`/api/party/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  adjustPartyHp: (id: number, body: { delta?: number; currentHp?: number }) =>
    req<PartyMember>(`/api/party/${id}/hp`, { method: 'POST', body: JSON.stringify(body) }),
  updatePartyConditions: (id: number, conditions: string[]) =>
    req<PartyMember>(`/api/party/${id}/conditions`, { method: 'PUT', body: JSON.stringify({ conditions }) }),
  deletePartyMember: (id: number) =>
    req<void>(`/api/party/${id}`, { method: 'DELETE' }),
  seedStarlightParty: () =>
    req<PartyMember[]>('/api/party/seed-starlight', { method: 'POST' }),

  listPlaytestScenarios: () => req<PlaytestScenario[]>('/api/playtest/scenarios'),
  createPlaytestScenario: (body: PlaytestScenarioInput) =>
    req<PlaytestScenario>('/api/playtest/scenarios', { method: 'POST', body: JSON.stringify(body) }),
  updatePlaytestScenario: (id: number, body: PlaytestScenarioInput) =>
    req<PlaytestScenario>(`/api/playtest/scenarios/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deletePlaytestScenario: (id: number) =>
    req<void>(`/api/playtest/scenarios/${id}`, { method: 'DELETE' }),
  seedLorePlaytest: () =>
    req<PlaytestScenario>('/api/playtest/seed-lore', { method: 'POST' }),
  runPlaytest: (body: PlaytestRunRequest) =>
    req<PlaytestRunResponse>('/api/playtest/run', { method: 'POST', body: JSON.stringify(body) }),

  getCampaignGraph: () => req<CampaignGraphSnapshot>('/api/campaign/graph'),
  createGraphNode: (body: CampaignGraphNodeInput) =>
    req<CampaignGraphNode>('/api/campaign/nodes', { method: 'POST', body: JSON.stringify(body) }),
  updateGraphNode: (id: number, body: CampaignGraphNodeInput) =>
    req<CampaignGraphNode>(`/api/campaign/nodes/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteGraphNode: (id: number) =>
    req<void>(`/api/campaign/nodes/${id}`, { method: 'DELETE' }),
  toggleGraphEdge: (parentId: number, childId: number) =>
    req<CampaignGraphNode>('/api/campaign/edges/toggle', {
      method: 'POST',
      body: JSON.stringify({ parentId, childId }),
    }),
  syncNodeLorePins: (nodeId: number, pinned: boolean) =>
    req<{ nodeId: number; updatedLoreCount: number }>(`/api/campaign/nodes/${nodeId}/sync-lore`, {
      method: 'POST',
      body: JSON.stringify({ pinned }),
    }),
  moveParty: (body: MovePartyRequest) =>
    req<MovePartyResponse>('/api/campaign/move', { method: 'POST', body: JSON.stringify(body) }),
  deletePartyMovement: (id: number) =>
    req<void>(`/api/campaign/movements/${id}`, { method: 'DELETE' }),
  seedCanonCampaignGraph: () =>
    req<CampaignGraphSnapshot>('/api/campaign/seed-lore-graph', { method: 'POST' }),
}
