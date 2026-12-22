import { Description, Label, NumberField } from '@heroui/react'
import { zipSync } from 'fflate'
import * as React from 'react'

import { ExportDialog } from '@/components/cad/export/ExportDialog'
import type { ExportOutput } from '@/components/cad/export/ExportDialog'
import type { ExportFormat } from '@/components/cad/export/ExportFormatSelect'
import { getBuilderApi } from '@/kernels/replicad/builderApi'
import type {
  ExportFileTypes,
  MeshRenderOutput,
  SvgRenderOutput,
} from '@/types'
import type { Project } from '@/types/project'

interface ReplicadExportDialogProps {
  isOpen: boolean
  onClose: () => void
  project: Project
  shapes?: (MeshRenderOutput | SvgRenderOutput)[] | null
}

type ReplicadFormat = ExportFileTypes | 'svg'
type ReplicadExportFormat = ExportFormat & { id: ReplicadFormat }

const stepperClass =
  'h-8 grid-cols-[1.75rem_minmax(0,1fr)_1.75rem] rounded-md border border-border shadow-none'

const BINARY_STL: ReplicadExportFormat = {
  id: 'stl-binary',
  label: 'STL (binary)',
  ext: 'stl',
  description: 'Compact triangle mesh without colour.',
  group: 'Mesh',
}

const SOLID_FORMATS: ReplicadExportFormat[] = [
  {
    id: 'step',
    label: 'STEP',
    ext: 'step',
    description: 'Exact solid geometry, one STEP file per part.',
    group: 'Solid',
  },
  {
    id: 'step-assembly',
    label: 'STEP assembly',
    ext: 'step',
    description: 'One STEP assembly with part names and colours.',
    group: 'Solid',
  },
  BINARY_STL,
  {
    id: 'stl',
    label: 'STL (ASCII)',
    ext: 'stl',
    description: 'Triangle mesh stored as plain text.',
    group: 'Mesh',
  },
]

const DRAWING_FORMATS: ReplicadExportFormat[] = [
  {
    id: 'svg',
    label: 'SVG',
    ext: 'svg',
    description: 'Vector drawing of every sketch, on one merged canvas.',
    group: 'Drawing',
  },
]

export function ReplicadExportDialog({
  isOpen,
  onClose,
  project,
  shapes,
}: ReplicadExportDialogProps) {
  const isSvgOnly = !!(
    shapes?.length && shapes.every((shape) => shape.format === 'svg')
  )
  const formats = isSvgOnly ? DRAWING_FORMATS : SOLID_FORMATS
  const [selection, setFormat] = React.useState<ReplicadFormat>(
    isSvgOnly ? 'svg' : 'stl-binary',
  )
  const [tolerance, setTolerance] = React.useState<number>(0.01)
  const [angularTolerance, setAngularTolerance] = React.useState<number>(30)

  const selected =
    formats.find((item) => item.id === selection) ??
    (isSvgOnly ? DRAWING_FORMATS[0] : BINARY_STL)
  const format = selected.id
  const extension = selected.ext
  const baseProjectName =
    project.name.replace(/[^a-zA-Z0-9-_]/g, '_') || 'model'
  const partCount = shapes?.filter((shape) => shape.format === '3d').length ?? 0
  const isArchive = partCount > 1 && format !== 'step-assembly'
  const filename = isArchive
    ? `${baseProjectName}_export.zip`
    : `${baseProjectName}.${extension}`

  function handleFormatChange(id: string) {
    const next = formats.find((item) => item.id === id)
    if (next) setFormat(next.id)
  }

  async function prepareExport(): Promise<ExportOutput> {
    if (format === 'svg') {
      const svgShapes = (shapes ?? []).filter(
        (s): s is SvgRenderOutput => s.format === 'svg',
      )
      if (svgShapes.length === 0) {
        return { error: 'No SVG drawings found in project.' }
      }

      const parseViewbox = (viewboxString: string) => {
        const [xStart, yStart, width, height] = viewboxString
          .split(/[\s,]+/)
          .map((v) => parseFloat(v))
        return { xStart, yStart, width, height }
      }

      const parsed = svgShapes.map((s) => parseViewbox(s.viewbox))
      const minX = Math.min(...parsed.map((v) => v.xStart))
      const minY = Math.min(...parsed.map((v) => v.yStart))
      const maxX = Math.max(...parsed.map((v) => v.xStart + v.width))
      const maxY = Math.max(...parsed.map((v) => v.yStart + v.height))
      const mergedViewbox = {
        xStart: minX,
        yStart: minY,
        width: maxX - minX,
        height: maxY - minY,
      }

      const viewboxStr = `${mergedViewbox.xStart} ${mergedViewbox.yStart} ${mergedViewbox.width} ${mergedViewbox.height}`

      let svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewboxStr}">\n`
      svgShapes.forEach((s) => {
        const pathData = Array.isArray(s.paths)
          ? s.paths.flat(Infinity).join(' ')
          : String(s.paths)
        let strokeDash = ''
        if (s.strokeType === 'dots') strokeDash = ' stroke-dasharray="1, 2"'
        else if (s.strokeType === 'dashes')
          strokeDash = ' stroke-dasharray="5, 5"'

        const color = s.color || '#ffffff'
        svgContent += `  <path d="${pathData}" stroke="${color}" fill="none"${strokeDash} vector-effect="non-scaling-stroke" />\n`
      })
      svgContent += `</svg>`

      return { blob: new Blob([svgContent], { type: 'image/svg+xml' }) }
    }

    const result = await getBuilderApi().exportToFile(
      format,
      'default_shapes',
      format.startsWith('stl')
        ? {
            tolerance: Number(tolerance) || 0.01,
            angularTolerance: Number(angularTolerance) || 30,
          }
        : undefined,
    )
    const logs = result.logs
    if (result.error) {
      return {
        error: result.message || 'Replicad could not export the model.',
        logs,
      }
    }
    if (result.files.length > 1 !== isArchive) {
      return {
        error: 'The number of parts changed. Review the export and try again.',
        logs,
      }
    }
    if (!isArchive) {
      const file = result.files[0]
      return file
        ? { blob: file.blob, logs }
        : { error: 'Replicad did not produce an export file.', logs }
    }

    const entries = new Map<string, Uint8Array>()
    const names = new Set<string>()
    for (const [index, file] of result.files.entries()) {
      const safeName = (file.name || `part_${index + 1}`).replace(
        /[^a-zA-Z0-9-_]/g,
        '_',
      )
      let entry = `${safeName}.${extension}`
      for (let suffix = 2; names.has(entry.toLowerCase()); suffix++) {
        entry = `${safeName}_${suffix}.${extension}`
      }
      names.add(entry.toLowerCase())
      entries.set(entry, new Uint8Array(await file.blob.arrayBuffer()))
    }
    return {
      blob: new Blob([zipSync(Object.fromEntries(entries))], {
        type: 'application/zip',
      }),
      logs,
    }
  }

  function meshOptions(disabled: boolean) {
    return (
      <fieldset className='flex flex-col gap-2 border-t border-border pt-2'>
        <legend className='pr-2 text-xs font-medium'>Mesh refinement</legend>
        <NumberField
          value={tolerance}
          onChange={(value) => setTolerance(value ?? 0.01)}
          minValue={0.001}
          step={0.001}
          isDisabled={disabled}
          className='grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-x-3'
        >
          <div className='flex min-w-0 flex-col'>
            <Label className='text-xs font-medium text-foreground'>
              Linear deflection (mm)
            </Label>
            <Description className='text-xs text-muted'>
              Max distance from the surface
            </Description>
          </div>
          <NumberField.Group className={stepperClass}>
            <NumberField.DecrementButton className='w-7 rounded-none' />
            <NumberField.Input className='px-1 py-0 text-center tabular-nums' />
            <NumberField.IncrementButton className='w-7 rounded-none' />
          </NumberField.Group>
        </NumberField>
        <NumberField
          value={angularTolerance}
          onChange={(value) => setAngularTolerance(value ?? 30)}
          minValue={1}
          maxValue={90}
          step={1}
          isDisabled={disabled}
          className='grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-x-3'
        >
          <div className='flex min-w-0 flex-col'>
            <Label className='text-xs font-medium text-foreground'>
              Angular deflection (°)
            </Label>
            <Description className='text-xs text-muted'>
              Max angle between adjacent facets
            </Description>
          </div>
          <NumberField.Group className={stepperClass}>
            <NumberField.DecrementButton className='w-7 rounded-none' />
            <NumberField.Input className='px-1 py-0 text-center tabular-nums' />
            <NumberField.IncrementButton className='w-7 rounded-none' />
          </NumberField.Group>
        </NumberField>
      </fieldset>
    )
  }

  let scope = 'One file from the current model'
  if (isSvgOnly) {
    scope = 'All sketches on one sheet'
  } else if (format === 'step-assembly') {
    scope = 'All parts in one assembly file'
  } else if (isArchive) {
    scope = `${partCount} parts, one file per part in a ZIP archive`
  }

  return (
    <ExportDialog
      isOpen={isOpen}
      onClose={onClose}
      formats={formats}
      format={format}
      onFormatChange={handleFormatChange}
      scope={scope}
      options={format.startsWith('stl') ? meshOptions : undefined}
      filename={filename}
      prepareExport={prepareExport}
    />
  )
}
