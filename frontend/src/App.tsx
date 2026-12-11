import { useCallback, useEffect, useState } from 'react'
import {
  AppShell,
  ConfirmProvider,
  Icon,
  Select,
  StatusBadge,
  ToastProvider,
  useThemePreference,
  type AppShellNavItem,
} from '@web/library'
import {
  api,
  type Character,
  type CharacterTreeState,
  type DecisionLogEntry,
  type DecisionNode,
  type InventoryItem,
  type LoreEntry,
  type NpcStatBlock,
  type NpcTool,
  type OneTimeOption,
  type StandingDecision,
  type StatusResponse,
} from './api'
import { DirectorView } from './views/DirectorView'
import { LiveSceneView } from './views/LiveSceneView'
import { TimelineView } from './views/TimelineView'
import { CharactersView } from './views/CharactersView'
import { LoreView } from './views/LoreView'
import { CampaignGraphView } from './views/CampaignGraphView'
import { PlaytestView } from './views/PlaytestView'
import { RouterView } from './views/RouterView'

type TabId = 'director' | 'campaign' | 'timeline' | 'playtest' | 'scene' | 'characters' | 'lore' | 'router'

const NAV_ITEMS: AppShellNavItem[] = [
  { id: 'director', label: 'NPC Director', icon: 'compass' },
  { id: 'campaign', label: 'Campaign Graph', icon: 'map' },
  { id: 'timeline', label: 'Timeline', icon: 'clock' },
  { id: 'playtest', label: 'Playtest Lab', icon: 'terminal' },
  { id: 'scene', label: 'Live Scene', icon: 'audio' },
  { id: 'characters', label: 'Characters', icon: 'users' },
  { id: 'lore', label: 'Lore Tracker', icon: 'layers' },
  { id: 'router', label: 'Engine & Status', icon: 'activity' },
]

function ShellApp() {
  const { resolved, setPreference } = useThemePreference('dnd-theme', 'dark')
  const [tab, setTab] = useState<TabId>('director')
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [characters, setCharacters] = useState<Character[]>([])
  const [selectedCharId, setSelectedCharId] = useState<number>(0)

  const [decisions, setDecisions] = useState<StandingDecision[]>([])
  const [nodes, setNodes] = useState<DecisionNode[]>([])
  const [treeState, setTreeState] = useState<CharacterTreeState | null>(null)
  const [oneTime, setOneTime] = useState<OneTimeOption[]>([])
  const [lore, setLore] = useState<LoreEntry[]>([])
  const [history, setHistory] = useState<DecisionLogEntry[]>([])
  const [statBlock, setStatBlock] = useState<NpcStatBlock | null>(null)
  const [tools, setTools] = useState<NpcTool[]>([])
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [focusLoreId, setFocusLoreId] = useState<number | null>(null)

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.status()
      setStatus(s)
    } catch {
      // leave previous status visible if probe temporarily fails
    }
  }, [])

  const refreshCharacterData = useCallback(async (charId: number) => {
    if (!charId) {
      setDecisions([])
      setNodes([])
      setTreeState(null)
      setOneTime([])
      setHistory([])
      setStatBlock(null)
      setTools([])
      setInventory([])
      return
    }
    const [decs, nodeList, tState, ot, hist, loreList, sb, toolList, invList] = await Promise.all([
      api.listDecisions(charId),
      api.listNodes(charId),
      api.getTreeState(charId),
      api.listOneTime(charId),
      api.listCharacterHistory(charId, 20),
      api.listLore({ characterId: charId }),
      api.getStatBlock(charId),
      api.listTools(charId),
      api.listInventory(charId),
    ])
    setDecisions(decs)
    setNodes(nodeList)
    setTreeState(tState)
    setOneTime(ot)
    setHistory(hist)
    setLore(loreList)
    setStatBlock(sb)
    setTools(toolList)
    setInventory(invList)
  }, [])

  const refreshAll = useCallback(async () => {
    const [chars, s] = await Promise.all([api.listCharacters(), api.status()])
    setCharacters(chars)
    setStatus(s)
    const nextId = chars.some((c) => c.id === selectedCharId) ? selectedCharId : (chars[0]?.id ?? 0)
    if (nextId !== selectedCharId) setSelectedCharId(nextId)
    await refreshCharacterData(nextId)
  }, [selectedCharId, refreshCharacterData])

  useEffect(() => {
    void refreshAll()
  }, [])

  useEffect(() => {
    if (selectedCharId > 0) {
      void refreshCharacterData(selectedCharId)
    }
  }, [selectedCharId, refreshCharacterData])

  const selectedChar = characters.find((c) => c.id === selectedCharId) ?? null
  const d3Ok = status?.d3.ok ?? false

  const shellStatus = d3Ok
    ? { label: 'D3 Action Engine ready', tone: 'ok' as const }
    : { label: 'D3 engine offline', tone: 'down' as const }

  const openLoreEntry = (entryId: number) => {
    setFocusLoreId(entryId)
    setTab('lore')
  }

  return (
    <AppShell
      nav={NAV_ITEMS}
      active={tab}
      onNavigate={(id) => setTab(id as TabId)}
      brandLabel="DnD Director"
      status={shellStatus}
      subtitle={selectedChar ? `${selectedChar.name} (${selectedChar.role || 'NPC'})` : 'Tabletop console'}
      topbarRight={
        <div className="dnd-topbar-tools">
          {characters.length > 0 && (
            <Select
              ariaLabel="Active NPC"
              width={210}
              value={String(selectedCharId)}
              onChange={(v) => setSelectedCharId(Number(v))}
              options={characters.map((c) => ({ value: String(c.id), label: c.name }))}
            />
          )}
          <StatusBadge tone={d3Ok ? 'ok' : 'danger'}>
            {d3Ok ? 'D3 Ready' : 'D3 Offline'}
          </StatusBadge>
          <button
            type="button"
            className="dnd-icon-btn"
            aria-label="Toggle color theme"
            onClick={() => setPreference(resolved === 'dark' ? 'light' : 'dark')}
          >
            <Icon name={resolved === 'dark' ? 'sun' : 'moon'} size={15} />
          </button>
        </div>
      }
    >
      {tab === 'director' && (
        <DirectorView
          character={selectedChar}
          decisions={decisions}
          nodes={nodes}
          treeState={treeState}
          oneTime={oneTime}
          lore={lore}
          history={history}
          statBlock={statBlock}
          tools={tools}
          inventory={inventory}
          onRefreshCharacterData={() => refreshCharacterData(selectedCharId)}
          onOpenLoreEntry={openLoreEntry}
        />
      )}
      {tab === 'campaign' && (
        <CampaignGraphView
          characters={characters}
          onSelectCharacterInDirector={(charId) => {
            setSelectedCharId(charId)
            setTab('director')
          }}
          onOpenLoreEntry={openLoreEntry}
        />
      )}
      {tab === 'timeline' && (
        <TimelineView
          characters={characters}
          onSelectCharacterInDirector={(charId) => {
            setSelectedCharId(charId)
            setTab('director')
          }}
          onRefreshCharacterData={() => refreshCharacterData(selectedCharId)}
        />
      )}
      {tab === 'playtest' && (
        <PlaytestView
          characters={characters}
          onSelectCharacterInDirector={(charId) => {
            setSelectedCharId(charId)
            setTab('director')
          }}
        />
      )}
      {tab === 'scene' && (
        <LiveSceneView
          characters={characters}
          onRefreshCharacterData={() => refreshCharacterData(selectedCharId)}
        />
      )}
      {tab === 'characters' && (
        <CharactersView
          characters={characters}
          selectedCharacterId={selectedCharId}
          decisions={decisions}
          nodes={nodes}
          treeState={treeState}
          statBlock={statBlock}
          tools={tools}
          inventory={inventory}
          onSelectCharacter={(id) => setSelectedCharId(id)}
          onRefreshAll={refreshAll}
        />
      )}
      {tab === 'lore' && (
        <LoreView
          characters={characters}
          selectedCharacterId={selectedCharId}
          focusEntryId={focusLoreId}
          onClearFocus={() => setFocusLoreId(null)}
        />
      )}
      {tab === 'router' && (
        <RouterView
          status={status}
          characters={characters}
          onRefreshStatus={refreshStatus}
        />
      )}
    </AppShell>
  )
}

export function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <ShellApp />
      </ConfirmProvider>
    </ToastProvider>
  )
}
