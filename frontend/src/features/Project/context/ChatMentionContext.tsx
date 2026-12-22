import { createContext, useContext, useEffect, useRef } from 'react'
import type { Reference } from 'shared/references'

import { usePanelContext } from './PanelContext'

type Mention = (references: readonly Reference[]) => void

interface ChatMentionValue {
  mention: Mention
  register: (target: Mention) => () => void
}

const ChatMentionContext = createContext<ChatMentionValue | null>(null)

/**
 * Only one composer is mounted at a time.
 */
export function ChatMentionProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const target = useRef<Mention | null>(null)

  return (
    <ChatMentionContext.Provider
      value={{
        mention: (references) => target.current?.(references),
        register: (next) => {
          target.current = next
          return () => {
            if (target.current === next) target.current = null
          }
        },
      }}
    >
      {children}
    </ChatMentionContext.Provider>
  )
}

export function useChatMention() {
  const ctx = useContext(ChatMentionContext)
  if (!ctx) {
    throw new Error('useChatMention must be used within ChatMentionProvider')
  }
  return ctx
}

export function useMentionTarget(target: Mention) {
  const { register } = useChatMention()
  useEffect(() => register(target), [register, target])
}

export function useMentionInChat(): Mention {
  const { mention } = useChatMention()
  const { agentRef, setIsAgentCollapsed } = usePanelContext()
  return (references) => {
    const panel = agentRef.current
    if (panel?.isCollapsed()) {
      panel.expand()
      setIsAgentCollapsed(false)
    }
    mention(references)
  }
}
