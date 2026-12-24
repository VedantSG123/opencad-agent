import { Button, Input } from '@heroui/react'
import { useEffect, useId, useState } from 'react'
import { toast } from 'sonner'

import { useInvalidateProviders } from '@/hooks/useProviders'
import type { Provider } from '@/types/provider'

interface ApiKeyConnectFormProps {
  provider: Provider
  onDone: () => void
}

export function ApiKeyConnectForm({
  provider,
  onDone,
}: ApiKeyConnectFormProps) {
  const envVars = provider.env ?? []
  const [values, setValues] = useState<Record<string, string>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [encryptionAvailable, setEncryptionAvailable] = useState<
    boolean | null
  >(null)
  const { invalidateProviders } = useInvalidateProviders()
  const id = useId()

  const isElectron = !!window.electron

  useEffect(() => {
    if (!window.electron) return
    void window.electron.isEncryptionAvailable().then((res) => {
      if (res.success) setEncryptionAvailable(res.data)
    })
  }, [])

  const isComplete = envVars.every((envVar) => values[envVar]?.trim())

  async function handleSubmit() {
    if (!window.electron || !isComplete) return
    setIsSubmitting(true)
    try {
      const keys = Object.fromEntries(
        envVars.map((envVar) => [envVar, values[envVar].trim()]),
      )
      const res = await window.electron.storeCredential(provider.id, {
        type: 'api_key',
        keys,
      })
      if (!res.success) throw new Error(res.error.message)
      await invalidateProviders()
      toast.success(`${provider.name} connected`)
      onDone()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Failed to connect provider',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  if (!isElectron) {
    return (
      <p className='border-t border-border pt-3 text-sm text-muted'>
        Connecting with an API key requires the desktop app.
      </p>
    )
  }

  return (
    <form
      className='flex flex-col gap-3 border-t border-border pt-3'
      onSubmit={(event) => {
        event.preventDefault()
        if (!isSubmitting) void handleSubmit()
      }}
    >
      {encryptionAvailable === false && (
        <p className='border-l-2 border-warning pl-2 text-xs' role='status'>
          OS-level encryption isn&apos;t available on this system. Your key will
          be stored with weaker protection.
        </p>
      )}

      {envVars.map((envVar) => (
        <div key={envVar} className='flex max-w-sm flex-col gap-1.5'>
          <label htmlFor={`${id}-${envVar}`} className='text-sm font-medium'>
            {envVars.length === 1 ? 'API key' : envVar}
          </label>
          <Input
            id={`${id}-${envVar}`}
            type='password'
            autoComplete='off'
            className='h-8 rounded-md border border-border bg-background shadow-none'
            value={values[envVar] ?? ''}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, [envVar]: e.target.value }))
            }
          />
        </div>
      ))}

      <Button
        className='self-start rounded-md'
        type='submit'
        size='sm'
        variant='primary'
        isDisabled={!isComplete || isSubmitting}
      >
        {isSubmitting ? 'Connecting…' : 'Connect'}
      </Button>
    </form>
  )
}
