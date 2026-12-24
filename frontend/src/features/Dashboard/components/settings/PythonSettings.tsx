import { Button } from '@heroui/react'

import { PythonEnvPanel } from '@/components/python/PythonEnvPanel'
import { usePythonEnv } from '@/hooks/usePythonEnv'

const actionRowClass =
  'flex flex-col gap-2 border-t border-border py-2 sm:grid sm:grid-cols-[6.5rem_minmax(0,1fr)] sm:items-baseline sm:gap-3'

export function PythonSettings() {
  const env = usePythonEnv()
  const status = env.status
  const isSettled =
    !env.isBusy && status != null && status.state !== 'installing'

  const chooseOwn = async () => {
    const picked = await window.electron?.openFileDialog({ mode: 'file' })
    if (picked?.success && !picked.data.canceled && picked.data.filePaths[0]) {
      await env.chooseInterpreter(picked.data.filePaths[0])
    }
  }

  return (
    <div className='flex flex-col gap-3'>
      <h3 className='text-sm font-semibold'>build123d</h3>
      <section
        aria-label='Python environment'
        className='flex flex-col gap-3 border-t border-border py-3'
      >
        <PythonEnvPanel env={env} />
      </section>

      {isSettled ? (
        <div className='text-sm'>
          <div className={actionRowClass}>
            <span className='text-muted'>Interpreter</span>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                variant='outline'
                size='sm'
                className='rounded-md'
                onPress={() => void chooseOwn()}
              >
                Choose interpreter…
              </Button>
              {status.state === 'ready' && status.source === 'custom' && (
                <Button
                  variant='ghost'
                  size='sm'
                  className='rounded-md'
                  onPress={() => void env.chooseInterpreter(null)}
                >
                  Use managed
                </Button>
              )}
            </div>
          </div>
          {status.state !== 'not-installed' && (
            <div className={actionRowClass}>
              <span className='text-muted'>Maintenance</span>
              <Button
                variant='outline'
                size='sm'
                className='w-fit rounded-md'
                onPress={() => void env.repair()}
              >
                Rebuild managed environment
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
