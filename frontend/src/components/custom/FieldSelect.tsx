import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import type { ComponentProps } from 'react'

import { Icon } from '@/components/icons/HugeIcon'
import { cn } from '@/lib/utils'

export function FieldSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <select
        {...props}
        className='h-8 w-full appearance-none rounded-md border border-border bg-background pr-8 pl-2.5 text-sm focus-visible:outline-2 focus-visible:outline-focus forced-colors:appearance-auto'
      />
      <Icon
        icon={ArrowDown01Icon}
        size={12}
        aria-hidden
        className='pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 forced-colors:hidden'
      />
    </div>
  )
}
