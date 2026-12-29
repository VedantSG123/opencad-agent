import { Button, Modal } from '@heroui/react'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { Console } from '@/components/console/Console'
import type { LogEntry } from '@/types'

import { ExportFormatSelect } from './ExportFormatSelect'
import type { ExportFormat } from './ExportFormatSelect'

export type ExportOutput =
  | { blob: Blob; logs?: LogEntry[] }
  | { error: string; logs?: LogEntry[] }

type ExportStatus =
  | { phase: 'idle' | 'choosing' }
  | { phase: 'exporting'; filename: string }
  | { phase: 'saved' | 'downloaded'; filename: string; logs?: LogEntry[] }
  | { phase: 'error'; message: string; logs?: LogEntry[] }

interface ExportDialogProps {
  isOpen: boolean
  onClose: () => void
  formats: ExportFormat[]
  format: string
  onFormatChange: (id: string) => void
  scope: string
  filename: string
  options?: (disabled: boolean) => ReactNode
  prepareExport: () => Promise<ExportOutput>
}

function requestDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function ExportDialog({
  isOpen,
  onClose,
  formats,
  format,
  onFormatChange,
  scope,
  filename,
  options,
  prepareExport,
}: ExportDialogProps) {
  const [status, setStatus] = useState<ExportStatus>({ phase: 'idle' })
  const activeJob = useRef<AbortController>(null)
  const desktop = window.electron
  const busy = status.phase === 'choosing' || status.phase === 'exporting'
  const logs = 'logs' in status ? status.logs : undefined

  useEffect(() => () => activeJob.current?.abort(), [])

  async function saveExport() {
    if (activeJob.current) return
    const job = new AbortController()
    activeJob.current = job
    let destinationId: string | undefined
    let outputName = filename
    let outputLogs: LogEntry[] | undefined
    let outcome: ExportStatus = { phase: 'idle' }

    try {
      if (desktop) {
        setStatus({ phase: 'choosing' })
        const choice = await desktop.chooseExportDestination(filename)
        if (!choice.success) throw new Error(choice.error.message)
        if (!choice.data) return
        destinationId = choice.data.id
        outputName = choice.data.filename
      }
      if (job.signal.aborted) return
      setStatus({ phase: 'exporting', filename: outputName })
      const output = await prepareExport()
      if (job.signal.aborted) return
      outputLogs = output.logs
      if ('error' in output) throw new Error(output.error)
      if (desktop && destinationId) {
        const bytes = new Uint8Array(await output.blob.arrayBuffer())
        if (job.signal.aborted) return
        const write = await desktop.writeExportFile(destinationId, bytes)
        if (!write.success) throw new Error(write.error.message)
      } else {
        requestDownload(output.blob, outputName)
      }
      outcome = {
        phase: desktop ? 'saved' : 'downloaded',
        filename: outputName,
        logs: outputLogs,
      }
    } catch (error) {
      outcome = {
        phase: 'error',
        message: error instanceof Error ? error.message : String(error),
        logs: outputLogs,
      }
    } finally {
      if (desktop && destinationId) {
        await desktop.discardExportDestination(destinationId).catch(() => {})
      }
      activeJob.current = null
      if (!job.signal.aborted) setStatus(outcome)
    }
  }

  return (
    <Modal>
      <Modal.Backdrop
        isOpen={isOpen}
        isDismissable={!busy}
        isKeyboardDismissDisabled={busy}
        onOpenChange={(open) => {
          if (!open && !activeJob.current) onClose()
        }}
      >
        <Modal.Container>
          <Modal.Dialog className='max-h-[85vh] max-w-md gap-0 rounded-lg p-0'>
            <Modal.Header className='border-b border-border bg-default/40 px-4 py-3'>
              <Modal.Heading className='text-sm font-semibold'>
                Export CAD file
              </Modal.Heading>
            </Modal.Header>

            <Modal.Body className='m-0 flex flex-col gap-3 px-4 py-3 text-foreground'>
              <ExportFormatSelect
                formats={formats}
                selected={format}
                disabled={busy}
                onSelect={(next) => {
                  onFormatChange(next)
                  setStatus({ phase: 'idle' })
                }}
              />
              {options?.(busy)}

              <dl className='grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 border-t border-border pt-3 text-xs'>
                <dt className='text-muted'>Scope</dt>
                <dd>{scope}</dd>
                <dt className='text-muted'>File name</dt>
                <dd className='wrap-anywhere font-mono'>{filename}</dd>
              </dl>

              <div role='status' className='text-xs empty:sr-only'>
                {status.phase === 'exporting' && (
                  <>
                    Exporting{' '}
                    <span className='font-mono'>{status.filename}</span>…
                  </>
                )}
                {status.phase === 'saved' && (
                  <>
                    Saved <span className='font-mono'>{status.filename}</span>
                  </>
                )}
                {status.phase === 'downloaded' && (
                  <>
                    Download started:{' '}
                    <span className='font-mono'>{status.filename}</span>
                  </>
                )}
              </div>
              {status.phase === 'error' && (
                <div role='alert' className='flex flex-col gap-1 text-xs'>
                  <p className='font-medium'>Export failed</p>
                  <pre className='max-h-28 overflow-auto wrap-anywhere whitespace-pre-wrap text-muted'>
                    {status.message}
                  </pre>
                </div>
              )}
              {!!logs?.length && (
                <details className='border-t border-border pt-2 text-xs'>
                  <summary className='cursor-pointer font-medium'>
                    Details
                  </summary>
                  <div className='mt-2 h-28 overflow-hidden rounded-sm border border-border'>
                    <Console
                      logs={logs}
                      title='Export log'
                      className='border-t-0'
                    />
                  </div>
                </details>
              )}
            </Modal.Body>

            <Modal.Footer className='mt-0 border-t border-border bg-default/25 px-4 py-2.5'>
              <Button
                size='sm'
                variant='outline'
                className='rounded-md'
                isDisabled={busy}
                onPress={onClose}
              >
                {status.phase === 'saved' || status.phase === 'downloaded'
                  ? 'Close'
                  : 'Cancel'}
              </Button>
              <Button
                size='sm'
                variant='primary'
                className='rounded-md'
                isDisabled={busy}
                onPress={() => void saveExport()}
              >
                {status.phase === 'exporting'
                  ? 'Exporting…'
                  : desktop
                    ? 'Save As…'
                    : 'Download'}
              </Button>
            </Modal.Footer>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  )
}
