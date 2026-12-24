import { Button, Input } from '@heroui/react'
import { Search01Icon } from '@hugeicons/core-free-icons'
import { useId, useState } from 'react'
import { toast } from 'sonner'

import { Icon } from '@/components/icons/HugeIcon'
import { extractErrorMessage } from '@/hooks/useProjects'
import {
  useAuthenticatedProviders,
  useDisconnectProvider,
  useInvalidateProviders,
  useProviders,
} from '@/hooks/useProviders'
import type { AuthenticatedStatus } from '@/types/provider'

import { ConnectProviderView } from './ConnectProviderView'
import { ProviderLogo } from './ProviderLogo'

function connectionLabel(status: AuthenticatedStatus[string] | undefined) {
  if (!status?.authenticated) return 'Not connected'
  if (status.method === 'api_key') return 'API key'
  if (status.method === 'oauth') return 'Signed in'
  return 'Connected'
}

export function ProvidersPanel() {
  const providers = useProviders()
  const authentication = useAuthenticatedProviders()
  const { mutateAsync: disconnectProvider } = useDisconnectProvider()
  const { invalidateProviders } = useInvalidateProviders()
  const [query, setQuery] = useState('')
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null)
  const [returnFocusId, setReturnFocusId] = useState<string | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)
  const headingId = useId()

  const activeProvider = activeProviderId
    ? providers.data?.[activeProviderId]
    : undefined

  async function handleDisconnect(id: string) {
    setDisconnectingId(id)
    try {
      await disconnectProvider(id)
      await invalidateProviders()
      toast.success('Provider disconnected')
    } catch (error) {
      toast.error(extractErrorMessage(error, 'Failed to disconnect provider'))
    } finally {
      setDisconnectingId(null)
    }
  }

  if (activeProvider) {
    return (
      <ConnectProviderView
        provider={activeProvider}
        onBack={() => {
          setReturnFocusId(activeProvider.id)
          setActiveProviderId((current) =>
            current === activeProvider.id ? null : current,
          )
        }}
      />
    )
  }

  const filter = query.trim().toLowerCase()
  const rows = Object.values(providers.data ?? {})
    .filter((provider) => provider.name.toLowerCase().includes(filter))
    .sort((left, right) => left.name.localeCompare(right.name))
  const loading = providers.isLoading || authentication.isLoading
  const error = providers.isError || authentication.isError

  return (
    <section
      aria-labelledby={headingId}
      className='flex min-w-0 flex-col gap-3'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 id={headingId} className='text-sm font-semibold'>
          Providers
        </h3>
        {!loading && !error && (
          <div className='relative max-w-full'>
            <Icon
              icon={Search01Icon}
              size={14}
              className='pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted'
              aria-hidden
            />
            <Input
              aria-label='Search providers'
              placeholder='Search providers'
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className='h-8 w-44 max-w-full rounded-md border border-border bg-background pl-7 text-sm shadow-none'
            />
          </div>
        )}
      </div>

      {error ? (
        <div className='flex items-center justify-between gap-3 border-t border-border py-2'>
          <p role='alert' className='text-sm'>
            Could not load providers.
          </p>
          <Button
            variant='outline'
            size='sm'
            className='rounded-md'
            onPress={() => {
              void providers.refetch()
              void authentication.refetch()
            }}
          >
            Retry
          </Button>
        </div>
      ) : loading ? (
        <p
          role='status'
          className='border-t border-border py-2 text-xs text-muted'
        >
          Loading providers…
        </p>
      ) : rows.length === 0 ? (
        <p
          role='status'
          className='border-t border-border py-2 text-xs text-muted'
        >
          {filter ? 'No matching providers.' : 'No providers available.'}
        </p>
      ) : (
        <table
          aria-label='Provider connections'
          className='w-full table-fixed border-collapse text-left text-sm'
        >
          <colgroup>
            <col />
            <col className='w-24 sm:w-32' />
            <col className='w-26 sm:w-28' />
          </colgroup>
          <thead className='border-y border-border bg-default/40 text-xs text-muted'>
            <tr>
              <th scope='col' className='px-2 py-1.5 font-medium'>
                Provider
              </th>
              <th scope='col' className='px-1 py-1.5 font-medium'>
                Connection
              </th>
              <th scope='col'>
                <span className='sr-only'>Action</span>
              </th>
            </tr>
          </thead>
          <tbody className='divide-y divide-border'>
            {rows.map((provider) => {
              const status = authentication.data?.[provider.id]
              const connected = !!status?.authenticated
              const disconnecting = disconnectingId === provider.id

              return (
                <tr key={provider.id}>
                  <th scope='row' className='py-1 pr-1 pl-2 font-medium'>
                    <span className='flex min-w-0 items-center gap-2'>
                      <ProviderLogo providerId={provider.id} size={14} />
                      <span className='wrap-anywhere'>{provider.name}</span>
                    </span>
                  </th>
                  <td className='px-1 py-1'>
                    <span className={connected ? 'font-medium' : 'text-muted'}>
                      {connectionLabel(status)}
                    </span>
                  </td>
                  <td className='py-1 pr-2'>
                    <Button
                      autoFocus={returnFocusId === provider.id}
                      variant={connected ? 'danger-soft' : 'outline'}
                      size='sm'
                      className='h-7 w-full rounded-md px-2'
                      aria-label={`${connected ? 'Disconnect' : 'Connect'} ${provider.name}`}
                      isDisabled={connected && disconnectingId !== null}
                      isPending={disconnecting}
                      onPress={() => {
                        if (connected) {
                          void handleDisconnect(provider.id)
                        } else {
                          setReturnFocusId(null)
                          setActiveProviderId(provider.id)
                        }
                      }}
                    >
                      {connected ? 'Disconnect' : 'Connect'}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
