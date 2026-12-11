import { useCallback, useEffect, useRef, useState } from 'react'

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SpeechWindow = Window & { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance; SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }

export interface VoiceListenOptions {
  continuous?: boolean
  interimResults?: boolean
  autoRestart?: boolean
  onInterim?: (text: string) => void
  lang?: string
}

/** Browser speech, opt-in only. Recognition may use the browser vendor's online service. */
export function useVoice(scope: string | null = null) {
  const [listening, setListening] = useState(false)
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const recognition = useRef<Recognition | null>(null)
  const generation = useRef(0)
  const utterance = useRef<SpeechSynthesisUtterance | null>(null)
  const shouldContinueRef = useRef(false)
  const resumeAfterSpeakRef = useRef(false)
  const restartTimerRef = useRef<number | null>(null)
  const listenArgsRef = useRef<{ onText: (text: string) => void; options?: VoiceListenOptions } | null>(null)
  const win = typeof window === 'undefined' ? undefined : window as SpeechWindow
  const Constructor = win?.SpeechRecognition ?? win?.webkitSpeechRecognition
  const canListen = !!Constructor && !!win?.isSecureContext
  const canSpeak = !!win?.speechSynthesis && !!win?.SpeechSynthesisUtterance

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
  }, [])

  const stopSpeaking = useCallback(() => {
    generation.current++
    if (utterance.current) window.speechSynthesis?.cancel()
    utterance.current = null
    setSpeakingId(null)
  }, [])

  const abortSessionOnly = useCallback(() => {
    clearRestartTimer()
    const previous = recognition.current
    recognition.current = null
    if (previous) { previous.onresult = null; previous.onend = null; previous.onerror = null; previous.abort() }
    setListening(false)
  }, [clearRestartTimer])

  const cancelListening = useCallback(() => {
    shouldContinueRef.current = false
    resumeAfterSpeakRef.current = false
    listenArgsRef.current = null
    abortSessionOnly()
  }, [abortSessionOnly])

  const startSession = useCallback((onText: (text: string) => void, options?: VoiceListenOptions) => {
    if (!Constructor || !canListen) {
      shouldContinueRef.current = false
      setError('Dictation is unavailable in this browser. Try Chrome or Safari, or your keyboard microphone.')
      return
    }
    abortSessionOnly()
    setError('')
    const session = new Constructor()
    recognition.current = session
    session.lang = options?.lang || navigator.language || 'en-US'
    session.continuous = !!options?.continuous
    session.interimResults = !!options?.interimResults
    session.onresult = event => {
      if (recognition.current !== session) return
      let interim = ''
      let sawFinal = false
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i]
        const text = res[0]?.transcript ?? ''
        if (res.isFinal) {
          sawFinal = true
          if (text.trim()) onText(text)
        } else {
          interim += text
        }
      }
      if (options?.interimResults) {
        if (interim) options.onInterim?.(interim)
        else if (sawFinal) options.onInterim?.('')
      }
    }
    session.onerror = event => {
      if (recognition.current !== session || event.error === 'aborted') return
      if (options?.autoRestart && event.error === 'no-speech') return
      if (event.error === 'not-allowed' || event.error === 'audio-capture' || event.error === 'service-not-allowed') {
        shouldContinueRef.current = false
        resumeAfterSpeakRef.current = false
      }
      const messages: Record<string, string> = {
        'not-allowed': 'Microphone access was denied. Allow it in your browser settings and try again.',
        'audio-capture': 'No microphone is available.',
        'no-speech': 'No speech was detected. Try again.',
        network: 'The speech service could not connect. Check your connection and try again.',
      }
      setError(messages[event.error] ?? `Dictation failed (${event.error}). Try your keyboard microphone.`)
    }
    session.onend = () => {
      if (recognition.current !== session) return
      recognition.current = null
      options?.onInterim?.('')
      if (shouldContinueRef.current && !document.hidden && listenArgsRef.current) {
        clearRestartTimer()
        restartTimerRef.current = window.setTimeout(() => {
          restartTimerRef.current = null
          if (!shouldContinueRef.current || document.hidden || !listenArgsRef.current) return
          const saved = listenArgsRef.current
          startSession(saved.onText, saved.options)
        }, 250)
        return
      }
      setListening(false)
    }
    try {
      session.start()
      setListening(true)
    } catch {
      shouldContinueRef.current = false
      resumeAfterSpeakRef.current = false
      abortSessionOnly()
      setError('Could not start dictation. Check microphone access and try again.')
    }
  }, [Constructor, canListen, abortSessionOnly, clearRestartTimer])

  useEffect(() => {
    const hide = () => { if (document.hidden) { cancelListening(); stopSpeaking() } }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); cancelListening(); stopSpeaking() }
  }, [scope, cancelListening, stopSpeaking])

  const listen = useCallback((onText: (text: string) => void, options?: VoiceListenOptions) => {
    stopSpeaking()
    resumeAfterSpeakRef.current = false
    shouldContinueRef.current = !!options?.autoRestart
    listenArgsRef.current = options?.autoRestart ? { onText, options } : null
    startSession(onText, options)
  }, [startSession, stopSpeaking])

  const stopListening = useCallback(() => {
    shouldContinueRef.current = false
    resumeAfterSpeakRef.current = false
    listenArgsRef.current = null
    clearRestartTimer()
    recognition.current?.stop()
  }, [clearRestartTimer])

  const speak = useCallback((id: string, text: string) => {
    const wasAutoRestarting = shouldContinueRef.current && !!listenArgsRef.current
    resumeAfterSpeakRef.current = wasAutoRestarting
    shouldContinueRef.current = false
    abortSessionOnly()
    stopSpeaking()
    setError('')
    const maybeResume = () => {
      if (resumeAfterSpeakRef.current && listenArgsRef.current && !document.hidden) {
        resumeAfterSpeakRef.current = false
        shouldContinueRef.current = true
        const saved = listenArgsRef.current
        startSession(saved.onText, saved.options)
      }
    }
    if (!canSpeak) {
      setError('Read aloud is unavailable on this device.')
      maybeResume()
      return
    }
    const chunks = speechChunks(text)
    if (!chunks.length) {
      maybeResume()
      return
    }
    const run = generation.current
    setSpeakingId(id)
    let index = 0
    const next = () => {
      if (generation.current !== run) return
      if (index === chunks.length) {
        utterance.current = null
        setSpeakingId(null)
        maybeResume()
        return
      }
      const item = new SpeechSynthesisUtterance(chunks[index++])
      utterance.current = item
      item.lang = navigator.language || 'en-US'
      item.onend = next
      item.onerror = event => {
        if (generation.current !== run) return
        stopSpeaking()
        if (event.error !== 'canceled' && event.error !== 'interrupted') setError('Read aloud failed. Check that a speech voice is installed.')
        maybeResume()
      }
      window.speechSynthesis.speak(item)
    }
    next()
  }, [canSpeak, abortSessionOnly, stopSpeaking, startSession])

  return { canListen, canSpeak, listening, speakingId, error, listen,
    stopListening, cancelListening, speak, stopSpeaking }
}

/** Short utterances avoid browser limits on long replies. Whitespace is preserved between chunks. */
export function speechChunks(text: string): string[] {
  return text.trim().match(/.{1,240}(?:\s|$)|.{1,240}/gs)?.map(part => part.trim()).filter(Boolean) ?? []
}

/** Read rendered prose without speaking link destinations or markup. Never attaches HTML to the page. */
export function speechTextFromHtml(html: string): string {
  const document = new DOMParser().parseFromString(html, 'text/html')
  document.querySelectorAll('script,style,pre,button').forEach(node => node.remove())
  document.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,tr,blockquote,br').forEach(node => node.append('\n'))
  return document.body.textContent?.trim() ?? ''
}
