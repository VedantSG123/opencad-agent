import * as React from 'react'

import { ExportDialog } from '@/components/cad/export/ExportDialog'
import type { ExportOutput } from '@/components/cad/export/ExportDialog'
import type { ExportFormat } from '@/components/cad/export/ExportFormatSelect'
import { classifyOpenScadLog, useNodeOpenSCAD } from '@/hooks/useNodeOpenSCAD'
import type { CompileResult } from '@/kernels/openscad/nodeOpenSCADApi'
import type { LogEntry } from '@/types'
import type { Project } from '@/types/project'

const MESH_FORMATS: ExportFormat[] = [
  {
    id: 'binstl',
    label: 'STL (binary)',
    ext: 'stl',
    description: 'Compact triangle mesh without colour.',
    group: 'Mesh',
  },
  {
    id: 'asciistl',
    label: 'STL (ASCII)',
    ext: 'stl',
    description: 'Triangle mesh stored as plain text.',
    group: 'Mesh',
  },
  {
    id: '3mf',
    label: '3MF',
    ext: '3mf',
    description: 'Mesh with units and colour.',
    group: 'Mesh',
  },
  {
    id: 'amf',
    label: 'AMF',
    ext: 'amf',
    description: 'XML mesh with colour and materials.',
    group: 'Mesh',
  },
  {
    id: 'off',
    label: 'OFF',
    ext: 'off',
    description: 'Plain-text vertices and faces.',
    group: 'Mesh',
  },
  {
    id: 'csg',
    label: 'CSG',
    ext: 'csg',
    description: 'Evaluated construction tree for OpenSCAD.',
    group: 'Source',
  },
]

const DRAWING_FORMATS: ExportFormat[] = [
  {
    id: 'svg',
    label: 'SVG',
    ext: 'svg',
    description: 'Scalable vector drawing.',
    group: 'Drawing',
  },
  {
    id: 'dxf',
    label: 'DXF',
    ext: 'dxf',
    description: 'Drawing exchange for 2D CAD and fabrication.',
    group: 'Drawing',
  },
  {
    id: 'pdf',
    label: 'PDF',
    ext: 'pdf',
    description: 'Vector drawing for printing and review.',
    group: 'Drawing',
  },
]

interface OpenSCADExportDialogProps {
  isOpen: boolean
  onClose: () => void
  project: Project
  result: CompileResult | null
  mainFilePath: string | null
  mainFileContent: string | undefined
}

export function OpenSCADExportDialog({
  isOpen,
  onClose,
  project,
  result,
  mainFilePath,
  mainFileContent,
}: OpenSCADExportDialogProps) {
  const is2DDrawing = result?.format === 'svg'
  const formats = is2DDrawing ? DRAWING_FORMATS : MESH_FORMATS
  const [selection, setFormat] = React.useState(is2DDrawing ? 'svg' : 'binstl')
  const format = formats.find((item) => item.id === selection) ?? formats[0]
  const exportModel = useNodeOpenSCAD((state) => state.export)

  const baseProjectName =
    project.name.replace(/[^a-zA-Z0-9-_]/g, '_') || 'model'
  const filename = `${baseProjectName}.${format.ext}`

  async function prepareExport(): Promise<ExportOutput> {
    if (!mainFilePath || !mainFileContent) {
      return { error: 'No source file active to export.' }
    }

    const result = await exportModel(
      { path: mainFilePath, code: mainFileContent },
      format.id,
      project.directory,
    )
    if (!result) return { error: 'OpenSCAD did not produce an export file.' }
    const now = Date.now()
    const logs: LogEntry[] = result.stdout
      .flatMap((text) => text.split('\n'))
      .map((line) => line.trim())
      .filter(Boolean)
      .map((text, index) => ({ type: 'log', text, timestamp: now + index }))
    for (const line of result.stderr.flatMap((text) => text.split('\n'))) {
      if (line.trim())
        logs.push(classifyOpenScadLog(line.trim(), now + logs.length))
    }
    return result.blob
      ? { blob: result.blob, logs }
      : { error: 'OpenSCAD did not produce an export file.', logs }
  }

  return (
    <ExportDialog
      isOpen={isOpen}
      onClose={onClose}
      formats={formats}
      format={format.id}
      onFormatChange={setFormat}
      scope={
        is2DDrawing
          ? '2D drawing from current source and parameters'
          : 'Model from current source and parameters'
      }
      filename={filename}
      prepareExport={prepareExport}
    />
  )
}
