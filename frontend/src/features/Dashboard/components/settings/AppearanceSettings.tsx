import type { ThemeSetting } from 'shared'

import { FieldSelect } from '@/components/custom/FieldSelect'
import { useTheme } from '@/contexts/theme-context'

const THEME_OPTIONS = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
] as const satisfies { id: ThemeSetting; label: string }[]

export function AppearanceSettings() {
  const { theme, setTheme } = useTheme()

  return (
    <div className='flex flex-col gap-3'>
      <h3 className='text-sm font-semibold'>Appearance</h3>
      <div className='grid grid-cols-[minmax(0,1fr)_minmax(6rem,10rem)] items-center gap-3 border-t border-border py-3 text-sm'>
        <label htmlFor='settings-theme' className='font-medium'>
          Theme
        </label>
        <FieldSelect
          id='settings-theme'
          value={theme}
          onChange={(event) => {
            const selection = THEME_OPTIONS.find(
              (option) => option.id === event.target.value,
            )
            if (selection) setTheme(selection.id)
          }}
        >
          {THEME_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </FieldSelect>
      </div>
    </div>
  )
}
