import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Icon,
  SegmentedControl,
  Select,
  StatusBadge,
  useToast,
  useVoice,
  useWakeLock,
} from '@web/library'
import {
  api,
  type Character,
  type DecideResponse,
  type SceneNpcEvaluation,
} from '../api'

type ListenMode = 'auto' | 'roleplay' | 'combat'
type TranscriptStatus = 'pending' | 'checking' | 'quiet' | 'cooldown' | 'interjected'

interface TranscriptEntry {
  id: number
  timestamp: string
  text: string
  status: TranscriptStatus
  actorName?: string
  combat?: boolean
}

interface InterjectionCard {
  id: number
  timestamp: string
  utterance: string
  characterName: string
  combat: boolean
  turn: DecideResponse
}

export interface LiveSceneViewProps {
  characters: Character[]
  onRefreshCharacterData: () => Promise<void>
}

const SCENE_STORAGE_KEY = 'dnd-live-scene-setting'
const EXT_XPI_URL = '/api/extension/dnd-firefox-voice.xpi'

type DndFirefoxWindow = Window & {
  __DND_FIREFOX_VOICE_EXT__?: { version: string; active: boolean }
}

function nowLabel(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length
}

export function LiveSceneView({
  characters,
  onRefreshCharacterData,
}: LiveSceneViewProps) {
  const toast = useToast()
  const voice = useVoice('live-scene')

  const isFirefox = typeof navigator !== 'undefined' && /\bFirefox\b/i.test(navigator.userAgent)
  const [extInfo, setExtInfo] = useState<{ version: string; active: boolean } | null>(() => {
    if (typeof window === 'undefined') return null
    return (window as DndFirefoxWindow).__DND_FIREFOX_VOICE_EXT__ ?? null
  })

  useEffect(() => {
    const sync = () => {
      const info = (window as DndFirefoxWindow).__DND_FIREFOX_VOICE_EXT__ ?? null
      if (info) setExtInfo(info)
    }
    sync()
    window.addEventListener('dnd-firefox-voice-ready', sync)
    return () => window.removeEventListener('dnd-firefox-voice-ready', sync)
  }, [])

  const [sceneSetting, setSceneSetting] = useState<string>(() => {
    try {
      return localStorage.getItem(SCENE_STORAGE_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [presentIds, setPresentIds] = useState<number[]>(() => characters.map((c) => c.id))
  const [mode, setMode] = useState<ListenMode>('auto')
  const [thresholdBp, setThresholdBp] = useState<number>(5000)
  const [cooldownSec, setCooldownSec] = useState<string>('6')
  const [speakReplies, setSpeakReplies] = useState<boolean>(false)
  const [keepAwake, setKeepAwake] = useState<boolean>(false)
  const wakeLockState = useWakeLock(keepAwake)

  const [interimText, setInterimText] = useState<string>('')
  const [manualLine, setManualLine] = useState<string>('')
  const [checking, setChecking] = useState<boolean>(false)
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([])
  const [latestEvals, setLatestEvals] = useState<SceneNpcEvaluation[]>([])
  const [interjections, setInterjections] = useState<InterjectionCard[]>([])

  const nextIdRef = useRef(1)
  const pendingSpeechRef = useRef('')
  const debounceTimerRef = useRef<number | null>(null)
  const inFlightRef = useRef(false)
  const queuedUtteranceRef = useRef<string | null>(null)
  const lastInterjectAtRef = useRef<number>(0)

  const transcriptRef = useRef<TranscriptEntry[]>([])
  transcriptRef.current = transcript

  const configRef = useRef({
    sceneSetting,
    presentIds,
    mode,
    thresholdBp,
    cooldownSec,
    speakReplies,
  })
  configRef.current = {
    sceneSetting,
    presentIds,
    mode,
    thresholdBp,
    cooldownSec,
    speakReplies,
  }

  useEffect(() => {
    setPresentIds((prev) => {
      const valid = prev.filter((id) => characters.some((c) => c.id === id))
      if (valid.length > 0) return valid
      return characters.map((c) => c.id)
    })
  }, [characters])

  useEffect(() => {
    try {
      localStorage.setItem(SCENE_STORAGE_KEY, sceneSetting)
    } catch {
      // ignore storage failure in private browsing
    }
  }, [sceneSetting])

  useEffect(() => () => {
    if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current)
  }, [])

  const toggleCharacter = (id: number) => {
    setPresentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    )
  }

  const updateTranscriptStatus = (id: number, patch: Partial<TranscriptEntry>) => {
    setTranscript((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  const runEvaluation = useCallback(async (rawText: string, forceImmediate = false) => {
    const cleaned = rawText.trim()
    if (!cleaned) return

    const cfg = configRef.current
    if (cfg.presentIds.length === 0) {
      toast('Select at least one NPC in the scene first.', 'err')
      return
    }

    const mentionsNpc = characters
      .filter((c) => cfg.presentIds.includes(c.id))
      .some((c) => new RegExp(`\\b${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cleaned))

    if (!forceImmediate && wordCount(cleaned) < 2 && !mentionsNpc) return

    const entryId = nextIdRef.current++
    const stamp = nowLabel()
    const recentLines = transcriptRef.current.slice(0, 4).reverse().map((t) => t.text)

    const cooldownMs = Number(cfg.cooldownSec) * 1000
    const elapsedSinceInterject = Date.now() - lastInterjectAtRef.current
    if (!forceImmediate && cooldownMs > 0 && lastInterjectAtRef.current > 0 && elapsedSinceInterject < cooldownMs) {
      setTranscript((prev) => [
        { id: entryId, timestamp: stamp, text: cleaned, status: 'cooldown' },
        ...prev.slice(0, 49),
      ])
      return
    }

    if (inFlightRef.current) {
      queuedUtteranceRef.current = queuedUtteranceRef.current
        ? `${queuedUtteranceRef.current} ${cleaned}`.trim()
        : cleaned
      return
    }

    setTranscript((prev) => [
      { id: entryId, timestamp: stamp, text: cleaned, status: 'checking' },
      ...prev.slice(0, 49),
    ])

    inFlightRef.current = true
    setChecking(true)
    try {
      const res = await api.listenScene({
        sceneSetting: cfg.sceneSetting.trim(),
        characterIds: cfg.presentIds,
        latestUtterance: cleaned,
        recentTranscript: recentLines,
        mode: cfg.mode,
        interjectThresholdBp: cfg.thresholdBp,
        autoExecute: true,
        advantage: 'normal',
      })
      setLatestEvals(res.evaluations)

      if (res.interjected && res.turn && res.chosenCharacterName) {
        lastInterjectAtRef.current = Date.now()
        updateTranscriptStatus(entryId, {
          status: 'interjected',
          actorName: res.chosenCharacterName,
          combat: res.triggeredCombat,
        })
        const cardId = nextIdRef.current++
        setInterjections((prev) => [
          {
            id: cardId,
            timestamp: nowLabel(),
            utterance: cleaned,
            characterName: res.chosenCharacterName!,
            combat: res.triggeredCombat,
            turn: res.turn!,
          },
          ...prev.slice(0, 19),
        ])
        if (cfg.speakReplies) {
          const spoken = `${res.chosenCharacterName}: ${res.turn.log.chosenLabel}${res.turn.roll ? `. ${res.turn.roll.summary}` : ''}`
          voice.speak(`interject-${cardId}`, spoken)
        }
        await onRefreshCharacterData()
      } else {
        updateTranscriptStatus(entryId, { status: 'quiet' })
      }
    } catch (err) {
      updateTranscriptStatus(entryId, { status: 'quiet' })
      toast(err instanceof Error ? err.message : 'Live scene check failed', 'err')
    } finally {
      inFlightRef.current = false
      setChecking(false)
      const nextQueued = queuedUtteranceRef.current
      queuedUtteranceRef.current = null
      if (nextQueued) {
        void runEvaluation(nextQueued, false)
      }
    }
  }, [characters, onRefreshCharacterData, toast, voice])

  const flushPendingSpeech = useCallback((forceImmediate = false) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    const text = pendingSpeechRef.current.trim()
    pendingSpeechRef.current = ''
    if (text) void runEvaluation(text, forceImmediate)
  }, [runEvaluation])

  const handleFinalSpeech = useCallback((chunk: string) => {
    const trimmed = chunk.trim()
    if (!trimmed) return
    pendingSpeechRef.current = pendingSpeechRef.current
      ? `${pendingSpeechRef.current} ${trimmed}`
      : trimmed
    if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = window.setTimeout(() => {
      flushPendingSpeech(false)
    }, 1600)
  }, [flushPendingSpeech])

  const toggleListening = () => {
    if (voice.listening) {
      flushPendingSpeech(false)
      voice.stopListening()
      setInterimText('')
      return
    }
    if (presentIds.length === 0) {
      toast('Select at least one NPC in the scene before listening.', 'err')
      return
    }
    voice.listen(handleFinalSpeech, {
      continuous: true,
      interimResults: true,
      autoRestart: true,
      onInterim: setInterimText,
    })
  }

  const submitManualLine = () => {
    const text = manualLine.trim()
    if (!text) return
    setManualLine('')
    void runEvaluation(text, true)
  }

  const forceNpcTurn = async (ev: SceneNpcEvaluation, combatMode: boolean) => {
    const lastHeard = transcript[0]?.text || sceneSetting.trim()
    if (!lastHeard) {
      toast('Enter a scene description or table speech first.', 'err')
      return
    }
    setChecking(true)
    try {
      const turn = await api.decide(ev.characterId, {
        situation: sceneSetting.trim() ? `${lastHeard} (Scene: ${sceneSetting.trim()})` : lastHeard,
        combatMode,
      })
      const cardId = nextIdRef.current++
      setInterjections((prev) => [
        {
          id: cardId,
          timestamp: nowLabel(),
          utterance: lastHeard,
          characterName: ev.characterName,
          combat: combatMode,
          turn,
        },
        ...prev.slice(0, 19),
      ])
      if (speakReplies) {
        const spoken = `${ev.characterName}: ${turn.log.chosenLabel}${turn.roll ? `. ${turn.roll.summary}` : ''}`
        voice.speak(`interject-${cardId}`, spoken)
      }
      await onRefreshCharacterData()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Manual turn failed', 'err')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="dnd-page">
      <div className="dnd-card">
        <div className="dnd-card__head">
          <h3 className="dnd-card__title">
            <Icon name="audio" size={16} />
            Live Scene Listener
          </h3>
          <div className="dnd-row">
            {extInfo && (
              <StatusBadge tone="ok">Firefox Ext v{extInfo.version}</StatusBadge>
            )}
            <StatusBadge tone={voice.listening ? 'danger' : checking ? 'info' : 'neutral'}>
              {voice.listening ? 'Listening' : checking ? 'Evaluating' : 'Standby'}
            </StatusBadge>
            {isFirefox && !extInfo && (
              <a
                href={EXT_XPI_URL}
                className="lib-btn dnd-btn dnd-link-btn"
              >
                <Icon name="download" size={14} />
                Install Firefox Extension
              </a>
            )}
            <button
              type="button"
              className={`lib-btn ${voice.listening ? 'lib-btn--ghost' : 'lib-btn--primary'} dnd-btn`}
              onClick={toggleListening}
            >
              {voice.listening && <span className="dnd-live-pulse" aria-hidden="true" />}
              <Icon name={voice.listening ? 'square' : 'audio'} size={15} />
              {voice.listening ? 'Stop Listening' : 'Start Listening'}
            </button>
            {voice.listening && (
              <button
                type="button"
                className="lib-btn dnd-btn"
                onClick={() => flushPendingSpeech(true)}
              >
                <Icon name="zap" size={14} />
                Check Now
              </button>
            )}
          </div>
        </div>

        {isFirefox && !extInfo && (
          <div className="dnd-lore-box dnd-row dnd-row--between" style={{ marginBottom: 12, borderLeftColor: 'var(--lib-warn)' }}>
            <span>
              Firefox needs the signed DnD Voice extension for live microphone listening. Install it, allow microphone access, and reload this page.
            </span>
            <a href={EXT_XPI_URL} className="lib-btn lib-btn--primary dnd-btn dnd-link-btn">
              <Icon name="download" size={14} />
              Install Firefox Extension
            </a>
          </div>
        )}
        {!voice.canListen && !isFirefox && (
          <div className="dnd-lore-box dnd-row dnd-row--between" style={{ marginBottom: 12, borderLeftColor: 'var(--lib-warn)' }}>
            <span>
              Microphone recognition is not available in this browser context. Use HTTPS in Chrome or Safari, install the Firefox extension, or type table lines below.
            </span>
            <a href={EXT_XPI_URL} className="lib-btn dnd-btn dnd-link-btn">
              <Icon name="download" size={14} />
              Firefox Extension (.xpi)
            </a>
          </div>
        )}
        {voice.error && (
          <div className="dnd-lore-box" style={{ marginBottom: 12, borderLeftColor: 'var(--lib-danger)' }}>
            {voice.error}
          </div>
        )}

        <div className="dnd-form-grid">
          <div>
            <label className="dnd-field-label">Scene Setting (where the party is, mood, active threats)</label>
            <textarea
              className="dnd-textarea"
              aria-label="Scene setting"
              placeholder="Busy afternoon at Toadly's vegetable stand in Central Market. Guards patrol nearby."
              value={sceneSetting}
              onChange={(e) => setSceneSetting(e.target.value)}
            />
          </div>

          <div>
            <label className="dnd-field-label">NPCs Present in Scene ({presentIds.length} active)</label>
            <div className="dnd-row">
              {characters.map((c) => {
                const active = presentIds.includes(c.id)
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`dnd-npc-toggle${active ? ' dnd-npc-toggle--on' : ''}`}
                    onClick={() => toggleCharacter(c.id)}
                  >
                    <Icon name={active ? 'check' : 'plus'} size={13} />
                    <span>{c.name}</span>
                  </button>
                )
              })}
              {characters.length === 0 && (
                <span className="dnd-muted">Create an NPC in the Characters tab first.</span>
              )}
            </div>
          </div>

          <div className="dnd-row dnd-row--between">
            <SegmentedControl<ListenMode>
              ariaLabel="Scene response mode"
              label="Mode:"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'auto', label: 'Auto (RP + Combat)' },
                { value: 'roleplay', label: 'Roleplay Only' },
                { value: 'combat', label: 'Force Combat' },
              ]}
            />

            <div className="dnd-row">
              <label className="dnd-field-label" style={{ margin: 0 }}>
                Jump-in sensitivity ({(thresholdBp / 100).toFixed(0)}%)
              </label>
              <input
                type="range"
                min={3000}
                max={8500}
                step={500}
                aria-label="Jump-in threshold"
                value={thresholdBp}
                onChange={(e) => setThresholdBp(Number(e.target.value))}
                style={{ width: 130 }}
              />
              <Select
                ariaLabel="Cooldown between interjections"
                width={150}
                value={cooldownSec}
                onChange={setCooldownSec}
                options={[
                  { value: '0', label: 'Cooldown: 0s' },
                  { value: '5', label: 'Cooldown: 5s' },
                  { value: '10', label: 'Cooldown: 10s' },
                  { value: '20', label: 'Cooldown: 20s' },
                ]}
              />
            </div>
          </div>

          <div className="dnd-row">
            <label className="dnd-checkbox-row">
              <input
                type="checkbox"
                checked={speakReplies}
                onChange={(e) => setSpeakReplies(e.target.checked)}
              />
              <span>Read NPC actions aloud</span>
            </label>
            <label className="dnd-checkbox-row">
              <input
                type="checkbox"
                checked={keepAwake}
                onChange={(e) => setKeepAwake(e.target.checked)}
              />
              <span>Keep screen awake{wakeLockState === 'held' ? ' (Locked)' : ''}</span>
            </label>
          </div>
        </div>
      </div>

      <div className="dnd-director-grid">
        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="chat" size={16} />
                NPC Interjections & Combat Turns
              </h3>
              <span className="dnd-muted">{interjections.length} logged</span>
            </div>

            {interjections.length === 0 ? (
              <p className="dnd-muted">
                No NPC has jumped in yet. Start listening or enter a table event on the right.
              </p>
            ) : (
              <div className="dnd-list">
                {interjections.map((item) => {
                  const speakingThis = voice.speakingId === `interject-${item.id}`
                  return (
                    <div key={item.id} className="dnd-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                      <div className="dnd-row dnd-row--between">
                        <div className="dnd-row">
                          <strong>{item.characterName}</strong>
                          <StatusBadge tone={item.combat ? 'danger' : 'ok'}>
                            {item.combat ? 'Combat' : 'Roleplay'}
                          </StatusBadge>
                          <StatusBadge tone="info">{item.turn.log.chosenLabel}</StatusBadge>
                          {item.turn.log.fromNodeName && item.turn.log.toNodeName && item.turn.log.fromNodeName !== item.turn.log.toNodeName && (
                            <StatusBadge tone="warn">
                              State: {item.turn.log.fromNodeName} {'->'} {item.turn.log.toNodeName}
                            </StatusBadge>
                          )}
                        </div>
                        <div className="dnd-row">
                          <span className="dnd-muted dnd-mono" style={{ fontSize: 11.5 }}>{item.timestamp}</span>
                          {item.turn.log.dialogue && voice.canSpeak && (
                            <button
                              type="button"
                              className="dnd-icon-btn"
                              onClick={() =>
                                speakingThis
                                  ? voice.stopSpeaking()
                                  : voice.speak(`interject-${item.id}`, item.turn.log.dialogue)
                              }
                            >
                              <Icon name={speakingThis ? 'square' : 'play'} size={12} />
                              {speakingThis ? 'Stop' : 'Speak'}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="dnd-muted" style={{ fontSize: 12 }}>
                        Heard: "{item.utterance}"
                      </div>

                      {item.turn.movementChoice && (
                        <div className="dnd-lore-box" style={{ marginTop: 4 }}>
                          <strong>Movement:</strong> {item.turn.movementChoice}
                        </div>
                      )}

                      {item.turn.roll && (
                        <div className="dnd-roll-box" style={{ marginBottom: 0 }}>
                          <strong>Python Roll ({item.turn.roll.engine}):</strong> {item.turn.roll.summary}
                        </div>
                      )}

                      {item.turn.actionDescription && (
                        <div className="dnd-lore-box" style={{ marginTop: 4 }}>
                          {item.turn.actionDescription}
                        </div>
                      )}

                      <div className="dnd-muted dnd-mono" style={{ fontSize: 11.5 }}>
                        D3 {(item.turn.log.confidenceBp / 100).toFixed(0)}% · {item.turn.log.d3LatencyMs}ms D3
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <div className="dnd-col">
          <div className="dnd-card">
            <div className="dnd-card__head">
              <h3 className="dnd-card__title">
                <Icon name="list" size={16} />
                Heard Table Feed
              </h3>
              {transcript.length > 0 && (
                <button
                  type="button"
                  className="dnd-icon-btn"
                  onClick={() => setTranscript([])}
                >
                  <Icon name="trash" size={12} />
                  Clear
                </button>
              )}
            </div>

            {interimText && (
              <div className="dnd-transcript__interim">Listening: {interimText}</div>
            )}

            <div className="dnd-row" style={{ marginBottom: 10 }}>
              <input
                className="dnd-input"
                style={{ flex: 1 }}
                aria-label="Test table speech or event"
                placeholder="Type or test a spoken line (for example: I slide a gold coin across the table)..."
                value={manualLine}
                onChange={(e) => setManualLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    submitManualLine()
                  }
                }}
              />
              <button type="button" className="lib-btn dnd-btn" onClick={submitManualLine} disabled={checking}>
                <Icon name="send" size={14} />
                Send
              </button>
            </div>

            <div className="dnd-transcript">
              {transcript.length === 0 ? (
                <p className="dnd-muted" style={{ margin: 0 }}>
                  Spoken phrases from your microphone appear here as the table plays.
                </p>
              ) : (
                transcript.map((entry) => (
                  <div key={entry.id} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-row dnd-row--between">
                        <span className="dnd-muted dnd-mono" style={{ fontSize: 11 }}>{entry.timestamp}</span>
                        <StatusBadge
                          tone={
                            entry.status === 'interjected'
                              ? entry.combat ? 'danger' : 'ok'
                              : entry.status === 'checking'
                                ? 'info'
                                : entry.status === 'cooldown'
                                  ? 'warn'
                                  : 'neutral'
                          }
                        >
                          {entry.status === 'interjected'
                            ? `${entry.actorName} (${entry.combat ? 'Combat' : 'Acted'})`
                            : entry.status === 'checking'
                              ? 'Checking...'
                              : entry.status === 'cooldown'
                                ? 'Cooldown'
                                : 'Quiet'}
                        </StatusBadge>
                      </div>
                      <div style={{ fontSize: 13, marginTop: 4 }}>{entry.text}</div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {latestEvals.length > 0 && (
            <div className="dnd-card">
              <div className="dnd-card__head">
                <h3 className="dnd-card__title">
                  <Icon name="shield" size={16} />
                  Last Gate Check
                </h3>
              </div>
              <div className="dnd-list">
                {latestEvals.map((ev) => (
                  <div key={ev.characterId} className="dnd-item">
                    <div className="dnd-item__body">
                      <div className="dnd-item__title">
                        <span>{ev.characterName}</span>
                        <StatusBadge tone={ev.wantsToInterject ? (ev.triggeredCombat ? 'danger' : 'ok') : 'neutral'}>
                          {ev.reactionMode}
                        </StatusBadge>
                      </div>
                      <div className="dnd-item__desc dnd-mono">
                        Score {(ev.interjectScore * 100).toFixed(0)}% · Involves {(ev.involvesNpcProbability * 100).toFixed(0)}% · Combat {(ev.combatProbability * 100).toFixed(0)}%
                      </div>
                    </div>
                    <div className="dnd-row">
                      <button
                        type="button"
                        className="dnd-icon-btn"
                        disabled={checking}
                        onClick={() => void forceNpcTurn(ev, false)}
                      >
                        Act
                      </button>
                      <button
                        type="button"
                        className="dnd-icon-btn dnd-icon-btn--danger"
                        disabled={checking}
                        onClick={() => void forceNpcTurn(ev, true)}
                      >
                        Combat
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
