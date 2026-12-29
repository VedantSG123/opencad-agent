import * as React from 'react'
import type { Build123dExportFormat } from 'shared/build123d'
import {
  BUILD123D_EXPORT_EXTENSIONS,
  BUILD123D_EXPORT_FORMATS,
  parseBuild123dExportResult,
} from 'shared/build123d'

import { ExportDialog } from '@/components/cad/export/ExportDialog'
import type { ExportOutput } from '@/components/cad/export/ExportDialog'
import type { ExportFormat } from '@/components/cad/export/ExportFormatSelect'
import { useBuild123d } from '@/hooks/useBuild123d'
import { kernelFilesStore } from '@/hooks/useKernelFiles'
import { joinPaths } from '@/lib/utils'
import type { LogEntry } from '@/types'
import type { Project } from '@/types/project'

const FORMATS: ExportFormat[] = [
  {
    id: 'step',
    label: 'STEP',
    ext: 'step',
    description: 'Exact solids with colours and assembly structure.',
    group: 'Solid',
  },
  {
    id: 'stl',
    label: 'STL (binary)',
    ext: 'stl',
    description: 'Compact triangle mesh without colour.',
    group: 'Mesh',
  },
  {
    id: 'stl-ascii',
    label: 'STL (ASCII)',
    ext: 'stl',
    description: 'Triangle mesh stored as plain text.',
    group: 'Mesh',
  },
  {
    id: '3mf',
    label: '3MF',
    ext: '3mf',
    description: 'Mesh with units, colour and materials.',
    group: 'Mesh',
  },
  {
    id: 'glb',
    label: 'glTF binary',
    ext: 'glb',
    description: '3D scene for viewers and rendering tools.',
    group: 'Scene',
  },
]

function toLogs(output: string, start: number): LogEntry[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map<LogEntry>((text, index) => ({
      type: /^(error|traceback)/i.test(text)
        ? 'error'
        : /^warn/i.test(text)
          ? 'warn'
          : 'log',
      text,
      timestamp: start + index,
    }))
}

interface Build123dExportDialogProps {
  isOpen: boolean
  onClose: () => void
  project: Project
}

export function Build123dExportDialog({
  isOpen,
  onClose,
  project,
}: Build123dExportDialogProps) {
  const [format, setFormat] = React.useState<Build123dExportFormat>('step')
  const sessionId = useBuild123d((state) => state.sessionId)
  const activeRun = React.useRef<string | null>(null)

  React.useEffect(() => {
    return () => {
      const runId = activeRun.current
      activeRun.current = null
      if (runId) {
        void window.electron
          ?.cancelBuild123dRun({ sessionId, runId })
          .catch(() => {})
      }
    }
  }, [sessionId])

  const extension = BUILD123D_EXPORT_EXTENSIONS[format]
  const filename = `${project.name.replace(/[^a-zA-Z0-9-_]/g, '_') || 'model'}.${extension}`

  function handleFormatChange(id: string) {
    const selected = BUILD123D_EXPORT_FORMATS.find((format) => format === id)
    if (selected) setFormat(selected)
  }

  async function prepareExport(): Promise<ExportOutput> {
    if (!project.file) {
      return { error: 'No main file set for this project.' }
    }

    const runId = crypto.randomUUID()
    activeRun.current = runId
    try {
      const overrides: Record<string, string> = {}
      for (const [virtualPath, file] of Object.entries(
        kernelFilesStore.getState().files,
      )) {
        if (virtualPath.toLowerCase().endsWith('.py')) {
          overrides[joinPaths(project.directory, virtualPath)] = file.content
        }
      }

      const response = await window.electron?.exportBuild123d({
        sessionId,
        runId,
        mainPath: project.file,
        projectDirectory: project.directory,
        overrides,
        format,
      })

      if (!response) {
        return { error: 'Exporting needs the desktop app.' }
      }
      if (!response.success) {
        return { error: response.error.message }
      }

      const result = parseBuild123dExportResult(response.data)
      const now = Date.now()
      const scriptLogs = toLogs(result.logs, now)

      if (!result.ok) {
        return { error: result.error, logs: scriptLogs }
      }
      if (result.extension !== extension) {
        return {
          error: `The exporter returned a ${result.extension} file for ${format}.`,
          logs: scriptLogs,
        }
      }

      return {
        blob: new Blob([result.data]),
        logs: scriptLogs,
      }
    } finally {
      if (activeRun.current === runId) activeRun.current = null
    }
  }

  return (
    <ExportDialog
      isOpen={isOpen}
      onClose={onClose}
      formats={FORMATS}
      format={format}
      onFormatChange={handleFormatChange}
      scope='Reruns the current script with unsaved edits and includes hidden parts. The result can differ from the preview.'
      filename={filename}
      prepareExport={prepareExport}
    />
  )
}
