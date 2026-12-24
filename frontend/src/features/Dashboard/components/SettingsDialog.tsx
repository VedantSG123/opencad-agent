import { Modal } from '@heroui/react'
import {
  Key01Icon,
  PaintBrush02Icon,
  PythonIcon,
} from '@hugeicons/core-free-icons'
import { useState } from 'react'

import { Icon } from '@/components/icons/HugeIcon'
import { ProvidersPanel } from '@/features/Providers/components/ProvidersPanel'
import { cn } from '@/lib/utils'

import { AppearanceSettings } from './settings/AppearanceSettings'
import { PythonSettings } from './settings/PythonSettings'

const SETTINGS_CATEGORIES = [
  { id: 'appearance', label: 'Appearance', icon: PaintBrush02Icon },
  { id: 'providers', label: 'Providers', icon: Key01Icon },
  { id: 'build123d', label: 'build123d', icon: PythonIcon },
] as const

type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number]['id']

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SettingsDialog({ open, onOpenChange }: SettingsDialogProps) {
  const [category, setCategory] = useState<SettingsCategory>('appearance')

  return (
    <Modal>
      <Modal.Backdrop isOpen={open} onOpenChange={onOpenChange}>
        <Modal.Container size='lg'>
          <Modal.Dialog className='h-112 max-h-[85vh] max-w-2xl overflow-hidden rounded-lg p-0'>
            <Modal.Header className='shrink-0 border-b border-border bg-default/40 px-4 py-3'>
              <Modal.Heading className='text-sm font-semibold'>
                Settings
              </Modal.Heading>
              <Modal.CloseTrigger className='top-2 right-2 rounded-sm' />
            </Modal.Header>

            <div className='flex min-h-0 flex-1 flex-col sm:flex-row'>
              <nav
                aria-label='Settings categories'
                className='flex shrink-0 gap-0.5 overflow-x-auto border-b border-border bg-default/25 p-1.5 sm:w-37 sm:flex-col sm:overflow-x-visible sm:border-r sm:border-b-0'
              >
                {SETTINGS_CATEGORIES.map((item) => (
                  <button
                    key={item.id}
                    type='button'
                    aria-current={category === item.id ? 'true' : undefined}
                    onClick={() => setCategory(item.id)}
                    className={cn(
                      'flex h-8 shrink-0 items-center gap-2 rounded-sm border border-transparent px-2 text-left text-sm whitespace-nowrap text-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground/60',
                      category === item.id
                        ? 'border-border bg-default font-medium text-foreground'
                        : 'hover:bg-default/70 hover:text-foreground',
                    )}
                  >
                    <Icon icon={item.icon} size={14} aria-hidden />
                    {item.label}
                  </button>
                ))}
              </nav>
              <div
                key={category}
                className='min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:px-5'
              >
                {category === 'appearance' && <AppearanceSettings />}
                {category === 'providers' && <ProvidersPanel />}
                {category === 'build123d' && <PythonSettings />}
              </div>
            </div>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
