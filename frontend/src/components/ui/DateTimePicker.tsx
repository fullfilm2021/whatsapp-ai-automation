import React, { useState, useEffect, useRef } from "react"
import {
  Calendar as CalendarIcon,
  Clock,
  ChevronLeft,
  ChevronRight,
  Check,
  Sparkles,
  ChevronDown,
  ChevronUp
} from "lucide-react"

interface DateTimePickerProps {
  value: string // Format: "YYYY-MM-DDTHH:mm"
  onChange: (value: string) => void
  label?: string
  className?: string
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]

const DAYS_OF_WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]

function pad(n: number): string {
  return String(n).padStart(2, "0")
}

function toDateTimeLocalString(date: Date): string {
  const y = date.getFullYear()
  const m = pad(date.getMonth() + 1)
  const d = pad(date.getDate())
  const h = pad(date.getHours())
  const min = pad(date.getMinutes())
  return `${y}-${m}-${d}T${h}:${min}`
}

export function DateTimePicker({ value, onChange, label, className = "" }: DateTimePickerProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Parse current value or fallback to now + 10 mins
  const parsedDate = React.useMemo(() => {
    if (!value) {
      const d = new Date()
      d.setMinutes(d.getMinutes() + 10)
      return d
    }
    const d = new Date(value)
    return isNaN(d.getTime()) ? new Date() : d
  }, [value])

  const selectedYear = parsedDate.getFullYear()
  const selectedMonth = parsedDate.getMonth()
  const selectedDay = parsedDate.getDate()
  const selectedHour24 = parsedDate.getHours()
  const selectedMinute = parsedDate.getMinutes()

  // 12-hour values
  const period: "AM" | "PM" = selectedHour24 >= 12 ? "PM" : "AM"
  const selectedHour12 = selectedHour24 % 12 === 0 ? 12 : selectedHour24 % 12

  // Month navigation state
  const [viewYear, setViewYear] = useState(selectedYear)
  const [viewMonth, setViewMonth] = useState(selectedMonth)

  // Sync view month when modal opens or value changes externally
  useEffect(() => {
    setViewYear(selectedYear)
    setViewMonth(selectedMonth)
  }, [selectedYear, selectedMonth, open])

  // Navigation handlers
  const handlePrevMonth = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (viewMonth === 0) {
      setViewMonth(11)
      setViewYear((y) => y - 1)
    } else {
      setViewMonth((m) => m - 1)
    }
  }

  const handleNextMonth = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (viewMonth === 11) {
      setViewMonth(0)
      setViewYear((y) => y + 1)
    } else {
      setViewMonth((m) => m + 1)
    }
  }

  // Set date part
  const handleSelectDay = (day: number) => {
    const updated = new Date(viewYear, viewMonth, day, selectedHour24, selectedMinute)
    onChange(toDateTimeLocalString(updated))
  }

  // Set hour / minute / period
  const updateTime = (h12: number, min: number, p: "AM" | "PM") => {
    let h24 = h12 % 12
    if (p === "PM") h24 += 12
    const updated = new Date(selectedYear, selectedMonth, selectedDay, h24, min)
    onChange(toDateTimeLocalString(updated))
  }

  // Quick preset shortcuts
  const applyPresetMinutes = (offsetMinutes: number) => {
    const now = new Date()
    now.setMinutes(now.getMinutes() + offsetMinutes)
    now.setSeconds(0, 0)
    onChange(toDateTimeLocalString(now))
    setViewYear(now.getFullYear())
    setViewMonth(now.getMonth())
  }

  const applyTomorrow = (hour24: number) => {
    const d = new Date()
    d.setDate(d.getDate() + 1)
    d.setHours(hour24, 0, 0, 0)
    onChange(toDateTimeLocalString(d))
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  // Generate calendar days
  const calendarDays = React.useMemo(() => {
    const firstDayIndex = (new Date(viewYear, viewMonth, 1).getDay() + 6) % 7 // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate()
    const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate()

    const days: Array<{
      day: number
      isCurrentMonth: boolean
      isPast: boolean
      isSelected: boolean
      isToday: boolean
    }> = []

    const now = new Date()
    const todayYear = now.getFullYear()
    const todayMonth = now.getMonth()
    const todayDate = now.getDate()

    // Leading days from previous month
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      days.push({
        day: daysInPrevMonth - i,
        isCurrentMonth: false,
        isPast: true,
        isSelected: false,
        isToday: false,
      })
    }

    // Days in current month
    for (let d = 1; d <= daysInMonth; d++) {
      const checkDate = new Date(viewYear, viewMonth, d, 23, 59, 59)
      const isPast = checkDate.getTime() < now.getTime()
      const isSelected =
        viewYear === selectedYear && viewMonth === selectedMonth && d === selectedDay
      const isToday =
        viewYear === todayYear && viewMonth === todayMonth && d === todayDate

      days.push({
        day: d,
        isCurrentMonth: true,
        isPast,
        isSelected,
        isToday,
      })
    }

    // Trailing days to fill 42 cells (6 rows * 7 cols)
    const remaining = 42 - days.length
    for (let i = 1; i <= remaining; i++) {
      days.push({
        day: i,
        isCurrentMonth: false,
        isPast: false,
        isSelected: false,
        isToday: false,
      })
    }

    return days
  }, [viewYear, viewMonth, selectedYear, selectedMonth, selectedDay])

  // Relative time badge calculation
  const relativeBadge = React.useMemo(() => {
    const diffMs = parsedDate.getTime() - Date.now()
    if (diffMs < 0) return "Past"
    const diffMins = Math.round(diffMs / (60 * 1000))
    if (diffMins < 60) return `in ${diffMins}m`
    const diffHours = Math.floor(diffMins / 60)
    const remMins = diffMins % 60
    if (diffHours < 24) return `in ${diffHours}h ${remMins > 0 ? `${remMins}m` : ""}`
    const diffDays = Math.floor(diffHours / 24)
    return `in ${diffDays}d`
  }, [parsedDate])

  const formattedDisplay = React.useMemo(() => {
    try {
      return parsedDate.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
      })
    } catch {
      return value.replace("T", " ")
    }
  }, [parsedDate, value])

  return (
    <div className={`space-y-1.5 ${className}`} ref={containerRef}>
      {label && (
        <div className="flex items-center justify-between">
          <label className="font-semibold text-foreground text-xs">{label}</label>
          <span className="text-[10px] text-amber-500 font-semibold font-mono">IST (UTC+5:30)</span>
        </div>
      )}

      {/* Styled Interactive Trigger Card */}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-background/90 hover:bg-muted/70 border text-left transition-all cursor-pointer shadow-xs ${
          open
            ? "border-amber-500 ring-2 ring-amber-500/20 bg-amber-500/5"
            : "border-border hover:border-amber-500/50"
        }`}
      >
        <div className="flex items-center gap-2.5 truncate">
          <div className="p-2 rounded-lg bg-amber-500/10 text-amber-500 shrink-0">
            <CalendarIcon className="w-4 h-4" />
          </div>
          <div className="truncate">
            <div className="text-xs font-bold text-foreground font-mono truncate">
              {formattedDisplay}
            </div>
            <div className="text-[10px] text-muted-foreground flex items-center gap-1.5 mt-0.5">
              <span>Click to change date & time</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
            {relativeBadge}
          </span>
          {open ? (
            <ChevronUp className="w-4 h-4 text-amber-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </div>
      </button>

      {/* Collapsible Stylish Date & Time Control Panel */}
      {open && (
        <div className="p-3.5 rounded-2xl bg-card border border-amber-500/30 shadow-xl space-y-3 animate-in fade-in-50 duration-150">
          {/* Quick Presets Row */}
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-amber-400" />
              <span>Quick Presets</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "+10 Min", fn: () => applyPresetMinutes(10) },
                { label: "+30 Min", fn: () => applyPresetMinutes(30) },
                { label: "+1 Hour", fn: () => applyPresetMinutes(60) },
                { label: "+3 Hours", fn: () => applyPresetMinutes(180) },
                { label: "Tomorrow 9 AM", fn: () => applyTomorrow(9) },
                { label: "Tomorrow 6 PM", fn: () => applyTomorrow(18) },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={preset.fn}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-muted hover:bg-amber-500/15 hover:text-amber-400 hover:border-amber-500/30 border border-border transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-border/60">
            {/* Left: Interactive Calendar */}
            <div className="space-y-2">
              {/* Calendar Header */}
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-bold text-foreground">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                    title="Previous Month"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
                    title="Next Month"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Day Names Grid */}
              <div className="grid grid-cols-7 gap-1 text-center">
                {DAYS_OF_WEEK.map((d) => (
                  <span key={d} className="text-[10px] font-semibold text-muted-foreground">
                    {d}
                  </span>
                ))}
              </div>

              {/* Days Grid */}
              <div className="grid grid-cols-7 gap-1 text-center">
                {calendarDays.map((cell, idx) => {
                  if (!cell.isCurrentMonth) {
                    return (
                      <span
                        key={idx}
                        className="h-6 text-[11px] flex items-center justify-center text-muted-foreground/20 select-none"
                      >
                        {cell.day}
                      </span>
                    )
                  }

                  if (cell.isPast && !cell.isToday) {
                    return (
                      <span
                        key={idx}
                        className="h-6 text-[11px] flex items-center justify-center text-muted-foreground/30 select-none cursor-not-allowed"
                      >
                        {cell.day}
                      </span>
                    )
                  }

                  const isSelected = cell.isSelected
                  const isToday = cell.isToday

                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSelectDay(cell.day)}
                      className={`h-6 w-6 mx-auto rounded-md text-[11px] font-semibold flex items-center justify-center transition-all cursor-pointer ${
                        isSelected
                          ? "bg-amber-500 text-white shadow-xs font-bold"
                          : isToday
                          ? "border border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                          : "hover:bg-muted text-foreground"
                      }`}
                    >
                      {cell.day}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Right: Time Selector */}
            <div className="space-y-2 sm:pl-3 sm:border-l sm:border-border/60">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3 text-amber-400" />
                  <span>Time (IST)</span>
                </span>

                {/* AM / PM Segmented Control */}
                <div className="inline-flex rounded-lg bg-muted p-0.5 border border-border">
                  <button
                    type="button"
                    onClick={() => updateTime(selectedHour12, selectedMinute, "AM")}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all cursor-pointer ${
                      period === "AM"
                        ? "bg-amber-500 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    AM
                  </button>
                  <button
                    type="button"
                    onClick={() => updateTime(selectedHour12, selectedMinute, "PM")}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all cursor-pointer ${
                      period === "PM"
                        ? "bg-amber-500 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    PM
                  </button>
                </div>
              </div>

              {/* Quick Hour Grid */}
              <div>
                <label className="text-[9px] uppercase font-bold text-muted-foreground block mb-1">
                  Hour ({period})
                </label>
                <div className="grid grid-cols-6 gap-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((h) => {
                    const isSelected = selectedHour12 === h
                    return (
                      <button
                        key={h}
                        type="button"
                        onClick={() => updateTime(h, selectedMinute, period)}
                        className={`h-7 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                          isSelected
                            ? "bg-amber-500 text-white font-bold shadow-xs"
                            : "bg-muted hover:bg-muted/80 text-foreground"
                        }`}
                      >
                        {pad(h)}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Quick Minute Grid */}
              <div>
                <label className="text-[9px] uppercase font-bold text-muted-foreground block mb-1">
                  Minute
                </label>
                <div className="grid grid-cols-6 gap-1">
                  {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => {
                    const isSelected = selectedMinute === m
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => updateTime(selectedHour12, m, period)}
                        className={`h-7 rounded-md text-[11px] font-semibold transition-all cursor-pointer ${
                          isSelected
                            ? "bg-amber-500 text-white font-bold shadow-xs"
                            : "bg-muted hover:bg-muted/80 text-foreground"
                        }`}
                      >
                        :{pad(m)}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Fine-tune minute picker */}
              <div className="flex items-center gap-2 pt-1">
                <span className="text-[10px] text-muted-foreground">Custom:</span>
                <input
                  type="number"
                  min="0"
                  max="59"
                  value={selectedMinute}
                  onChange={(e) => {
                    const val = Math.max(0, Math.min(59, Number(e.target.value) || 0))
                    updateTime(selectedHour12, val, period)
                  }}
                  className="w-16 h-7 px-2 rounded-md bg-muted border border-border text-center text-xs font-mono font-semibold"
                />
                <span className="text-[10px] text-muted-foreground">mins</span>
              </div>
            </div>
          </div>

          {/* Confirm Footer */}
          <div className="pt-2.5 border-t border-border/60 flex items-center justify-between">
            <div className="text-[10px] text-muted-foreground flex items-center gap-1 truncate max-w-[200px]">
              <Clock className="w-3 h-3 text-amber-500 shrink-0" />
              <span className="font-mono text-foreground font-semibold truncate">
                {formattedDisplay}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs cursor-pointer shadow-xs transition-colors"
            >
              <Check className="w-3 h-3" />
              <span>Apply Time</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
