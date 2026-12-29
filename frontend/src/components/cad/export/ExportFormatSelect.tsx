import { useId } from 'react'

import { FieldSelect } from '@/components/custom/FieldSelect'

export type ExportFormat = {
  id: string
  label: string
  ext: string
  description: string
  group: string
}

export function ExportFormatSelect({
  formats,
  selected,
  onSelect,
  disabled,
}: {
  formats: ExportFormat[]
  selected: string
  onSelect: (id: string) => void
  disabled: boolean
}) {
  const id = useId()
  const active = formats.find((format) => format.id === selected)
  const groups = new Map<string, ExportFormat[]>()
  for (const format of formats) {
    const group = groups.get(format.group) ?? []
    group.push(format)
    groups.set(format.group, group)
  }

  return (
    <div className='grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 text-xs'>
      <label htmlFor={id} className='font-medium'>
        Format
      </label>
      <FieldSelect
        id={id}
        value={selected}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        className='has-disabled:opacity-60'
        onChange={(event) => onSelect(event.target.value)}
      >
        {[...groups].map(([group, items]) => (
          <optgroup key={group} label={group}>
            {items.map((format) => (
              <option key={format.id} value={format.id}>
                {format.label} (.{format.ext})
              </option>
            ))}
          </optgroup>
        ))}
      </FieldSelect>
      <p id={`${id}-help`} className='col-start-2 text-muted'>
        {active?.description}
      </p>
    </div>
  )
}
