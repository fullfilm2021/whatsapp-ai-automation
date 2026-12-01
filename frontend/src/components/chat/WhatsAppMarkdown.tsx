import React, { Fragment } from "react"

interface WhatsAppMarkdownProps {
  text: string
  isOutgoing?: boolean
  className?: string
}

/**
 * Clean plain text helper: strips WhatsApp formatting (*, _, ~, `, >)
 * Perfect for sidebar previews, notifications, and tooltips.
 */
export function cleanWhatsAppMarkdown(text: string): string {
  if (!text) return ""
  let clean = text
    // Strip quoted prefix
    .replace(/^\[(?:User replied to|Quoted)\s+[^:]+:\s*"[\s\S]*?"\](?:\r?\n|\s*)*/i, "")
    // Strip code blocks
    .replace(/```[\s\S]*?```/g, "[Code]")
    // Strip inline code
    .replace(/`([^`\n]+)`/g, "$1")
    // Strip bold
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*/g, "$1")
    // Strip italic
    .replace(/__([^\n_]+?)__/g, "$1")
    .replace(/_([^_\s\n](?:[^_\n]*?[^_\s\n])?)_/g, "$1")
    // Strip strikethrough
    .replace(/~~([^~\n]+?)~~/g, "$1")
    .replace(/~([^~\s\n](?:[^~\n]*?[^~\s\n])?)~/g, "$1")
    // Strip blockquote markers
    .replace(/^>\s*/gm, "")
    // Collapse multi-spaces
    .replace(/\s+/g, " ")
    .trim()

  return clean
}

/**
 * Authentic WhatsApp Markdown Parser & Renderer Component
 * Renders:
 * - Bold (*text* & **text**)
 * - Italic (_text_)
 * - Strikethrough (~text~ & ~~text~~)
 * - Monospace (`code` & ```code block```)
 * - WhatsApp Blockquotes (> text)
 * - Bullet Lists (* item, - item) & Numbered Lists (1. item)
 * - Clickable URLs (https://...)
 * - Quoted reply preview header
 */
export function WhatsAppMarkdown({ text, isOutgoing = false, className = "" }: WhatsAppMarkdownProps) {
  if (!text) return null

  // 1. Check for Quoted / Replied message header: [Quoted ...: "..."]
  const quoteMatch = text.match(
    /^\[(?:User replied to|Quoted)\s+(Assistant\/Bot's message|User's own message|AI\/Assistant's message|User's message|[^:]+):\s*"([\s\S]*?)"\](?:\r?\n|\s*)([\s\S]*)$/i
  )

  let quotedAuthor = ""
  let quotedContent = ""
  let mainBody = text

  if (quoteMatch) {
    const rawTarget = quoteMatch[1].trim()
    quotedContent = quoteMatch[2].trim()
    mainBody = quoteMatch[3] || ""

    if (/User/i.test(rawTarget)) {
      quotedAuthor = "Customer"
    } else {
      quotedAuthor = "Assistant / AI"
    }
  }

  // 2. Handle Multi-message break if present
  const messageChunks = mainBody.split(/---MSG_BREAK---/g)

  return (
    <div className={`space-y-2 select-text font-sans ${className}`}>
      {/* Quoted Header if present */}
      {quotedContent && (
        <div
          className={`border-l-4 rounded-r-lg p-2 mb-1.5 text-[11px] leading-snug backdrop-blur-xs ${
            isOutgoing
              ? "border-emerald-700 bg-emerald-700/10 dark:border-emerald-400 dark:bg-emerald-400/10 text-emerald-950 dark:text-emerald-100"
              : "border-[#0284c7] bg-[#0284c7]/10 dark:border-[#53bdeb] dark:bg-[#53bdeb]/10 text-slate-800 dark:text-zinc-200"
          }`}
        >
          <div className="font-semibold text-[10px] uppercase tracking-wider opacity-90 mb-0.5">
            {quotedAuthor}
          </div>
          <div className="italic line-clamp-2 text-[11px] opacity-80">
            {quotedContent}
          </div>
        </div>
      )}

      {/* Render each distinct message chunk */}
      {messageChunks.map((chunk, chunkIdx) => (
        <Fragment key={chunkIdx}>
          {chunkIdx > 0 && (
            <div className="my-2 border-t border-dashed border-black/10 dark:border-white/15" />
          )}
          {renderBlockMarkdown(chunk, isOutgoing, `chunk-${chunkIdx}`)}
        </Fragment>
      ))}
    </div>
  )
}

/**
 * Block-level parser: splits text into code blocks, blockquotes, lists, and normal lines
 */
function renderBlockMarkdown(content: string, isOutgoing: boolean, keyPrefix: string): React.ReactNode {
  if (!content) return null

  // Extract triple backtick code blocks first
  const codeBlockRegex = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g
  const blocks: React.ReactNode[] = []
  let lastIndex = 0
  let codeMatch: RegExpExecArray | null

  while ((codeMatch = codeBlockRegex.exec(content)) !== null) {
    if (codeMatch.index > lastIndex) {
      const textBefore = content.substring(lastIndex, codeMatch.index)
      blocks.push(renderLinesAndQuotes(textBefore, isOutgoing, `${keyPrefix}-before-${lastIndex}`))
    }

    const lang = codeMatch[1]?.trim()
    const code = codeMatch[2]

    blocks.push(
      <div key={`${keyPrefix}-code-${codeMatch.index}`} className="my-1.5 rounded-lg overflow-hidden border border-black/10 dark:border-white/10 bg-black/15 dark:bg-black/50 text-[11px]">
        {lang && (
          <div className="px-2.5 py-1 text-[9px] font-mono uppercase tracking-wider text-slate-600 dark:text-zinc-400 bg-black/5 dark:bg-white/5 border-b border-black/5 dark:border-white/5">
            {lang}
          </div>
        )}
        <pre className="p-2.5 font-mono overflow-x-auto whitespace-pre leading-relaxed text-slate-900 dark:text-zinc-100">
          <code>{code}</code>
        </pre>
      </div>
    )

    lastIndex = codeBlockRegex.lastIndex
  }

  if (lastIndex < content.length) {
    const textRemaining = content.substring(lastIndex)
    blocks.push(renderLinesAndQuotes(textRemaining, isOutgoing, `${keyPrefix}-after-${lastIndex}`))
  }

  return <div className="space-y-0.5">{blocks}</div>
}

/**
 * Parses consecutive lines into Blockquotes, Lists, or Normal lines
 */
function renderLinesAndQuotes(text: string, isOutgoing: boolean, keyPrefix: string): React.ReactNode {
  if (!text) return null
  const lines = text.split(/\r?\n/)
  const elements: React.ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // 1. WhatsApp Blockquote (> quote)
    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^>\s?/, ""))
        i++
      }

      elements.push(
        <div
          key={`${keyPrefix}-quote-${i}`}
          className={`border-l-[3px] rounded-r-md px-2.5 py-1 my-1 leading-relaxed ${
            isOutgoing
              ? "border-emerald-700 bg-emerald-800/10 dark:border-emerald-400 dark:bg-black/25 text-slate-800 dark:text-zinc-200"
              : "border-[#25d366] bg-emerald-500/10 dark:border-[#25d366] dark:bg-black/25 text-slate-800 dark:text-zinc-200"
          }`}
        >
          {quoteLines.map((qLine, qIdx) => (
            <div key={qIdx} className="min-h-[1.25em]">
              {renderInlineWhatsApp(qLine, isOutgoing, `${keyPrefix}-q-${qIdx}`)}
            </div>
          ))}
        </div>
      )
      continue
    }

    // 2. Empty line (Paragraph spacer)
    if (!line.trim()) {
      elements.push(<div key={`${keyPrefix}-empty-${i}`} className="h-2" />)
      i++
      continue
    }

    // 3. Bullet list item (* item or - item, with mandatory space after bullet)
    const bulletMatch = line.match(/^[\*\-]\s+(.+)$/)
    if (bulletMatch) {
      elements.push(
        <div key={`${keyPrefix}-bullet-${i}`} className="flex items-start gap-2 pl-1 py-0.5">
          <span className={`select-none font-bold text-xs leading-tight ${isOutgoing ? "text-emerald-800 dark:text-emerald-400" : "text-emerald-600 dark:text-emerald-400"}`}>
            •
          </span>
          <div className="flex-1 leading-relaxed">
            {renderInlineWhatsApp(bulletMatch[1], isOutgoing, `${keyPrefix}-b-${i}`)}
          </div>
        </div>
      )
      i++
      continue
    }

    // 4. Numbered list item (1. item)
    const numberedMatch = line.match(/^(\d+)\.\s+(.+)$/)
    if (numberedMatch) {
      elements.push(
        <div key={`${keyPrefix}-num-${i}`} className="flex items-start gap-2 pl-1 py-0.5">
          <span className="select-none font-mono text-[10px] text-slate-500 dark:text-zinc-400 pt-0.5">
            {numberedMatch[1]}.
          </span>
          <div className="flex-1 leading-relaxed">
            {renderInlineWhatsApp(numberedMatch[2], isOutgoing, `${keyPrefix}-n-${i}`)}
          </div>
        </div>
      )
      i++
      continue
    }

    // 5. Standard line
    elements.push(
      <div key={`${keyPrefix}-line-${i}`} className="min-h-[1.25em] leading-relaxed">
        {renderInlineWhatsApp(line, isOutgoing, `${keyPrefix}-l-${i}`)}
      </div>
    )
    i++
  }

  return <Fragment key={keyPrefix}>{elements}</Fragment>
}

/**
 * Inline WhatsApp Parser:
 * Matches URLs, Inline Code (`code`), Bold (*bold* / **bold**),
 * Italic (_italic_), and Strikethrough (~strike~ / ~~strike~~).
 */
function renderInlineWhatsApp(text: string, isOutgoing: boolean, keyPrefix: string): React.ReactNode {
  if (!text) return null

  // First split by clickable URLs so internal URL characters aren't parsed as formatting
  const urlRegex = /(https?:\/\/[^\s<]+)/g
  const urlParts: React.ReactNode[] = []
  let lastIndex = 0
  let urlMatch: RegExpExecArray | null

  while ((urlMatch = urlRegex.exec(text)) !== null) {
    if (urlMatch.index > lastIndex) {
      const textBefore = text.substring(lastIndex, urlMatch.index)
      urlParts.push(...parseInlineFormatting(textBefore, isOutgoing, `${keyPrefix}-txt-${lastIndex}`))
    }

    const fullUrl = urlMatch[0]
    let cleanUrl = fullUrl
    let trailing = ""

    // Strip trailing punctuation if not part of URL
    if (/[.,!?:;]$/.test(cleanUrl)) {
      trailing = cleanUrl.slice(-1) + trailing
      cleanUrl = cleanUrl.slice(0, -1)
    }
    if (cleanUrl.endsWith(")") && !cleanUrl.includes("(")) {
      trailing = ")" + trailing
      cleanUrl = cleanUrl.slice(0, -1)
    }

    urlParts.push(
      <a
        key={`${keyPrefix}-link-${urlMatch.index}`}
        href={cleanUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className={`underline hover:opacity-80 break-all font-medium transition-opacity ${
          isOutgoing
            ? "text-emerald-950 dark:text-[#53bdeb] underline decoration-emerald-700/50 dark:decoration-[#53bdeb]/50"
            : "text-[#027eb5] dark:text-[#53bdeb] underline decoration-[#027eb5]/50 dark:decoration-[#53bdeb]/50"
        }`}
      >
        {cleanUrl}
      </a>
    )

    if (trailing) {
      urlParts.push(trailing)
    }

    lastIndex = urlRegex.lastIndex
  }

  if (lastIndex < text.length) {
    const textRemaining = text.substring(lastIndex)
    urlParts.push(...parseInlineFormatting(textRemaining, isOutgoing, `${keyPrefix}-txt-${lastIndex}`))
  }

  return <Fragment key={keyPrefix}>{urlParts}</Fragment>
}

/**
 * Formats inline symbols: `code`, *bold*, _italic_, ~strike~
 */
function parseInlineFormatting(text: string, isOutgoing: boolean, keyPrefix: string): React.ReactNode[] {
  if (!text) return []

  // Combined token regex for WhatsApp syntax
  // 1: `inline code`
  // 2: **double asterisk bold**
  // 3: *single asterisk bold*
  // 4: _italic_
  // 5: ~strikethrough~
  const tokenRegex = /(`([^`\n]+)`|\*\*([^*\n]+?)\*\*|\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*|__([^\n_]+?)__|_([^_\s\n](?:[^_\n]*?[^_\s\n])?)_|~~([^~\n]+?)~~|~([^~\s\n](?:[^~\n]*?[^~\s\n])?)~)/g

  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.substring(lastIndex, match.index))
    }

    const [
      ,
      , inlineCode,
      boldDbl,
      boldSingle,
      italicDbl,
      italicSingle,
      strikeDbl,
      strikeSingle
    ] = match

    const key = `${keyPrefix}-tok-${match.index}`

    if (inlineCode !== undefined) {
      nodes.push(
        <code
          key={key}
          className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 text-amber-800 dark:text-amber-300 border border-black/5 dark:border-white/5 font-medium"
        >
          {inlineCode}
        </code>
      )
    } else if (boldDbl !== undefined || boldSingle !== undefined) {
      const boldText = boldDbl !== undefined ? boldDbl : boldSingle
      nodes.push(
        <strong
          key={key}
          className={`font-bold tracking-tight ${
            isOutgoing ? "text-slate-900 dark:text-white" : "text-slate-900 dark:text-white"
          }`}
        >
          {/* Recursively allow italics inside bold if any */}
          {parseInlineFormatting(boldText, isOutgoing, `${key}-b`)}
        </strong>
      )
    } else if (italicDbl !== undefined || italicSingle !== undefined) {
      const italicText = italicDbl !== undefined ? italicDbl : italicSingle
      nodes.push(
        <em
          key={key}
          className={`italic ${
            isOutgoing ? "text-slate-900/95 dark:text-[#e9edef]/95" : "text-slate-800 dark:text-zinc-200"
          }`}
        >
          {parseInlineFormatting(italicText, isOutgoing, `${key}-i`)}
        </em>
      )
    } else if (strikeDbl !== undefined || strikeSingle !== undefined) {
      const strikeText = strikeDbl !== undefined ? strikeDbl : strikeSingle
      nodes.push(
        <del key={key} className="line-through opacity-75 decoration-current">
          {parseInlineFormatting(strikeText, isOutgoing, `${key}-s`)}
        </del>
      )
    }

    lastIndex = tokenRegex.lastIndex
  }

  if (lastIndex < text.length) {
    nodes.push(text.substring(lastIndex))
  }

  return nodes
}
