import React, { useState, useEffect, useCallback } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  XCircle,
  HelpCircle,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"

export type ModalAlertType = "info" | "success" | "warning" | "danger"

export interface ModalAlertOptions {
  title?: string
  message: React.ReactNode
  type?: ModalAlertType
  okText?: string
}

export interface ModalConfirmOptions {
  title?: string
  message: React.ReactNode
  type?: ModalAlertType
  confirmText?: string
  cancelText?: string
  confirmBtnClass?: string
}

interface ModalState {
  isOpen: boolean
  mode: "alert" | "confirm"
  title: string
  message: React.ReactNode
  type: ModalAlertType
  okText: string
  confirmText: string
  cancelText: string
  resolve: (value: boolean) => void
}

let globalShowModal: ((state: Partial<ModalState>) => Promise<boolean>) | null = null

/**
 * Trigger an informative Modal Alert.
 * Returns a Promise that resolves when OK is clicked.
 */
export function modalAlert(options: string | ModalAlertOptions): Promise<boolean> {
  const opts = typeof options === "string" ? { message: options } : options
  if (!globalShowModal) {
    window.alert(typeof opts.message === "string" ? opts.message : opts.title || "Notice")
    return Promise.resolve(true)
  }
  return globalShowModal({
    mode: "alert",
    title: opts.title || "Notice",
    message: opts.message,
    type: opts.type || "info",
    okText: opts.okText || "OK",
  })
}

/**
 * Trigger an interactive Confirmation Modal.
 * Returns a Promise<boolean> (true if confirmed, false if cancelled).
 */
export function modalConfirm(options: string | ModalConfirmOptions): Promise<boolean> {
  const opts = typeof options === "string" ? { message: options } : options
  if (!globalShowModal) {
    const res = window.confirm(typeof opts.message === "string" ? opts.message : opts.title || "Confirm")
    return Promise.resolve(res)
  }
  return globalShowModal({
    mode: "confirm",
    title: opts.title || "Confirm Action",
    message: opts.message,
    type: opts.type || "warning",
    confirmText: opts.confirmText || "Confirm",
    cancelText: opts.cancelText || "Cancel",
  })
}

// Attach to window object for legacy script compatibility
if (typeof window !== "undefined") {
  ;(window as any).modalAlert = modalAlert
  ;(window as any).modalConfirm = modalConfirm
}

/**
 * Hook to access modal alert and confirm
 */
export function useModalAlert() {
  return {
    alert: modalAlert,
    confirm: modalConfirm,
  }
}

/**
 * Provider component mounted once at top of application
 */
export function ModalAlertProvider() {
  const [modal, setModal] = useState<ModalState>({
    isOpen: false,
    mode: "alert",
    title: "Notice",
    message: "",
    type: "info",
    okText: "OK",
    confirmText: "Confirm",
    cancelText: "Cancel",
    resolve: () => {},
  })

  const showModal = useCallback((params: Partial<ModalState>): Promise<boolean> => {
    return new Promise((resolve) => {
      setModal({
        isOpen: true,
        mode: params.mode || "alert",
        title: params.title || (params.mode === "confirm" ? "Confirm Action" : "Notice"),
        message: params.message || "",
        type: params.type || (params.mode === "confirm" ? "warning" : "info"),
        okText: params.okText || "OK",
        confirmText: params.confirmText || "Confirm",
        cancelText: params.cancelText || "Cancel",
        resolve,
      })
    })
  }, [])

  useEffect(() => {
    globalShowModal = showModal
    return () => {
      globalShowModal = null
    }
  }, [showModal])

  const handleClose = (result: boolean) => {
    modal.resolve(result)
    setModal((prev) => ({ ...prev, isOpen: false }))
  }

  // Handle keyboard shortcuts (Escape = cancel, Enter = confirm)
  useEffect(() => {
    if (!modal.isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        handleClose(false)
      } else if (e.key === "Enter") {
        e.preventDefault()
        handleClose(true)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [modal.isOpen, modal.resolve])

  if (!modal.isOpen) return null

  // Icon and Accent Colors based on type
  const typeConfigs = {
    info: {
      icon: Info,
      iconBg: "bg-sky-500/15 text-sky-500 border-sky-500/30",
      glowBg: "from-sky-500/20 to-transparent",
      btnClass: "bg-sky-600 hover:bg-sky-700 text-white",
    },
    success: {
      icon: CheckCircle2,
      iconBg: "bg-emerald-500/15 text-emerald-500 border-emerald-500/30",
      glowBg: "from-emerald-500/20 to-transparent",
      btnClass: "bg-emerald-600 hover:bg-emerald-700 text-white",
    },
    warning: {
      icon: AlertTriangle,
      iconBg: "bg-amber-500/15 text-amber-500 border-amber-500/30",
      glowBg: "from-amber-500/20 to-transparent",
      btnClass: "bg-amber-600 hover:bg-amber-700 text-white",
    },
    danger: {
      icon: XCircle,
      iconBg: "bg-rose-500/15 text-rose-500 border-rose-500/30",
      glowBg: "from-rose-500/20 to-transparent",
      btnClass: "bg-rose-600 hover:bg-rose-700 text-white",
    },
  }

  const currentConfig = typeConfigs[modal.type] || typeConfigs.info
  const IconComponent = currentConfig.icon

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="relative w-full max-w-md bg-card border border-border/80 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200"
        role="dialog"
        aria-modal="true"
      >
        {/* Subtle Ambient Top Glow */}
        <div
          className={`absolute -top-12 left-1/2 -translate-x-1/2 w-48 h-24 bg-gradient-to-b ${currentConfig.glowBg} blur-2xl pointer-events-none rounded-full`}
        />

        {/* Close Icon Button */}
        <button
          onClick={() => handleClose(false)}
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors z-10"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Modal Content Area */}
        <div className="p-6 pt-7 text-center relative z-10">
          {/* Animated Icon Circle */}
          <div
            className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center border shadow-inner mb-4 ${currentConfig.iconBg}`}
          >
            <IconComponent className="w-7 h-7" />
          </div>

          {/* Title */}
          <h3 className="text-lg font-bold text-foreground tracking-tight mb-2">
            {modal.title}
          </h3>

          {/* Message Text */}
          <div className="text-xs sm:text-sm text-muted-foreground leading-relaxed max-w-sm mx-auto">
            {modal.message}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="p-4 bg-muted/20 border-t border-border/40 flex items-center justify-center gap-2.5">
          {modal.mode === "confirm" ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleClose(false)}
                className="min-w-[90px] text-xs font-semibold rounded-xl border-border/60 hover:bg-muted"
              >
                {modal.cancelText}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => handleClose(true)}
                className={`min-w-[100px] text-xs font-semibold rounded-xl shadow-md ${currentConfig.btnClass}`}
              >
                {modal.confirmText}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={() => handleClose(true)}
              className={`min-w-[120px] text-xs font-semibold rounded-xl shadow-md ${currentConfig.btnClass}`}
            >
              {modal.okText}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
