import { useState, useEffect, useRef, useMemo, Fragment } from "react"
import { useSearchParams } from "react-router-dom"
import {
  Send,
  Bot,
  Search,
  CheckCheck,
  Smartphone,
  Phone,
  Paperclip,
  Smile,
  RefreshCw,
  ArrowLeft,
  Image as ImageIcon,
  FileText,
  Plus,
  X,
  Sparkles,
  Clock,
  MessageSquare,
  Download,
  Eye,
  AlertCircle,
  ChevronDown,
  ArrowDown,
  Mic,
  MapPin,
  MessageSquareQuote,
  UploadCloud,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Hash,
  Copy,
  Check,
  Calendar
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { wsService } from "@/lib/websocket"
import { toast } from "sonner"
import { modalAlert, modalConfirm } from "@/components/ui/modal-alert"
import EmojiPicker, { Theme, EmojiStyle, type EmojiClickData } from "emoji-picker-react"
import { WhatsAppMarkdown, cleanWhatsAppMarkdown } from "@/components/chat/WhatsAppMarkdown"
import { GeminiMemoryFacts } from "@/components/chat/GeminiMemoryFacts"

export interface LiveConversation {
  phoneNumber: string
  sessionId: string | null
  lastMessage: string
  lastRole?: "user" | "model"
  lastTime: string | Date
  totalMessages?: number
  isAiPaused?: boolean
  userSummary?: string | null
  contactName?: string | null
  imgUrl?: string | null
}

export interface LiveMessage {
  id: number | string
  session_id?: string
  phone_number?: string
  message_id?: string | null
  message_timestamp?: number | null
  role: "user" | "model" | "assistant"
  message_type?: string
  message: string
  file_path?: string | null
  file_name?: string | null
  mime_type?: string | null
  file_size?: number | null
  quoted_message_id?: string | null
  created_at?: string | Date
  status?: "pending" | "sent" | "delivered" | "read"
}

export interface ActiveSessionInfo {
  sessionId: string
  phoneNumber?: string
  name?: string
  status?: string
}

export interface PendingMediaItem {
  id: string
  file: File
  previewUrl: string
  caption: string
  type: "image" | "video" | "audio" | "document"
}

export function LiveChat() {
  const [searchParams] = useSearchParams()
  const urlSessionId = searchParams.get("sessionId")
  const urlPhone = searchParams.get("phone") || searchParams.get("number")

  // State
  const [conversations, setConversations] = useState<LiveConversation[]>([])
  const [activeContact, setActiveContact] = useState<LiveConversation | null>(null)
  const [messages, setMessages] = useState<LiveMessage[]>([])
  const [inputText, setInputText] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [activeSessions, setActiveSessions] = useState<ActiveSessionInfo[]>([])
  const [sessionFilter, setSessionFilter] = useState<string>(urlSessionId || "all")
  const [senderSessionId, setSenderSessionId] = useState<string>("")
  const [loadingChats, setLoadingChats] = useState(false)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false)

  // AI & Customer Metadata
  const [isAiPaused, setIsAiPaused] = useState(false)
  const [userSummary, setUserSummary] = useState<string | null>(null)
  const [officeCustomer, setOfficeCustomer] = useState<any | null>(null)

  // Modals
  const [newChatModalOpen, setNewChatModalOpen] = useState(false)
  const [newChatNumber, setNewChatNumber] = useState(urlPhone || "")
  const [newChatInitialText, setNewChatInitialText] = useState("")
  const [newChatSession, setNewChatSession] = useState("")

  const [summaryModalOpen, setSummaryModalOpen] = useState(false)
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; title?: string } | null>(null)

  // Media Attachment Upload & Pro Multiple Files Preview
  const [mediaModalOpen, setMediaModalOpen] = useState(false)
  const [mediaItems, setMediaItems] = useState<PendingMediaItem[]>([])
  const [activeMediaIndex, setActiveMediaIndex] = useState(0)
  const [mediaSending, setMediaSending] = useState(false)
  const [mediaSendingProgress, setMediaSendingProgress] = useState("")
  const [isDragging, setIsDragging] = useState(false)
  const [showEmojiBar, setShowEmojiBar] = useState(false)
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [sessionFilterDropdownOpen, setSessionFilterDropdownOpen] = useState(false)
  const [senderDropdownOpen, setSenderDropdownOpen] = useState(false)
  const [isDarkTheme, setIsDarkTheme] = useState(() => document.documentElement.classList.contains("dark"))

  // Message ID Display & Copy State
  const [showMsgIds, setShowMsgIds] = useState(() => {
    try {
      return localStorage.getItem("wa_show_msg_ids") === "true"
    } catch {
      return false
    }
  })
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null)

  const handleCopyMsgId = (e: React.MouseEvent, idToCopy: string) => {
    e.stopPropagation()
    try {
      navigator.clipboard.writeText(idToCopy)
      setCopiedMsgId(idToCopy)
      toast.success(`Copied Message ID: ${idToCopy}`)
      setTimeout(() => {
        setCopiedMsgId(null)
      }, 1800)
    } catch (err) {
      toast.error("Failed to copy ID to clipboard")
    }
  }

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDarkTheme(document.documentElement.classList.contains("dark"))
    })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    return () => observer.disconnect()
  }, [])

  // Refs for scroll and state tracking
  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const messagesRef = useRef<LiveMessage[]>([])
  messagesRef.current = messages
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewFileInputRef = useRef<HTMLInputElement>(null)
  const addMoreFileInputRef = useRef<HTMLInputElement>(null)
  const dragCounterRef = useRef(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const emojiPickerRef = useRef<HTMLDivElement>(null)
  const sessionFilterRef = useRef<HTMLDivElement>(null)
  const senderDropdownRef = useRef<HTMLDivElement>(null)
  const loadedMessageIds = useRef<Set<string | number>>(new Set())

  // Quick Pre-set Text Responses (Icon/CSS driven, no emojis)
  const quickReplies = ["Thank you!", "We are checking.", "Payment received.", "Please share details.", "Noted.", "All done!"]

  // Close floating popups & dropdowns on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(target)) {
        setShowEmojiPicker(false)
      }
      if (sessionFilterRef.current && !sessionFilterRef.current.contains(target)) {
        setSessionFilterDropdownOpen(false)
      }
      if (senderDropdownRef.current && !senderDropdownRef.current.contains(target)) {
        setSenderDropdownOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
    }
  }, [])

  // Insert emoji at cursor position and retain focus (like original WhatsApp)
  const handleEmojiSelect = (emojiData: EmojiClickData) => {
    const input = inputRef.current
    if (input) {
      const start = input.selectionStart ?? inputText.length
      const end = input.selectionEnd ?? inputText.length
      const updated = inputText.substring(0, start) + emojiData.emoji + inputText.substring(end)
      setInputText(updated)
      setTimeout(() => {
        input.focus()
        input.setSelectionRange(start + emojiData.emoji.length, start + emojiData.emoji.length)
      }, 10)
    } else {
      setInputText((prev) => prev + emojiData.emoji)
    }
  }

  // Auto-resize message textarea as content grows or resets (1 line up to 5-6 lines)
  useEffect(() => {
    const textarea = inputRef.current
    if (textarea) {
      textarea.style.height = "auto"
      const newHeight = Math.min(Math.max(textarea.scrollHeight, 40), 160)
      textarea.style.height = `${newHeight}px`
    }
  }, [inputText])

  // Determine if user is currently near bottom of message container
  const isAtBottom = () => {
    const el = messagesContainerRef.current
    if (!el) return true
    return el.scrollHeight - el.scrollTop - el.clientHeight <= 120
  }

  // Controlled scroll to bottom
  const scrollToBottom = (behavior: ScrollBehavior = "smooth", force = false) => {
    const el = messagesContainerRef.current
    if (!el) return
    if (force || isAtBottom()) {
      el.scrollTo({ top: el.scrollHeight, behavior })
      setShowScrollBottomBtn(false)
    }
  }

  const handleScroll = () => {
    if (isAtBottom()) {
      setShowScrollBottomBtn(false)
    } else {
      setShowScrollBottomBtn(true)
    }
  }

  // Format file size for media preview and badges
  const formatFileSize = (bytes?: number | null): string => {
    if (!bytes || bytes <= 0) return "0 B"
    const k = 1024
    const sizes = ["B", "KB", "MB", "GB"]
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
  }

  // Determine file kind
  const getMediaFileType = (file: File): "image" | "video" | "audio" | "document" => {
    if (file.type.startsWith("image/")) return "image"
    if (file.type.startsWith("video/")) return "video"
    if (file.type.startsWith("audio/")) return "audio"
    return "document"
  }

  // Open / Add files to WhatsApp Web Pro Media Preview (Multiple Files Support)
  const addFilesToMediaPreview = (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!list.length) return

    const newItems: PendingMediaItem[] = list.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      caption: "",
      type: getMediaFileType(file)
    }))

    setMediaItems((prev) => {
      const combined = [...prev, ...newItems]
      if (prev.length === 0) {
        setActiveMediaIndex(0)
      }
      return combined
    })
    setMediaModalOpen(true)
  }

  // Remove individual file from pending list
  const removeMediaItem = (index: number) => {
    setMediaItems((prev) => {
      const itemToRemove = prev[index]
      if (itemToRemove?.previewUrl) {
        URL.revokeObjectURL(itemToRemove.previewUrl)
      }
      const next = prev.filter((_, i) => i !== index)
      if (next.length === 0) {
        setMediaModalOpen(false)
        setActiveMediaIndex(0)
      } else if (activeMediaIndex >= next.length) {
        setActiveMediaIndex(next.length - 1)
      }
      return next
    })
  }

  // Clean close of media preview modal and URL release
  const closeMediaModal = () => {
    mediaItems.forEach((item) => {
      if (item.previewUrl) {
        URL.revokeObjectURL(item.previewUrl)
      }
    })
    setMediaItems([])
    setActiveMediaIndex(0)
    setMediaSendingProgress("")
    setMediaModalOpen(false)
  }

  // Update caption of active media item
  const updateActiveCaption = (caption: string) => {
    setMediaItems((prev) =>
      prev.map((item, idx) => (idx === activeMediaIndex ? { ...item, caption } : item))
    )
  }

  // Revoke all object URLs on unmount
  useEffect(() => {
    return () => {
      mediaItems.forEach((item) => {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl)
        }
      })
    }
  }, [mediaItems])

  // Drag and Drop Event Handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current += 1
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      const hasFiles = Array.from(e.dataTransfer.items).some((item) => item.kind === "file")
      if (hasFiles) {
        setIsDragging(true)
      }
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = "copy"
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current -= 1
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0
      setIsDragging(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounterRef.current = 0
    setIsDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToMediaPreview(e.dataTransfer.files)
    }
  }

  // Clipboard Paste (Ctrl+V) & Escape Key Listeners (WhatsApp Web Style)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      // Intercept file/image paste when an active contact is selected and modal not already sending
      if (!activeContact || mediaSending) return

      const items = e.clipboardData?.items
      if (!items) return

      const files: File[] = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === "file") {
          const file = item.getAsFile()
          if (file) {
            files.push(file)
          }
        }
      }

      if (files.length > 0) {
        e.preventDefault()
        addFilesToMediaPreview(files)
      }
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && mediaModalOpen && !mediaSending) {
        closeMediaModal()
      } else if (mediaModalOpen && !mediaSending && mediaItems.length > 1) {
        if (e.key === "ArrowLeft") {
          setActiveMediaIndex((prev) => (prev > 0 ? prev - 1 : mediaItems.length - 1))
        } else if (e.key === "ArrowRight") {
          setActiveMediaIndex((prev) => (prev < mediaItems.length - 1 ? prev + 1 : 0))
        }
      }
    }

    window.addEventListener("paste", handlePaste)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("paste", handlePaste)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [activeContact, mediaModalOpen, mediaSending, mediaItems])

  // 1. Fetch All User Sessions directly from /api/sessions
  const loadSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.data || res.data?.sessions || res.data || []
      if (Array.isArray(list) && list.length > 0) {
        const mapped: ActiveSessionInfo[] = list.map((s: any) => ({
          sessionId: s.session_id || s.sessionId || s.id,
          phoneNumber: s.phone_number || s.phoneNumber,
          name: s.name,
          status: s.status || "DISCONNECTED"
        }))

        setActiveSessions((prev) => {
          const map = new Map<string, ActiveSessionInfo>()
          prev.forEach((item) => map.set(item.sessionId, item))
          mapped.forEach((item) => map.set(item.sessionId, item))
          return Array.from(map.values())
        })

        if (!senderSessionId) {
          const online = mapped.find(
            (s) => s.status === "CONNECTED" || s.status === "connected" || s.status === "ONLINE"
          )
          setSenderSessionId((online || mapped[0]).sessionId)
        }
      }
    } catch (err) {
      console.warn("[LiveChat] Failed to load sessions list", err)
    }
  }

  // 2. Fetch Conversations & Active Sessions
  const fetchConversations = async (showLoading = true) => {
    if (showLoading) setLoadingChats(true)
    try {
      const url =
        sessionFilter && sessionFilter !== "all"
          ? `/chats/live/conversations?sessionId=${encodeURIComponent(sessionFilter)}`
          : "/chats/live/conversations"

      const res = await api.get(url)
      const payload = res.data?.data || res.data || {}
      const convList: LiveConversation[] = Array.isArray(payload)
        ? payload
        : payload.conversations || []
      const sessList: ActiveSessionInfo[] = payload.activeSessions || []

      setConversations(convList)
      if (sessList.length > 0) {
        setActiveSessions((prev) => {
          const map = new Map<string, ActiveSessionInfo>()
          prev.forEach((s) => map.set(s.sessionId, s))
          sessList.forEach((s) => map.set(s.sessionId, s))
          return Array.from(map.values())
        })

        if (!senderSessionId) {
          const firstOnline = sessList.find(
            (s) => s.status === "CONNECTED" || s.status === "connected" || s.status === "ONLINE"
          )
          setSenderSessionId((firstOnline || sessList[0]).sessionId)
        }
      }

      // Handle direct URL query param auto-selection
      if (urlPhone && !activeContact) {
        const cleanTarget = urlPhone.replace(/[^0-9]/g, "")
        const matched = convList.find((c) => {
          const cNum = String(c.phoneNumber).replace(/[^0-9]/g, "")
          return cNum === cleanTarget || cNum.includes(cleanTarget) || cleanTarget.includes(cNum)
        })
        if (matched) {
          selectContact(matched)
        } else {
          const temp: LiveConversation = {
            phoneNumber: cleanTarget,
            sessionId: sessionFilter !== "all" ? sessionFilter : null,
            lastMessage: "Direct chat opened",
            lastTime: new Date(),
            contactName: `+${cleanTarget}`,
            isAiPaused: false
          }
          selectContact(temp)
        }
      } else if (!activeContact && convList.length > 0 && window.innerWidth >= 768) {
        selectContact(convList[0])
      }
    } catch (err) {
      console.warn("[LiveChat] Failed to load conversations", err)
    } finally {
      if (showLoading) setLoadingChats(false)
    }
  }

  // Select contact & auto-align sender session
  const selectContact = (contact: LiveConversation) => {
    setActiveContact(contact)
    // Automatically match the sender session to the session of this conversation!
    if (contact.sessionId) {
      setSenderSessionId(contact.sessionId)
    }
  }

  // 3. Fetch Messages for Active Contact
  const fetchMessages = async (contact: LiveConversation, isInitial = false) => {
    if (!contact?.phoneNumber) return
    if (isInitial) setLoadingMessages(true)

    try {
      const targetSession =
        sessionFilter && sessionFilter !== "all"
          ? sessionFilter
          : contact.sessionId || senderSessionId || ""

      const url = targetSession
        ? `/chats/live/messages/${encodeURIComponent(contact.phoneNumber)}?sessionId=${encodeURIComponent(targetSession)}`
        : `/chats/live/messages/${encodeURIComponent(contact.phoneNumber)}`

      const res = await api.get(url)
      const payload = res.data?.data || res.data || {}
      const rawMessages: LiveMessage[] = payload.messages || []

      // Strictly sort messages chronologically: Oldest (Top) -> Newest (Bottom)
      const sortedMessages: LiveMessage[] = [...rawMessages].sort((a, b) => {
        const getTs = (m: LiveMessage) => {
          const t = m.message_timestamp || m.created_at
          const d = parseMessageDate(t)
          return d ? d.getTime() : 0
        }
        const diff = getTs(a) - getTs(b)
        if (diff !== 0) return diff
        return Number(a.id || 0) - Number(b.id || 0)
      })

      setIsAiPaused(Boolean(payload.isAiPaused || contact.isAiPaused))
      setUserSummary(payload.userSummary || contact.userSummary || null)
      setOfficeCustomer(payload.officeCustomer || null)

      // Guard against unnecessary re-renders when polling hasn't changed anything
      const currentList = messagesRef.current
      const isUnchanged =
        !isInitial &&
        currentList.length === sortedMessages.length &&
        (sortedMessages.length === 0 ||
          (currentList[currentList.length - 1]?.id === sortedMessages[sortedMessages.length - 1]?.id &&
            currentList[currentList.length - 1]?.message === sortedMessages[sortedMessages.length - 1]?.message))

      if (!isUnchanged) {
        const wasBottom = isAtBottom()

        const newIds = new Set<string | number>()
        sortedMessages.forEach((m) => {
          if (m.id) newIds.add(m.id)
          if (m.message_id) newIds.add(m.message_id)
        })
        loadedMessageIds.current = newIds
        setMessages(sortedMessages)

        if (isInitial) {
          // On switching contacts: jump straight to bottom
          setTimeout(() => scrollToBottom("auto", true), 60)
        } else if (wasBottom) {
          // In background poll: only scroll if the user was ALREADY at the bottom
          setTimeout(() => scrollToBottom("smooth", true), 60)
        } else {
          // If user scrolled up reading history, don't yank them down!
          setShowScrollBottomBtn(true)
        }
      }
    } catch (err) {
      console.warn("[LiveChat] Failed to fetch messages", err)
    } finally {
      if (isInitial) setLoadingMessages(false)
    }
  }

  // Mount Effect
  useEffect(() => {
    loadSessions()
    fetchConversations(true)
  }, [sessionFilter])

  // Contact Change Effect
  useEffect(() => {
    if (activeContact) {
      fetchMessages(activeContact, true)
    } else {
      setMessages([])
    }
  }, [activeContact?.phoneNumber])

  // 4. Real-Time WebSocket & Silent Background Polling
  useEffect(() => {
    const unsub = wsService.on("new_chat_message", (data: any) => {
      if (!data) return
      const rawPhone = String(data.phoneNumber || data.phone || data.from || "").replace(/[^0-9]/g, "")
      const currentPhone = activeContact
        ? String(activeContact.phoneNumber).replace(/[^0-9]/g, "")
        : ""

      // 1. If message belongs to active contact, append to stream
      if (
        currentPhone &&
        rawPhone &&
        (currentPhone === rawPhone || currentPhone.includes(rawPhone) || rawPhone.includes(currentPhone))
      ) {
        const msgId = data.id || data.message_id || Date.now()
        if (!loadedMessageIds.current.has(msgId)) {
          loadedMessageIds.current.add(msgId)
          const newMsg: LiveMessage = {
            id: msgId,
            session_id: data.sessionId || data.session_id,
            phone_number: data.phoneNumber,
            message_id: data.message_id,
            role: data.role || (data.fromMe ? "model" : "user"),
            message_type: data.message_type || "text",
            message: data.message || data.text || "",
            file_path: data.file_path,
            file_name: data.file_name,
            mime_type: data.mime_type,
            file_size: data.file_size,
            created_at: data.created_at || new Date(),
            status: "delivered"
          }

          const wasBottom = isAtBottom()
          setMessages((prev) => [...prev, newMsg])

          if (wasBottom) {
            setTimeout(() => scrollToBottom("smooth", true), 60)
          } else {
            setShowScrollBottomBtn(true)
          }
        }
      }

      // 2. Update conversation preview dynamically in the list
      setConversations((prev) => {
        const idx = prev.findIndex((c) => {
          const cDigits = String(c.phoneNumber).replace(/[^0-9]/g, "")
          return cDigits === rawPhone || (rawPhone && (cDigits.includes(rawPhone) || rawPhone.includes(cDigits)))
        })

        if (idx !== -1) {
          const updated = [...prev]
          const existing = updated[idx]
          const refreshed: LiveConversation = {
            ...existing,
            lastMessage: data.message || data.text || existing.lastMessage,
            lastTime: new Date(),
            lastRole: data.role || (data.fromMe ? "model" : "user")
          }
          updated.splice(idx, 1)
          return [refreshed, ...updated]
        } else {
          // Contact not in list yet, silent refresh
          fetchConversations(false)
          return prev
        }
      })
    })

    // Background incremental polling fallback (every 3.5s)
    const pollTimer = setInterval(() => {
      fetchConversations(false)
      if (activeContact) {
        fetchMessages(activeContact, false)
      }
    }, 3500)

    return () => {
      unsub()
      clearInterval(pollTimer)
    }
  }, [activeContact, sessionFilter])

  // 5. Send Live Text Message
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const textToSend = inputText.trim()
    if (!textToSend || !activeContact || isSending) return

    const targetSession =
      senderSessionId ||
      activeContact.sessionId ||
      (sessionFilter !== "all" ? sessionFilter : "")

    const tempId = `temp-${Date.now()}`
    const tempMsg: LiveMessage = {
      id: tempId,
      session_id: targetSession,
      phone_number: activeContact.phoneNumber,
      role: "model",
      message: textToSend,
      message_type: "text",
      created_at: new Date(),
      status: "pending"
    }

    setMessages((prev) => [...prev, tempMsg])
    setInputText("")
    setIsSending(true)

    // User action always forces scroll to bottom
    setTimeout(() => scrollToBottom("smooth", true), 50)

    try {
      await api.post("/chats/live/send", {
        sessionId: targetSession,
        phoneNumber: activeContact.phoneNumber,
        message: textToSend
      })

      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, status: "delivered" } : m))
      )

      setConversations((prev) =>
        prev.map((c) =>
          c.phoneNumber === activeContact.phoneNumber
            ? { ...c, lastMessage: textToSend, lastTime: new Date(), lastRole: "model" }
            : c
        )
      )
    } catch (err: any) {
      console.error("[LiveChat] Failed to send message:", err)
      modalAlert({
        title: "Send Failed",
        message: err.message || "Failed to dispatch message through WhatsApp.",
        type: "danger"
      })
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
    } finally {
      setIsSending(false)
    }
  }

  // 6. Send Live Media Messages (Multiple Files Support)
  const handleSendMedia = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    if (mediaItems.length === 0 || !activeContact || mediaSending) return

    setMediaSending(true)
    setMediaSendingProgress(`Preparing ${mediaItems.length} ${mediaItems.length === 1 ? "file" : "files"}...`)

    try {
      const targetSession =
        senderSessionId ||
        activeContact.sessionId ||
        (sessionFilter !== "all" ? sessionFilter : "")

      const formData = new FormData()
      formData.append("phoneNumber", activeContact.phoneNumber)
      if (targetSession) formData.append("sessionId", targetSession)

      // Append all selected files
      mediaItems.forEach((item) => {
        formData.append("files", item.file)
      })

      // Send captions array
      const captionsArray = mediaItems.map((item) => item.caption.trim())
      formData.append("captions", JSON.stringify(captionsArray))
      // Backwards compatibility fields
      formData.append("caption", captionsArray[0] || "")
      formData.append("type", mediaItems[0]?.type || "document")

      setMediaSendingProgress(`Sending ${mediaItems.length} ${mediaItems.length === 1 ? "file" : "files"} to WhatsApp...`)
      await api.postForm("/chats/live/send-media", formData)

      closeMediaModal()

      // Reload messages thread and scroll to bottom
      await fetchMessages(activeContact, false)
      setTimeout(() => scrollToBottom("smooth", true), 80)
      await fetchConversations(false)
    } catch (err: any) {
      console.error("[LiveChat] Failed to send media:", err)
      modalAlert({
        title: "Media Upload Failed",
        message: err.message || "Could not transmit media to WhatsApp.",
        type: "danger"
      })
    } finally {
      setMediaSending(false)
      setMediaSendingProgress("")
    }
  }

  // 7. Toggle AI Auto-Reply
  const toggleAiForContact = async () => {
    if (!activeContact) return
    const nextPaused = !isAiPaused

    try {
      await api.post("/chats/live/toggle-ai", {
        phoneNumber: activeContact.phoneNumber,
        pause: nextPaused
      })

      setIsAiPaused(nextPaused)
      setActiveContact((prev) => (prev ? { ...prev, isAiPaused: nextPaused } : null))
      setConversations((prev) =>
        prev.map((c) =>
          c.phoneNumber === activeContact.phoneNumber ? { ...c, isAiPaused: nextPaused } : c
        )
      )
    } catch (err: any) {
      console.error("[LiveChat] Toggle AI failed:", err)
      modalAlert({
        title: "AI Toggle Error",
        message: err.message || "Failed to update AI state for this number.",
        type: "danger"
      })
    }
  }

  // 8. Start New Live Chat
  const handleStartNewChat = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanDigits = newChatNumber.replace(/[^0-9]/g, "")
    if (!cleanDigits || cleanDigits.length < 8) {
      modalAlert({
        title: "Invalid Number",
        message: "Please enter a valid WhatsApp phone number with country code (e.g. 919830000000).",
        type: "warning"
      })
      return
    }

    const targetSession = newChatSession || senderSessionId || (activeSessions[0]?.sessionId || "")

    if (newChatInitialText.trim()) {
      try {
        await api.post("/chats/live/send", {
          sessionId: targetSession,
          phoneNumber: cleanDigits,
          message: newChatInitialText.trim()
        })
      } catch (err: any) {
        console.warn("Initial message send warning", err)
      }
    }

    const newContact: LiveConversation = {
      phoneNumber: cleanDigits,
      sessionId: targetSession || null,
      lastMessage: newChatInitialText.trim() || "Started new conversation",
      lastTime: new Date(),
      lastRole: "model",
      contactName: `+${cleanDigits}`,
      isAiPaused: false
    }

    setConversations((prev) => [newContact, ...prev.filter((c) => c.phoneNumber !== cleanDigits)])
    selectContact(newContact)
    setNewChatModalOpen(false)
    setNewChatNumber("")
    setNewChatInitialText("")
  }

  // Filtered Conversations List
  const filteredConversations = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return conversations
    return conversations.filter(
      (c) =>
        (c.contactName && c.contactName.toLowerCase().includes(q)) ||
        c.phoneNumber.includes(q) ||
        (c.lastMessage && c.lastMessage.toLowerCase().includes(q))
    )
  }, [conversations, searchQuery])

  // Date and Time Helpers for WhatsApp date grouping
  const parseMessageDate = (timestamp: string | number | Date | null | undefined): Date | null => {
    if (!timestamp) return null
    try {
      if (typeof timestamp === "number") {
        const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp
        const d = new Date(ms)
        return isNaN(d.getTime()) ? null : d
      }
      if (timestamp instanceof Date) {
        return isNaN(timestamp.getTime()) ? null : timestamp
      }
      if (typeof timestamp === "string") {
        if (/^\d+$/.test(timestamp)) {
          const num = Number(timestamp)
          const ms = num < 1e11 ? num * 1000 : num
          const d = new Date(ms)
          return isNaN(d.getTime()) ? null : d
        }
        const d = new Date(timestamp)
        return isNaN(d.getTime()) ? null : d
      }
      return null
    } catch {
      return null
    }
  }

  const getMessageDateKey = (timestamp: string | number | Date | null | undefined): string => {
    const d = parseMessageDate(timestamp)
    if (!d) return ""
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  }

  const formatMessageDateGroup = (timestamp: string | number | Date | null | undefined): string => {
    const d = parseMessageDate(timestamp)
    if (!d) return ""

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfMsgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const diffDays = Math.round((startOfToday - startOfMsgDay) / (1000 * 60 * 60 * 24))

    if (diffDays === 0) return "Today"
    if (diffDays === 1) return "Yesterday"

    return d.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric"
    })
  }

  // Helper for conversation list timestamps (sidebar)
  const formatConversationTime = (time: string | number | Date | null | undefined) => {
    const d = parseMessageDate(time)
    if (!d) return ""

    const now = new Date()
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
    const startOfMsgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const diffDays = Math.round((startOfToday - startOfMsgDay) / (1000 * 60 * 60 * 24))

    if (diffDays === 0) {
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    }
    if (diffDays === 1) {
      return "Yesterday"
    }
    if (diffDays > 1 && diffDays < 7) {
      return d.toLocaleDateString("en-US", { weekday: "short" })
    }
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" })
  }

  // Helper to format timestamps for individual message bubbles
  const formatTime = (time: string | number | Date | null | undefined) => {
    const d = parseMessageDate(time)
    if (!d) return ""
    try {
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    } catch {
      return ""
    }
  }

  // Helper for message text snippets in sidebar
  const formatSidebarSnippet = (msg: string) => {
    if (!msg) return "No messages yet"
    if (msg.includes("Sent a photo") || msg.toLowerCase().includes("sent a photo")) return "Photo"
    if (msg.includes("Sent a document") || msg.toLowerCase().includes("sent a document")) return "Document"
    if (msg.includes("Sent a voice note") || msg.toLowerCase().includes("sent a voice note")) return "Voice note"
    return cleanWhatsAppMarkdown(msg)
  }

  // Selected session helper
  const currentSenderSession = activeSessions.find((s) => s.sessionId === senderSessionId)
  const selectedFilterSession = activeSessions.find((s) => s.sessionId === sessionFilter)

  return (
    <div className="h-full w-full flex-1 min-h-0 rounded-none sm:rounded-2xl border-0 sm:border border-slate-200 dark:border-border/40 bg-[#efeae2] dark:bg-[#0b141a] text-slate-800 dark:text-[#e9edef] overflow-hidden flex flex-col md:flex-row shadow-2xl animate-in fade-in-50 duration-200">
      {/* ========================================================================= */}
      {/* LEFT COLUMN: CONVERSATION LIST & SESSION FILTER                           */}
      {/* ========================================================================= */}
      <div
        className={`w-full md:w-80 lg:w-96 border-r border-slate-200 dark:border-white/10 flex flex-col bg-[#f0f2f5] dark:bg-[#111b21] shrink-0 h-full min-h-0 ${
          activeContact ? "hidden md:flex" : "flex"
        }`}
      >
        {/* Top Control Bar */}
        <div className="p-3 border-b border-slate-200 dark:border-white/10 space-y-2.5 bg-white/70 dark:bg-[#202c33]/50">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#00a884]/20 border border-[#00a884]/40 flex items-center justify-center text-[#00a884]">
                <MessageSquare className="w-4 h-4" />
              </div>
              <h2 className="font-bold text-sm tracking-tight text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>Live Chat</span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 font-normal">
                  ({filteredConversations.length})
                </span>
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setNewChatModalOpen(true)}
                className="h-7 text-xs px-2.5 gap-1 border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                title="Start New Live Chat"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </Button>

              <button
                onClick={() => fetchConversations(true)}
                disabled={loadingChats}
                className="p-1.5 rounded-lg hover:bg-slate-200/50 dark:hover:bg-white/5 text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white transition-colors cursor-pointer"
                title="Refresh Conversations"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingChats ? "animate-spin text-emerald-400" : ""}`} />
              </button>
            </div>
          </div>

          {/* Session Filter Custom Dropdown with Colorful Green/Red Dots */}
          <div className="relative" ref={sessionFilterRef}>
            <button
              type="button"
              onClick={() => setSessionFilterDropdownOpen(!sessionFilterDropdownOpen)}
              className="w-full flex items-center justify-between text-xs font-mono font-medium bg-white dark:bg-[#202c33] hover:bg-slate-50 dark:hover:bg-[#2a3942] border border-slate-200 dark:border-white/10 text-slate-800 dark:text-zinc-200 rounded-xl px-2.5 py-2 cursor-pointer transition-colors shadow-2xs"
            >
              <div className="flex items-center gap-2 truncate">
                {selectedFilterSession ? (
                  <>
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        selectedFilterSession.status === "CONNECTED" ||
                        selectedFilterSession.status === "ONLINE" ||
                        selectedFilterSession.status === "connected"
                          ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse"
                          : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                      }`}
                    />
                    <span className="truncate">
                      {selectedFilterSession.phoneNumber
                        ? `+${selectedFilterSession.phoneNumber.replace("+", "")}`
                        : selectedFilterSession.name || selectedFilterSession.sessionId.substring(0, 10)}
                    </span>
                  </>
                ) : (
                  <>
                    <Phone className="w-3.5 h-3.5 text-[#00a884] shrink-0" />
                    <span>All WhatsApp Accounts ({activeSessions.length})</span>
                  </>
                )}
              </div>
              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 dark:text-zinc-400 shrink-0 transition-transform duration-200 ${sessionFilterDropdownOpen ? "rotate-180" : ""}`} />
            </button>

            {sessionFilterDropdownOpen && (
              <div className="absolute top-full mt-1.5 left-0 right-0 z-40 bg-white dark:bg-[#111b21] border border-slate-200 dark:border-white/10 rounded-xl shadow-2xl overflow-hidden py-1 max-h-60 overflow-y-auto animate-in fade-in-50 zoom-in-95 duration-100">
                <button
                  type="button"
                  onClick={() => {
                    setSessionFilter("all")
                    setSessionFilterDropdownOpen(false)
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left cursor-pointer transition-colors ${
                    sessionFilter === "all" ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/5"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-[#00a884]" />
                    <span>All WhatsApp Accounts</span>
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-zinc-300">
                    {activeSessions.length}
                  </span>
                </button>

                <div className="h-px bg-slate-100 dark:bg-white/10 my-1" />

                {activeSessions.map((s) => {
                  const isOnline =
                    s.status === "CONNECTED" ||
                    s.status === "ONLINE" ||
                    s.status === "connected"
                  const label = s.phoneNumber
                    ? `+${s.phoneNumber.replace("+", "")}`
                    : s.name || s.sessionId.substring(0, 10)
                  const isSelected = sessionFilter === s.sessionId

                  return (
                    <button
                      key={s.sessionId}
                      type="button"
                      onClick={() => {
                        setSessionFilter(s.sessionId)
                        setSessionFilterDropdownOpen(false)
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left cursor-pointer transition-colors ${
                        isSelected ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/5"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            isOnline
                              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse"
                              : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                          }`}
                        />
                        <span className="font-mono truncate">{label}</span>
                      </div>
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase font-bold shrink-0 ${
                          isOnline
                            ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                            : "bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                        }`}
                      >
                        {isOnline ? "Online" : "Offline"}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400 dark:text-zinc-400" />
            <Input
              placeholder="Search chat or phone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 h-8 text-xs bg-white dark:bg-[#202c33] border border-slate-200 dark:border-white/5 text-slate-900 dark:text-zinc-100 rounded-xl placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus-visible:ring-1 focus-visible:ring-[#00a884]"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 dark:text-zinc-400 dark:hover:text-white text-xs"
              >
                ×
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Conversation List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-white/5 bg-white dark:bg-[#111b21]">
          {loadingChats && conversations.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-2">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto text-[#00a884]" />
              <span>Loading conversation stream...</span>
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-3">
              <Smartphone className="w-8 h-8 mx-auto opacity-30 text-[#00a884]" />
              <p>No conversations found.</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setNewChatModalOpen(true)}
                className="h-7 text-xs border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
              >
                Start First Chat
              </Button>
            </div>
          ) : (
            filteredConversations.map((contact) => {
              const isSelected = activeContact?.phoneNumber === contact.phoneNumber
              const initial = (contact.contactName || contact.phoneNumber || "U")
                .replace(/[^a-zA-Z0-9]/g, "")
                .charAt(0)
                .toUpperCase() || "U"

              const sessMatch = activeSessions.find((s) => s.sessionId === contact.sessionId)
              const sessionTag = sessMatch?.phoneNumber
                ? `+${sessMatch.phoneNumber.replace("+", "")}`
                : contact.sessionId
                ? contact.sessionId.substring(0, 8)
                : null

              return (
                <div
                  key={contact.phoneNumber}
                  onClick={() => selectContact(contact)}
                  className={`p-3 cursor-pointer flex items-center gap-3 transition-colors ${
                    isSelected
                      ? "bg-[#e9edef] dark:bg-[#202c33] border-l-3 border-[#00a884]"
                      : "hover:bg-slate-100/80 dark:hover:bg-[#202c33]/50"
                  }`}
                >
                  {/* Avatar */}
                  <div className="w-10 h-10 rounded-full bg-[#005c4b]/20 dark:bg-[#005c4b]/40 text-[#00a884] border border-[#00a884]/30 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden">
                    {contact.imgUrl ? (
                      <img
                        src={contact.imgUrl}
                        referrerPolicy="no-referrer"
                        alt=""
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          const el = e.target as HTMLImageElement
                          if (el.src && el.src.includes("whatsapp.net") && !el.src.includes("/api/v1/contacts/avatar-proxy")) {
                            el.src = `/api/v1/contacts/avatar-proxy?url=${encodeURIComponent(el.src)}`
                          } else {
                            el.style.display = "none"
                          }
                        }}
                      />
                    ) : (
                      initial
                    )}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-xs text-slate-900 dark:text-zinc-100 truncate">
                        {contact.contactName || `+${contact.phoneNumber}`}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono shrink-0">
                        {formatConversationTime(contact.lastTime)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between mt-1 gap-1">
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400 truncate max-w-[170px]">
                        {contact.lastRole === "model" && (
                          <span className="text-emerald-600 dark:text-[#53bdeb] mr-1 font-mono font-medium">You:</span>
                        )}
                        {formatSidebarSnippet(contact.lastMessage)}
                      </p>

                      <div className="flex items-center gap-1 shrink-0">
                        {sessionTag && (
                          <span
                            className="text-[8px] font-mono px-1 py-0.2 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20"
                            title={`Session: ${sessionTag}`}
                          >
                            {sessionTag}
                          </span>
                        )}
                        {contact.isAiPaused ? (
                          <span className="text-[8px] font-mono px-1.5 py-0.2 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                            Paused
                          </span>
                        ) : (
                          <span className="text-[8px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                            AI
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* RIGHT COLUMN: ACTIVE CHAT CANVAS & COMPOSER                               */}
      {/* ========================================================================= */}
      <div
        onDragEnter={activeContact ? handleDragEnter : undefined}
        onDragOver={activeContact ? handleDragOver : undefined}
        onDragLeave={activeContact ? handleDragLeave : undefined}
        onDrop={activeContact ? handleDrop : undefined}
        className={`flex-1 min-h-0 min-w-0 flex flex-col h-full bg-[#efeae2] dark:bg-[#0b141a] text-slate-800 dark:text-[#e9edef] relative overflow-hidden ${
          activeContact ? "flex" : "hidden md:flex"
        }`}
      >
        {/* Drag and Drop Visual Dropzone Overlay (WhatsApp Web Style) */}
        {isDragging && activeContact && (
          <div className="absolute inset-0 z-50 bg-[#0b141a]/90 backdrop-blur-sm border-2 border-dashed border-[#00a884] m-3 rounded-2xl flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-150 pointer-events-none select-none shadow-2xl">
            <div className="w-20 h-20 rounded-full bg-[#00a884]/20 border border-[#00a884]/40 flex items-center justify-center mb-4 text-[#00a884] animate-bounce shadow-lg">
              <UploadCloud className="w-10 h-10" />
            </div>
            <h3 className="text-lg font-bold text-white mb-1.5">
              Drop file to send to {activeContact.contactName || `+${activeContact.phoneNumber}`}
            </h3>
            <p className="text-xs text-zinc-300 max-w-sm">
              Release to preview and dispatch image, document, video, or audio file
            </p>
          </div>
        )}

        {activeContact ? (
          <>
            {/* Active Contact Header Bar */}
            <div className="h-14 sm:h-16 border-b border-slate-200 dark:border-white/10 px-2.5 sm:px-4 flex items-center justify-between bg-[#f0f2f5]/95 dark:bg-[#202c33]/95 backdrop-blur-md shrink-0 gap-2 relative z-30">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                <button
                  onClick={() => setActiveContact(null)}
                  className="md:hidden p-1 -ml-1 text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer shrink-0"
                  title="Back to conversation list"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>

                {/* Avatar */}
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#00a884]/20 text-[#00a884] dark:bg-[#005c4b]/50 dark:text-[#00a884] font-bold border border-[#00a884]/40 flex items-center justify-center text-xs shrink-0 overflow-hidden">
                  {activeContact.imgUrl ? (
                    <img
                      src={activeContact.imgUrl}
                      referrerPolicy="no-referrer"
                      alt=""
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        const el = e.target as HTMLImageElement
                        if (el.src && el.src.includes("whatsapp.net") && !el.src.includes("/api/v1/contacts/avatar-proxy")) {
                          el.src = `/api/v1/contacts/avatar-proxy?url=${encodeURIComponent(el.src)}`
                        } else {
                          el.style.display = "none"
                        }
                      }}
                    />
                  ) : (
                    (activeContact.contactName || activeContact.phoneNumber || "U")
                      .replace(/[^a-zA-Z0-9]/g, "")
                      .charAt(0)
                      .toUpperCase() || "U"
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate leading-tight">
                    {activeContact.contactName || `+${activeContact.phoneNumber}`}
                  </h3>
                  <div className="flex items-center gap-1.5 sm:gap-2 text-[10px] text-slate-500 dark:text-zinc-400 font-mono mt-0.5">
                    <span className="text-[#00a884] flex items-center gap-1 shrink-0 font-medium">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#00a884] animate-pulse" />
                      Live
                    </span>
                    {activeContact.contactName && (
                      <span className="text-slate-500 dark:text-zinc-400 truncate text-[10px]">
                        (+{activeContact.phoneNumber})
                      </span>
                    )}
                    {officeCustomer && (
                      <span className="text-sky-600 dark:text-sky-400 hidden lg:inline truncate font-sans">
                        • Office: #{officeCustomer.id} ({officeCustomer.name})
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Right Action Header Buttons */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {/* Clean Sender Account Selector Pill with Colorful Green/Red Status */}
                <div className="relative" ref={senderDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setSenderDropdownOpen(!senderDropdownOpen)}
                    className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 dark:bg-white/5 dark:hover:bg-white/10 dark:border-white/10 dark:text-zinc-200 transition-colors cursor-pointer shadow-2xs"
                    title="Choose sender account for sending WhatsApp messages"
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        currentSenderSession?.status === "CONNECTED" ||
                        currentSenderSession?.status === "connected" ||
                        currentSenderSession?.status === "ONLINE"
                          ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse"
                          : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                      }`}
                    />
                    <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono hidden md:inline">Sender:</span>
                    <span className="text-[11px] sm:text-xs font-mono font-semibold text-slate-800 dark:text-zinc-200 truncate max-w-[70px] xs:max-w-[90px] sm:max-w-[140px]">
                      {currentSenderSession?.phoneNumber
                        ? `+${currentSenderSession.phoneNumber.replace("+", "")}`
                        : currentSenderSession?.name || "Default"}
                    </span>
                    <ChevronDown className={`w-3 h-3 text-slate-400 dark:text-zinc-400 shrink-0 transition-transform duration-200 ${senderDropdownOpen ? "rotate-180" : ""}`} />
                  </button>

                  {senderDropdownOpen && (
                    <div className="absolute right-0 top-full mt-2 z-50 bg-white dark:bg-[#111b21] border border-slate-200 dark:border-white/20 rounded-xl shadow-2xl overflow-hidden py-1 w-64 max-h-60 overflow-y-auto animate-in fade-in-50 zoom-in-95 duration-100">
                      <div className="px-3.5 py-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 border-b border-slate-100 dark:border-white/10 flex items-center justify-between">
                        <span>Select Sender WhatsApp</span>
                        <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">{activeSessions.length} Available</span>
                      </div>
                      {activeSessions.length === 0 ? (
                        <div className="px-3 py-2 text-xs text-slate-500 dark:text-zinc-400">No active accounts</div>
                      ) : (
                        activeSessions.map((s) => {
                          const isOnline =
                            s.status === "CONNECTED" ||
                            s.status === "connected" ||
                            s.status === "ONLINE"
                          const label = s.phoneNumber
                            ? `+${s.phoneNumber.replace("+", "")}`
                            : s.name || s.sessionId.substring(0, 10)
                          const isSelected = senderSessionId === s.sessionId

                          return (
                            <button
                              key={s.sessionId}
                              type="button"
                              onClick={() => {
                                setSenderSessionId(s.sessionId)
                                setSenderDropdownOpen(false)
                              }}
                              className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left cursor-pointer transition-colors ${
                                isSelected ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-white/5"
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                                    isOnline
                                      ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.8)] animate-pulse"
                                      : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                                  }`}
                                />
                                <span className="font-mono truncate">{label}</span>
                              </div>
                              <span
                                className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase font-bold shrink-0 ${
                                  isOnline
                                    ? "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                                    : "bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                                }`}
                              >
                                {isOnline ? "Online" : "Offline"}
                              </span>
                            </button>
                          )
                        })
                      )}
                    </div>
                  )}
                </div>

                {/* Toggle Message IDs (Dev/Debug Mode) */}
                <Button
                  variant={showMsgIds ? "default" : "outline"}
                  size="sm"
                  onClick={() => {
                    setShowMsgIds((prev) => {
                      const next = !prev
                      try {
                        localStorage.setItem("wa_show_msg_ids", String(next))
                      } catch {}
                      return next
                    })
                  }}
                  className={`h-8 w-8 p-0 sm:w-auto sm:px-2.5 text-xs gap-1.5 cursor-pointer shrink-0 transition-colors ${
                    showMsgIds
                      ? "bg-[#00a884] hover:bg-[#008069] text-white font-bold shadow-xs"
                      : "border-slate-300 dark:border-white/10 text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-white/5"
                  }`}
                  title={showMsgIds ? "Hide Message IDs" : "Show WhatsApp Message IDs & Debug Info"}
                  aria-label="Toggle Message IDs"
                >
                  <Hash className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden lg:inline">{showMsgIds ? "Hide IDs" : "Msg IDs"}</span>
                </Button>

                {/* AI Memory / Profile Button */}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSummaryModalOpen(true)}
                  className="h-8 w-8 p-0 sm:w-auto sm:px-2.5 text-xs gap-1.5 border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20 cursor-pointer shrink-0"
                  title="View Customer AI Memory Context & CRM Profile"
                >
                  <Sparkles className="w-3.5 h-3.5 text-sky-500 dark:text-sky-400 shrink-0" />
                  <span className="hidden md:inline">AI Memory</span>
                </Button>

                {/* AI Toggle Button */}
                <Button
                  variant={isAiPaused ? "outline" : "default"}
                  size="sm"
                  onClick={toggleAiForContact}
                  className={`h-8 w-8 p-0 sm:w-auto sm:px-2.5 text-xs gap-1.5 cursor-pointer shrink-0 ${
                    isAiPaused
                      ? "border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                      : "bg-[#00a884] hover:bg-[#008069] text-white"
                  }`}
                  title={isAiPaused ? "Resume AI Auto-Reply" : "Pause AI Auto-Reply"}
                >
                  <Bot className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">
                    {isAiPaused ? "Resume AI" : "Pause AI"}
                  </span>
                </Button>
              </div>
            </div>

            {/* Message Thread Canvas (With controlled scroll listener) */}
            <div
              ref={messagesContainerRef}
              onScroll={handleScroll}
              className="flex-1 min-h-0 p-3 sm:p-4 overflow-y-auto space-y-3 relative bg-[#efeae2] dark:bg-[#0b141a]"
            >
              {loadingMessages ? (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-2">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto text-[#00a884]" />
                  <span>Loading WhatsApp message history...</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="py-20 text-center text-xs text-slate-500 dark:text-zinc-400 space-y-2 max-w-sm mx-auto">
                  <MessageSquare className="w-8 h-8 mx-auto opacity-30 text-[#00a884]" />
                  <p className="font-semibold text-slate-700 dark:text-zinc-300">No message history with this contact yet</p>
                  <p className="text-slate-500 dark:text-zinc-400 text-[11px]">
                    Send a message below or await incoming messages to start live synchronization.
                  </p>
                </div>
              ) : (
                messages.map((msg, index) => {
                  const isOutgoing = msg.role === "model" || msg.role === "assistant"

                  const messageTime = msg.message_timestamp || msg.created_at
                  const currentDateKey = getMessageDateKey(messageTime)
                  const prevMsg = index > 0 ? messages[index - 1] : null
                  const prevTime = prevMsg ? (prevMsg.message_timestamp || prevMsg.created_at) : null
                  const prevDateKey = prevTime ? getMessageDateKey(prevTime) : null
                  const showDateDivider = Boolean(currentDateKey && (index === 0 || currentDateKey !== prevDateKey))
                  const dateLabel = showDateDivider ? formatMessageDateGroup(messageTime) : ""

                  return (
                    <Fragment key={msg.id || msg.message_id || `msg-${index}`}>
                      {showDateDivider && (
                        <div className="w-full flex justify-center my-3.5 select-none relative z-0">
                          <span className="px-3.5 py-1 rounded-lg text-[11px] font-medium tracking-wide shadow-2xs bg-white/95 text-slate-700 border border-slate-200/80 dark:bg-[#182229] dark:text-[#8696a0] dark:border-white/5 backdrop-blur-md">
                            {dateLabel}
                          </span>
                        </div>
                      )}
                      <div
                        className={`flex ${isOutgoing ? "justify-end" : "justify-start"} animate-in fade-in-30 duration-150`}
                      >
                        <div
                          className={`group relative max-w-[85%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 shadow-sm text-xs leading-relaxed space-y-1.5 ${
                            isOutgoing
                              ? "bg-[#d9fdd3] text-slate-900 border border-emerald-200/50 dark:bg-[#005c4b] dark:text-[#e9edef] dark:border-none rounded-tr-xs"
                              : "bg-white text-slate-900 border border-slate-200/70 dark:bg-[#202c33] dark:text-[#e9edef] dark:border-none rounded-tl-xs"
                          }`}
                        >
                          {/* Media Rendering */}
                          {msg.file_path && (
                            <div className="rounded-xl overflow-hidden bg-black/5 dark:bg-black/30 p-1 mb-1 border border-black/5 dark:border-white/5">
                              {msg.message_type === "image" ||
                              msg.file_path.match(/\.(jpeg|jpg|gif|png|webp)$/i) ? (
                                <div
                                  onClick={() =>
                                    setLightboxUrl({
                                      url: msg.file_path!,
                                      title: msg.file_name || "WhatsApp Image"
                                    })
                                  }
                                  className="cursor-pointer group relative overflow-hidden rounded-lg"
                                >
                                  <img
                                    src={msg.file_path}
                                    alt=""
                                    className="max-h-60 w-auto rounded-lg object-cover mx-auto transition-transform duration-200 group-hover:scale-102"
                                    onError={(e) => {
                                      ;(e.target as HTMLElement).style.display = "none"
                                    }}
                                  />
                                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white gap-1 text-xs">
                                    <Eye className="w-4 h-4" />
                                    <span>View</span>
                                  </div>
                                </div>
                              ) : msg.message_type === "video" ||
                                msg.file_path.match(/\.(mp4|webm|mov)$/i) ? (
                                <video
                                  src={msg.file_path}
                                  controls
                                  className="max-h-60 w-full rounded-lg"
                                />
                              ) : msg.message_type === "audio" ||
                                msg.file_path.match(/\.(mp3|ogg|wav|m4a|aac|opus)$/i) ? (
                                <div className="p-2 space-y-1">
                                  <audio src={msg.file_path} controls className="w-full h-8" />
                                  <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono flex items-center gap-1">
                                    <Mic className="w-3 h-3 text-[#00a884]" />
                                    <span>Voice Note {msg.file_size ? `(${Math.round(msg.file_size / 1024)} KB)` : ""}</span>
                                  </span>
                                </div>
                              ) : (
                                <a
                                  href={msg.file_path}
                                  download={msg.file_name || "document"}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-2 flex items-center gap-3 bg-slate-100/80 hover:bg-slate-200/80 dark:bg-white/5 dark:hover:bg-white/10 rounded-lg text-slate-800 dark:text-zinc-200 transition-colors"
                                >
                                  <div className="p-2 rounded-lg bg-red-500/15 text-red-600 dark:bg-red-500/20 dark:text-red-400">
                                    <FileText className="w-5 h-5" />
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <p className="font-semibold text-xs truncate">
                                      {msg.file_name || "Document Attachment"}
                                    </p>
                                    <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono">
                                      {msg.file_size
                                        ? `${Math.round(msg.file_size / 1024)} KB`
                                        : "Tap to download"}
                                    </span>
                                  </div>
                                  <Download className="w-4 h-4 text-slate-400 dark:text-zinc-400" />
                                </a>
                              )}
                            </div>
                          )}

                          {/* Text Message Content */}
                          {msg.message && (
                            <div className="text-xs leading-relaxed break-words whitespace-pre-wrap">
                              <WhatsAppMarkdown text={msg.message} isOutgoing={isOutgoing} />
                            </div>
                          )}

                          {/* Metadata Footer: Msg ID, Timestamp & Delivery Ticks */}
                          <div className="flex items-center justify-between gap-2 text-[9px] font-mono pt-1 mt-0.5 border-t border-black/5 dark:border-white/5">
                            {/* Message ID Badge (Visible if toggled on, or on hover/tap) */}
                            {(() => {
                              const rawId = msg.message_id || (msg.id ? String(msg.id) : "")
                              if (!rawId) return <span />
                              const isCopied = copiedMsgId === rawId
                              const truncated =
                                rawId.length > 13
                                  ? `${rawId.slice(0, 4)}...${rawId.slice(-4)}`
                                  : rawId

                              return (
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyMsgId(e, rawId)}
                                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[8.5px] font-mono transition-all cursor-pointer ${
                                    showMsgIds
                                      ? "bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 text-slate-700 dark:text-zinc-300 border border-black/5 dark:border-white/10"
                                      : "opacity-0 group-hover:opacity-100 hover:bg-black/10 dark:hover:bg-white/20 text-slate-500 dark:text-zinc-400"
                                  }`}
                                  title={`Click to copy WhatsApp Msg ID: ${rawId}${msg.id ? ` (Database Record: #${msg.id})` : ""}`}
                                  aria-label="Copy message ID"
                                >
                                  <Hash className="w-2.5 h-2.5 text-[#00a884] shrink-0" />
                                  <span>{truncated}</span>
                                  {isCopied ? (
                                    <Check className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                                  ) : (
                                    <Copy className="w-2.5 h-2.5 opacity-50 group-hover:opacity-100 shrink-0" />
                                  )}
                                </button>
                              )
                            })()}

                            {/* Timestamp & Delivery Status */}
                            <div className={`flex items-center gap-1.5 ml-auto ${isOutgoing ? "text-emerald-800/80 dark:text-zinc-400" : "text-slate-500 dark:text-zinc-400"}`}>
                              <span>{formatTime(msg.message_timestamp || msg.created_at)}</span>
                              {isOutgoing && (
                                <span>
                                  {msg.status === "pending" ? (
                                    <Clock className="w-3 h-3 text-slate-400 dark:text-zinc-400 animate-spin" />
                                  ) : (
                                    <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </Fragment>
                  )
                })
              )}
            </div>

            {/* Floating "Scroll to Bottom" button when scrolled up */}
            {showScrollBottomBtn && (
              <button
                type="button"
                onClick={() => scrollToBottom("smooth", true)}
                className="absolute right-6 bottom-20 z-10 w-9 h-9 rounded-full bg-white text-[#00a884] border border-slate-200 shadow-xl flex items-center justify-center hover:bg-slate-50 dark:bg-[#202c33] dark:border-white/20 dark:hover:bg-[#2a3942] transition-transform hover:scale-110 cursor-pointer animate-in fade-in-50 zoom-in-75 duration-150"
                title="Scroll to bottom"
              >
                <ArrowDown className="w-4 h-4" />
              </button>
            )}

            {/* Quick Replies Bar (Collapsible) */}
            {showEmojiBar && (
              <div className="px-3 py-2 bg-[#f0f2f5] dark:bg-[#202c33] border-t border-slate-200 dark:border-white/10 flex items-center gap-2 overflow-x-auto">
                <span className="text-[10px] text-slate-500 dark:text-zinc-400 font-mono shrink-0 uppercase tracking-wider">Quick:</span>
                {quickReplies.map((reply) => (
                  <button
                    key={reply}
                    type="button"
                    onClick={() => {
                      setInputText((prev) => (prev ? prev + " " + reply : reply))
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-700 dark:bg-white/5 dark:hover:bg-white/10 dark:text-zinc-200 text-xs whitespace-nowrap cursor-pointer border border-slate-200 dark:border-white/10 transition-colors shadow-2xs"
                  >
                    {reply}
                  </button>
                ))}
              </div>
            )}

            {/* Bottom Composer Bar */}
            <div className="p-2 sm:p-3 bg-[#f0f2f5] dark:bg-[#202c33] border-t border-slate-200 dark:border-white/10 shrink-0 z-20 relative">
              {/* WhatsApp Web Style Emoji Picker Drawer */}
              {showEmojiPicker && (
                <div
                  ref={emojiPickerRef}
                  className="absolute bottom-full mb-2 left-2 sm:left-3 z-50 shadow-2xl rounded-2xl overflow-hidden border border-slate-200 dark:border-white/10 bg-white dark:bg-[#202c33] animate-in fade-in-50 zoom-in-95 duration-150 w-[320px] sm:w-[360px] max-w-[calc(100vw-24px)]"
                >
                  <div className="flex items-center justify-between px-3.5 py-2 bg-slate-100 dark:bg-[#111b21] border-b border-slate-200 dark:border-white/10">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                      <Smile className="w-4 h-4 text-[#00a884]" />
                      <span>WhatsApp Emojis</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker(false)}
                      className="p-1 text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white rounded-lg cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <EmojiPicker
                    theme={isDarkTheme ? Theme.DARK : Theme.LIGHT}
                    emojiStyle={EmojiStyle.APPLE}
                    onEmojiClick={handleEmojiSelect}
                    width="100%"
                    height={360}
                    lazyLoadEmojis={true}
                    searchPlaceholder="Search emoji..."
                    previewConfig={{ showPreview: false }}
                  />
                </div>
              )}

              <form onSubmit={handleSendMessage} className="flex items-end gap-1.5 sm:gap-2">
                {/* 1. Emoji Picker Toggle (like original WhatsApp) */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setShowEmojiPicker(!showEmojiPicker)
                    setShowEmojiBar(false)
                  }}
                  className={`h-9 w-9 shrink-0 cursor-pointer transition-colors ${
                    showEmojiPicker
                      ? "text-[#00a884] bg-slate-200 dark:bg-white/10"
                      : "text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
                  }`}
                  title="Insert Emoji (like WhatsApp)"
                >
                  <Smile className="w-5 h-5" />
                </Button>

                {/* 2. Media Attachment (Pro Style: Direct picker / Drag-drop / Paste - Multiple Files Supported) */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 w-9 text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white shrink-0 cursor-pointer"
                  title="Attach Media / Documents (multiple files supported)"
                >
                  <Paperclip className="w-4 h-4" />
                </Button>

                {/* Hidden File Input for Paperclip Trigger (Multiple Files Support) */}
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      addFilesToMediaPreview(e.target.files)
                      e.target.value = ""
                    }
                  }}
                />

                {/* 3. Quick replies toggle */}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setShowEmojiBar(!showEmojiBar)
                    setShowEmojiPicker(false)
                  }}
                  className={`h-9 w-9 shrink-0 cursor-pointer transition-colors ${
                    showEmojiBar
                      ? "text-[#00a884] bg-slate-200 dark:bg-white/10"
                      : "text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
                  }`}
                  title="Toggle Quick Replies"
                >
                  <MessageSquareQuote className="w-4 h-4" />
                </Button>

                {/* 4. WhatsApp-style Auto-resizing Textarea (Preserves Multiline, Indents, and Line Breaks on Copy-Paste) */}
                <textarea
                  ref={inputRef}
                  rows={1}
                  placeholder={
                    currentSenderSession?.phoneNumber
                      ? `+${currentSenderSession.phoneNumber.replace("+", "")}... (Type message)`
                      : "Type a WhatsApp message..."
                  }
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      if (e.nativeEvent.isComposing) return
                      e.preventDefault()
                      handleSendMessage()
                    }
                  }}
                  className="min-h-[40px] max-h-[160px] py-2.5 px-3.5 text-xs bg-white text-slate-900 border border-slate-200 rounded-xl placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#00a884] dark:bg-[#2a3942] dark:border-none dark:text-zinc-100 dark:placeholder:text-zinc-400 flex-1 min-w-0 resize-none overflow-y-auto leading-relaxed shadow-2xs"
                />

                {/* 5. Send Button */}
                <Button
                  type="submit"
                  disabled={!inputText.trim() || isSending}
                  className="h-10 w-10 p-0 rounded-xl bg-[#00a884] hover:bg-[#008069] text-white shrink-0 shadow-md cursor-pointer disabled:opacity-40"
                >
                  <Send className="w-4 h-4" />
                </Button>
              </form>
            </div>
          </>
        ) : (
          /* Empty State: No Active Conversation Selected */
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500 dark:text-zinc-400 space-y-4">
            <div className="w-18 h-18 rounded-full bg-[#00a884]/15 text-[#00a884] border border-[#00a884]/30 flex items-center justify-center shadow-lg">
              <Smartphone className="w-9 h-9" />
            </div>
            <div className="space-y-1.5 max-w-md">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">WhatsApp Live Chat Workspace</h3>
              <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed">
                Connect and communicate directly in real-time. Pick an ongoing customer chat from the list or start a new conversation.
              </p>
            </div>

            <Button
              onClick={() => setNewChatModalOpen(true)}
              className="bg-[#00a884] hover:bg-[#008069] text-white text-xs font-bold gap-2 px-4 rounded-xl cursor-pointer shadow-md"
            >
              <Plus className="w-4 h-4" />
              <span>Start New Live Chat</span>
            </Button>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* MODAL 1: START NEW LIVE CHAT                                              */}
      {/* ========================================================================= */}
      {newChatModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 dark:bg-[#111b21] dark:text-white border border-slate-200 dark:border-white/10 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-[#202c33]">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Plus className="w-4 h-4 text-[#00a884]" />
                <span>Start New Live Chat</span>
              </div>
              <button
                onClick={() => setNewChatModalOpen(false)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleStartNewChat} className="p-4 sm:p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-zinc-200">
                  Recipient WhatsApp Number (with Country Code)
                </label>
                <Input
                  placeholder="e.g. 919830000000"
                  value={newChatNumber}
                  onChange={(e) => setNewChatNumber(e.target.value)}
                  className="h-10 text-xs font-mono bg-slate-50 border-slate-200 text-slate-900 dark:bg-[#202c33] dark:border-white/10 dark:text-white"
                  required
                />
                <span className="text-[10px] text-slate-500 dark:text-zinc-400 block">
                  Format: Country code + digits without spaces or '+' symbol (e.g. 918016181551).
                </span>
              </div>

              {activeSessions.length > 0 && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-zinc-200">WhatsApp Sender Account</label>
                  <select
                    value={newChatSession || senderSessionId}
                    onChange={(e) => setNewChatSession(e.target.value)}
                    className="w-full text-xs font-mono bg-slate-50 border border-slate-200 text-slate-900 dark:bg-[#202c33] dark:border-white/10 dark:text-white rounded-xl px-2.5 py-2 focus:outline-none focus:ring-1 focus:ring-[#00a884]"
                  >
                    {activeSessions.map((s) => (
                      <option key={s.sessionId} value={s.sessionId}>
                        {s.phoneNumber ? `+${s.phoneNumber.replace("+", "")}` : s.sessionId} (
                        {s.status || "Ready"})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-zinc-200">Initial Greeting Message (Optional)</label>
                <textarea
                  rows={3}
                  placeholder="Hello! How can we assist you today?"
                  value={newChatInitialText}
                  onChange={(e) => setNewChatInitialText(e.target.value)}
                  className="w-full text-xs rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-slate-900 dark:border-white/10 dark:bg-[#202c33] dark:text-white placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-[#00a884]"
                />
              </div>

              <Button
                type="submit"
                className="w-full h-10 bg-[#00a884] hover:bg-[#008069] text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                Open Conversation Canvas
              </Button>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: WHATSAPP WEB PRO MEDIA PREVIEW & CAPTION MODAL                   */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* MODAL 2: WHATSAPP WEB PRO MEDIA PREVIEW & CAPTION MODAL (MULTI-FILE)      */}
      {/* ========================================================================= */}
      {mediaModalOpen && mediaItems.length > 0 && (() => {
        const activeItem = mediaItems[activeMediaIndex] || mediaItems[0]
        const totalSize = mediaItems.reduce((acc, curr) => acc + (curr.file?.size || 0), 0)

        return (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              e.stopPropagation()
              e.dataTransfer.dropEffect = "copy"
            }}
            onDrop={(e) => {
              e.preventDefault()
              e.stopPropagation()
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                addFilesToMediaPreview(e.dataTransfer.files)
              }
            }}
            className="fixed inset-0 z-50 bg-[#0b141a]/95 sm:bg-black/95 backdrop-blur-md flex flex-col text-white animate-in fade-in duration-150 select-none"
          >
            {/* Top Bar: Recipient, File Count & Controls */}
            <div className="h-16 px-4 sm:px-6 flex items-center justify-between border-b border-white/10 bg-[#111b21]/80 backdrop-blur-sm shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={closeMediaModal}
                  disabled={mediaSending}
                  className="p-2 rounded-full hover:bg-white/10 text-zinc-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                  title="Close preview (Esc)"
                >
                  <X className="w-5 h-5" />
                </button>

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-zinc-400">Send to:</span>
                    <span className="text-sm font-bold text-white truncate">
                      {activeContact?.contactName || (activeContact?.phoneNumber ? `+${activeContact.phoneNumber}` : "Recipient")}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 font-mono text-[11px] font-bold">
                      {mediaItems.length} {mediaItems.length === 1 ? "file" : "files"}
                    </span>
                  </div>
                  {activeItem && (
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400 font-mono truncate">
                      <span className="truncate max-w-[200px] sm:max-w-xs">{activeItem.file.name}</span>
                      <span>•</span>
                      <span>{formatFileSize(activeItem.file.size)}</span>
                      <span>•</span>
                      <span className="text-emerald-400 font-semibold">{activeMediaIndex + 1} of {mediaItems.length}</span>
                      {mediaItems.length > 1 && (
                        <>
                          <span>•</span>
                          <span className="text-zinc-500">Total: {formatFileSize(totalSize)}</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Top Right Actions */}
              <div className="flex items-center gap-2 shrink-0">
                {/* Delete active item button */}
                <button
                  type="button"
                  onClick={() => removeMediaItem(activeMediaIndex)}
                  disabled={mediaSending}
                  className="p-2 rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer disabled:opacity-50"
                  title="Remove this file"
                >
                  <Trash2 className="w-4 h-4" />
                </button>

                {/* Quick Sender Session Badge */}
                {currentSenderSession?.phoneNumber && (
                  <div className="hidden sm:flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-mono text-zinc-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    <span>Via +{currentSenderSession.phoneNumber.replace("+", "")}</span>
                  </div>
                )}
              </div>

              {/* Hidden Inputs for Adding More Files */}
              <input
                ref={addMoreFileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    addFilesToMediaPreview(e.target.files)
                    e.target.value = ""
                  }
                }}
              />
              <input
                ref={previewFileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    addFilesToMediaPreview(e.target.files)
                    e.target.value = ""
                  }
                }}
              />
            </div>

            {/* Central Media Canvas Stage */}
            <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 overflow-hidden relative">
              {/* Previous File Button */}
              {mediaItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveMediaIndex((prev) => (prev > 0 ? prev - 1 : mediaItems.length - 1))}
                  className="absolute left-2 sm:left-4 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-[#00a884] text-white flex items-center justify-center transition-all shadow-xl backdrop-blur-xs cursor-pointer"
                  title="Previous file (Left arrow)"
                >
                  <ChevronLeft className="w-6 h-6" />
                </button>
              )}

              {/* Next File Button */}
              {mediaItems.length > 1 && (
                <button
                  type="button"
                  onClick={() => setActiveMediaIndex((prev) => (prev < mediaItems.length - 1 ? prev + 1 : 0))}
                  className="absolute right-2 sm:right-4 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-[#00a884] text-white flex items-center justify-center transition-all shadow-xl backdrop-blur-xs cursor-pointer"
                  title="Next file (Right arrow)"
                >
                  <ChevronRight className="w-6 h-6" />
                </button>
              )}

              {!activeItem ? (
                <div
                  onClick={() => addMoreFileInputRef.current?.click()}
                  className="w-full max-w-md p-8 rounded-2xl border-2 border-dashed border-white/20 hover:border-[#00a884] bg-[#111b21] flex flex-col items-center justify-center text-center cursor-pointer transition-all hover:bg-white/5"
                >
                  <div className="w-16 h-16 rounded-full bg-[#00a884]/20 text-[#00a884] flex items-center justify-center mb-3">
                    <UploadCloud className="w-8 h-8" />
                  </div>
                  <h4 className="text-sm font-bold text-white mb-1">Choose files or drop here</h4>
                  <p className="text-xs text-zinc-400">
                    Images, documents (PDF, DOCX, XLS), videos, and audio supported
                  </p>
                </div>
              ) : activeItem.type === "image" ? (
                <div className="relative max-h-full max-w-full flex items-center justify-center">
                  <img
                    src={activeItem.previewUrl}
                    alt={activeItem.file.name}
                    className="max-h-[48vh] sm:max-h-[55vh] max-w-full w-auto h-auto object-contain rounded-xl shadow-2xl select-none"
                  />
                </div>
              ) : activeItem.type === "video" ? (
                <div className="relative max-h-full max-w-full flex items-center justify-center">
                  <video
                    controls
                    autoPlay
                    src={activeItem.previewUrl}
                    className="max-h-[48vh] sm:max-h-[55vh] max-w-full rounded-xl shadow-2xl bg-black"
                  />
                </div>
              ) : (
                /* Document / Audio / Generic File Card */
                <div className="w-full max-w-md p-6 sm:p-8 rounded-2xl bg-[#111b21] border border-white/10 shadow-2xl flex flex-col items-center text-center space-y-4 animate-in zoom-in-95 duration-150">
                  <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-[#00a884]/30 to-[#00a884]/10 border border-[#00a884]/30 flex items-center justify-center text-[#00a884] shadow-lg">
                    {activeItem.type === "audio" ? (
                      <Mic className="w-10 h-10" />
                    ) : (
                      <FileText className="w-10 h-10" />
                    )}
                  </div>

                  <div className="space-y-1 max-w-full">
                    <h4 className="text-sm sm:text-base font-bold text-white break-all px-2">
                      {activeItem.file.name}
                    </h4>
                    <div className="flex items-center justify-center gap-2 text-xs font-mono text-zinc-400">
                      <span className="px-2 py-0.5 rounded bg-white/10 text-white font-bold uppercase text-[10px]">
                        {activeItem.file.name.split(".").pop() || "FILE"}
                      </span>
                      <span>•</span>
                      <span>{formatFileSize(activeItem.file.size)}</span>
                    </div>
                  </div>

                  <div className="text-[11px] text-zinc-400 max-w-xs truncate">
                    {activeItem.file.type || "Application Document"}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Multi-File Thumbnail Carousel & Caption & WhatsApp Green Send Bar */}
            <div className="p-3 sm:p-4 bg-[#111b21]/95 backdrop-blur-md border-t border-white/10 flex flex-col items-center gap-2.5">
              {/* WhatsApp Web Style Thumbnail Strip */}
              <div className="max-w-2xl w-full flex items-center gap-2 overflow-x-auto py-1 px-1 scrollbar-thin">
                {mediaItems.map((item, idx) => {
                  const isSelected = idx === activeMediaIndex
                  return (
                    <div
                      key={item.id}
                      onClick={() => setActiveMediaIndex(idx)}
                      className={`relative group shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden border-2 cursor-pointer transition-all ${
                        isSelected
                          ? "border-[#00a884] ring-2 ring-[#00a884]/50 scale-105 z-10"
                          : "border-white/20 hover:border-white/50 opacity-75 hover:opacity-100"
                      }`}
                      title={item.file.name}
                    >
                      {item.type === "image" ? (
                        <img src={item.previewUrl} alt="" className="w-full h-full object-cover" />
                      ) : item.type === "video" ? (
                        <div className="w-full h-full bg-zinc-900 flex items-center justify-center">
                          <video src={item.previewUrl} className="w-full h-full object-cover pointer-events-none" />
                        </div>
                      ) : (
                        <div className="w-full h-full bg-zinc-800 flex flex-col items-center justify-center p-1 text-center">
                          <FileText className="w-4 h-4 text-emerald-400" />
                          <span className="text-[8px] sm:text-[9px] font-mono font-bold uppercase truncate max-w-full text-zinc-300">
                            {item.file.name.split(".").pop()}
                          </span>
                        </div>
                      )}

                      {/* Small Caption Indicator Dot */}
                      {item.caption && (
                        <div className="absolute bottom-1 right-1 w-2 h-2 rounded-full bg-[#00a884] shadow-xs" title="Has caption" />
                      )}

                      {/* Remove Button on Thumbnail */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          removeMediaItem(idx)
                        }}
                        disabled={mediaSending}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 hover:bg-rose-600 text-white flex items-center justify-center text-[10px] shadow transition-colors cursor-pointer"
                        title="Remove"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  )
                })}

                {/* "Add More Files" (+) Button in Gallery Strip */}
                <button
                  type="button"
                  onClick={() => addMoreFileInputRef.current?.click()}
                  disabled={mediaSending}
                  className="shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-2 border-dashed border-white/30 hover:border-[#00a884] hover:bg-white/5 flex flex-col items-center justify-center text-zinc-400 hover:text-emerald-400 transition-colors cursor-pointer disabled:opacity-50"
                  title="Add more files to this send queue"
                >
                  <Plus className="w-4 h-4 sm:w-5 sm:h-5" />
                  <span className="text-[8px] sm:text-[9px] font-bold">Add</span>
                </button>
              </div>

              {/* Caption Input & WhatsApp Green Send Form */}
              <form
                onSubmit={handleSendMedia}
                className="max-w-2xl w-full flex items-end gap-2.5 sm:gap-3"
              >
                <div className="flex-1 relative">
                  <textarea
                    rows={1}
                    autoFocus
                    placeholder={
                      mediaItems.length > 1
                        ? `Add a caption for file ${activeMediaIndex + 1} of ${mediaItems.length}...`
                        : "Add a caption..."
                    }
                    value={activeItem?.caption || ""}
                    onChange={(e) => updateActiveCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        if (e.nativeEvent.isComposing) return
                        e.preventDefault()
                        handleSendMedia(e)
                      }
                    }}
                    disabled={mediaSending}
                    className="w-full min-h-[44px] max-h-[120px] bg-[#2a3942] text-white placeholder:text-zinc-400 text-xs sm:text-sm rounded-2xl py-3 px-5 pr-10 focus:outline-none focus:ring-2 focus:ring-[#00a884] border-none shadow-inner resize-none overflow-y-auto leading-relaxed"
                  />
                </div>

                <button
                  type="submit"
                  disabled={mediaItems.length === 0 || mediaSending}
                  className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-[#00a884] hover:bg-[#008069] active:scale-95 text-white flex items-center justify-center shrink-0 shadow-lg cursor-pointer transition-all disabled:opacity-50"
                  title={`Send ${mediaItems.length} WhatsApp ${mediaItems.length === 1 ? "File" : "Files"} (Enter)`}
                >
                  {mediaSending ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Send className="w-5 h-5 ml-0.5" />
                  )}
                </button>
              </form>

              {/* Uploading / Dispatching Progress Banner */}
              {mediaSendingProgress && (
                <div className="flex items-center gap-2 text-xs font-mono text-emerald-400 animate-pulse">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{mediaSendingProgress}</span>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* ========================================================================= */}
      {/* MODAL 3: CUSTOMER AI MEMORY & CRM CONTEXT                                 */}
      {/* ========================================================================= */}
      {summaryModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white text-slate-900 dark:bg-[#111b21] dark:text-white border border-slate-200 dark:border-white/10 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-[#202c33]">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Sparkles className="w-4 h-4 text-sky-500 dark:text-sky-400" />
                <span>Customer AI Profile & Memory</span>
              </div>
              <button
                onClick={() => setSummaryModalOpen(false)}
                className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-[#202c33] border border-slate-200/80 dark:border-white/5">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-zinc-400 block font-mono">
                    Customer Phone
                  </span>
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                    +{activeContact?.phoneNumber}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-500 dark:text-zinc-400 block font-mono">
                    AI Status
                  </span>
                  <span
                    className={`font-mono text-xs font-bold ${
                      isAiPaused ? "text-amber-600 dark:text-amber-400" : "text-[#00a884]"
                    }`}
                  >
                    {isAiPaused ? "Paused" : "Active Auto-Reply"}
                  </span>
                </div>
              </div>

              {/* Office CRM Card if exists */}
              {officeCustomer && (
                <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 text-sky-900 dark:text-sky-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold flex items-center gap-1.5 text-sky-700 dark:text-sky-300">
                      <span>Office Customer Record</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-sky-200/60 dark:bg-sky-500/20">
                        #{officeCustomer.id}
                      </span>
                    </span>
                    {officeCustomer.dob && (
                      <span className="text-[10px] font-mono text-sky-700 dark:text-sky-300/80 flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-sky-500" />
                        <span>DOB: {officeCustomer.dob}</span>
                      </span>
                    )}
                  </div>
                  <p className="font-semibold text-slate-900 dark:text-white">{officeCustomer.name}</p>
                  {officeCustomer.fatherName && (
                    <p className="text-slate-600 dark:text-zinc-300 text-[11px]">Father: {officeCustomer.fatherName}</p>
                  )}
                  {officeCustomer.address && (
                    <p className="text-slate-600 dark:text-zinc-300 text-[11px] flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 dark:text-zinc-400 shrink-0" />
                      <span>{officeCustomer.address}</span>
                    </p>
                  )}
                  {officeCustomer.tags && officeCustomer.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {officeCustomer.tags.map((t: string) => (
                        <span
                          key={t}
                          className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 text-[10px] font-mono"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Persistent AI Long-term Summary */}
              <GeminiMemoryFacts
                summary={userSummary}
                officeCustomer={officeCustomer}
              />

              {/* Wipe Memory Context Button */}
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!activeContact) return
                  const ok = await modalConfirm({
                    title: "Wipe AI Memory & Chat Media",
                    message: `Are you sure you want to clear AI conversation context memory and delete chat media files (voice notes, chat photos) for +${activeContact.phoneNumber}? (Note: All documents in Print Queue are safely preserved).`,
                    type: "danger",
                    confirmText: "Wipe Memory"
                  })
                  if (ok) {
                    try {
                      const sessParam = activeContact.sessionId ? `?sessionId=${encodeURIComponent(activeContact.sessionId)}` : ""
                      const res = await api.delete(`/chat-history/context/${encodeURIComponent(activeContact.phoneNumber)}${sessParam}`)
                      const filesCount = res.data?.data?.deletedFiles ?? res.data?.deletedFiles ?? 0
                      setUserSummary(null)
                      setMessages([])
                      fetchConversations()
                      modalAlert({
                        title: "Memory Cleared",
                        message: `AI conversation context memory reset and ${filesCount} chat media file(s) removed from disk. Print Queue files are safely preserved.`,
                        type: "success"
                      })
                      setSummaryModalOpen(false)
                    } catch (e: any) {
                      modalAlert({
                        title: "Error",
                        message: e.message || "Failed to reset memory",
                        type: "danger"
                      })
                    }
                  }
                }}
                className="w-full text-xs border-red-500/30 text-red-500 hover:bg-red-500/10 cursor-pointer h-9 rounded-xl"
              >
                Clear AI Context for this Contact
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 4: IMAGE LIGHTBOX                                                   */}
      {/* ========================================================================= */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-4xl max-h-[90vh] flex flex-col items-center gap-3"
          >
            <img
              src={lightboxUrl.url}
              alt=""
              className="max-h-[80vh] max-w-full rounded-2xl shadow-2xl object-contain border border-white/10"
            />
            <div className="flex items-center gap-3">
              <a
                href={lightboxUrl.url}
                download={lightboxUrl.title || "image"}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download</span>
              </a>
              <button
                onClick={() => setLightboxUrl(null)}
                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
