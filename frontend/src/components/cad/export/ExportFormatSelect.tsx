import { useId } from 'react'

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
      <select
        id={id}
        value={selected}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        className='h-8 min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-60'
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
      </select>
      <p id={`${id}-help`} className='col-start-2 text-muted'>
        {active?.description}
      </p>
    </div>
  )
}
