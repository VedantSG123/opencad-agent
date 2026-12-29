import { Button, Tooltip } from '@heroui/react'
import {
  ArrowDown01Icon,
  BanIcon,
  TerminalIcon,
} from '@hugeicons/core-free-icons'
import * as React from 'react'

import { Icon } from '@/components/icons/HugeIcon'
import { cn } from '@/lib/utils'
import type { LogEntry } from '@/types'

interface ConsoleProps {
  logs: LogEntry[]
  title?: string
  emptyMessage?: string
  onClear?: () => void
  onClose?: () => void
  closeLabel?: string
  className?: string
}

const consoleButtonClass =
  'size-6 min-w-0 rounded-sm p-0 text-foreground/65 hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-focus'

export function Console({
  logs,
  title = 'Execution Console',
  emptyMessage = 'No output yet.',
  onClear,
  onClose,
  closeLabel = 'Minimize console',
  className,
}: ConsoleProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [logs])

  return (
    <section
      aria-label={title}
      className={cn(
        'flex h-full min-w-0 flex-col overflow-hidden border-t border-border bg-background font-sans text-foreground select-text',
        className,
      )}
    >
      <div className='flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border bg-default/45 px-2.5 select-none'>
        <div className='flex min-w-0 items-center gap-2 text-xs font-medium'>
          <Icon
            icon={TerminalIcon}
            size={14}
            className='shrink-0 text-foreground/65'
            aria-hidden
          />
          <span className='truncate'>{title}</span>
        </div>
        <div className='flex shrink-0 items-center gap-1'>
          {onClear && (
            <Tooltip>
              <Button
                isIconOnly
                size='sm'
                variant='ghost'
                className={consoleButtonClass}
                onPress={onClear}
                aria-label='Clear console'
                isDisabled={logs.length === 0}
              >
                <Icon icon={BanIcon} className='-scale-x-100' aria-hidden />
              </Button>
              <Tooltip.Content>
                <p>Clear console</p>
              </Tooltip.Content>
            </Tooltip>
          )}
          {onClose && (
            <Tooltip>
              <Button
                isIconOnly
                size='sm'
                variant='ghost'
                className={consoleButtonClass}
                onPress={onClose}
                aria-label={closeLabel}
              >
                <Icon icon={ArrowDown01Icon} size={14} aria-hidden />
              </Button>
              <Tooltip.Content>
                <p>{closeLabel}</p>
              </Tooltip.Content>
            </Tooltip>
          )}
        </div>
      </div>

      <div ref={scrollRef} className='flex-1 min-h-0 overflow-y-auto'>
        {logs.length === 0 ? (
          <p className='px-2.5 py-2 text-xs text-foreground/65'>
            {emptyMessage}
          </p>
        ) : (
          <ol className='grid grid-cols-[auto_auto_minmax(0,1fr)] divide-y divide-border/60 font-mono text-xs leading-4'>
            {logs.map((log, index) => (
              <li
                key={log.timestamp + '-' + index}
                className='col-span-full grid grid-cols-subgrid items-baseline gap-x-2.5 px-2.5 py-1'
              >
                <span className='text-[11px] whitespace-nowrap text-foreground/65 select-none'>
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span
                  className={cn(
                    'text-[11px] font-medium text-foreground/65 uppercase select-none',
                    log.type === 'warn' &&
                      'text-[color:color-mix(in_oklab,var(--warning)_55%,var(--foreground))]',
                    log.type === 'error' &&
                      'text-[color:color-mix(in_oklab,var(--danger)_60%,var(--foreground))]',
                  )}
                >
                  {log.type}
                </span>
                <span className='wrap-anywhere whitespace-pre-wrap'>
                  {log.text}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}
