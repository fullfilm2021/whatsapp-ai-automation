/**
 * Real-time WebSocket Service for Live WhatsApp Events
 */

type WebSocketListener = (data: any) => void

class WebSocketService {
  private ws: WebSocket | null = null
  private listeners: Map<string, Set<WebSocketListener>> = new Map()
  private reconnectTimer: any = null

  private pingTimer: any = null

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const host = window.location.host
    const wsUrl = `${protocol}//${host}/ws`

    try {
      this.ws = new WebSocket(wsUrl)

      this.ws.onopen = () => {
        console.log('[WS] Connected to live event stream')
        this.emit('connection_open', true)

        try {
          const token = localStorage.getItem('jwt_token') || localStorage.getItem('token') || localStorage.getItem('api_key')
          if (token && this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify({ action: 'auth', token }))
          }
        } catch {}

        if (this.pingTimer) clearInterval(this.pingTimer)
        this.pingTimer = setInterval(() => {
          if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
              this.ws.send(JSON.stringify({ action: 'ping' }))
            } catch {}
          }
        }, 20000)
      }

      this.ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data)
          const { event: ev, data } = payload
          if (ev === 'pong') return // keep-alive response
          this.emit(ev, data || payload)
          this.emit('*', payload)
        } catch (e) {
          console.warn('[WS] Parse error', e)
        }
      }

      this.ws.onclose = () => {
        if (this.pingTimer) {
          clearInterval(this.pingTimer)
          this.pingTimer = null
        }
        this.emit('connection_close', false)
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
        this.reconnectTimer = setTimeout(() => this.connect(), 3000)
      }

      this.ws.onerror = () => {
        try { this.ws?.close() } catch (e) {}
      }
    } catch (e) {
      console.warn('[WS] Init failed', e)
    }
  }

  on(event: string, callback: WebSocketListener) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set())
    }
    this.listeners.get(event)!.add(callback)

    return () => {
      this.listeners.get(event)?.delete(callback)
    }
  }

  emit(event: string, data: any) {
    const eventListeners = this.listeners.get(event)
    if (eventListeners) {
      eventListeners.forEach(cb => {
        try { cb(data) } catch (err) { console.error(err) }
      })
    }
  }
}

export const wsService = new WebSocketService()
