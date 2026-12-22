import { randomUUID } from 'node:crypto'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

import { BrowserWindow, dialog } from 'electron'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'

import {
  AppError,
  createHandler,
  onRendererUnload,
  validateString,
} from '../utils/ipc-utils.js'

type Destination = { id: string; path?: string }

export function registerExportIpc(ipcMain: IpcMain) {
  const destinations = new WeakMap<WebContents, Destination>()
  const watchedWindows = new WeakSet<WebContents>()

  function fromMainFrame(event: IpcMainInvokeEvent) {
    if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new AppError('ACCESS_DENIED', 'Only the workspace can save exports')
    }
    return event.sender
  }

  ipcMain.handle('export:choose', (event, input: unknown) =>
    createHandler(async () => {
      const owner = fromMainFrame(event)
      const filename = validateString(input, 'filename')
      const extension = extname(filename).slice(1)
      if (!/^[a-z0-9_-]+\.[a-z0-9]+$/i.test(filename)) {
        throw new AppError(
          'INVALID_INPUT',
          'Expected an export filename with an extension',
        )
      }
      const window = BrowserWindow.fromWebContents(owner)
      if (!window) return null
      if (destinations.has(owner)) {
        throw new AppError(
          'EXPORT_IN_PROGRESS',
          'An export is already in progress',
        )
      }
      if (!watchedWindows.has(owner)) {
        watchedWindows.add(owner)
        onRendererUnload(owner, () => destinations.delete(owner))
      }

      const destination: Destination = { id: randomUUID() }
      destinations.set(owner, destination)
      try {
        const result = await dialog.showSaveDialog(window, {
          title: 'Export CAD file',
          defaultPath: filename,
          filters: [
            {
              name: `${extension.toUpperCase()} files`,
              extensions: [extension],
            },
          ],
        })
        if (
          result.canceled ||
          !result.filePath ||
          destinations.get(owner) !== destination
        ) {
          return null
        }
        destination.path = result.filePath
        return { id: destination.id, filename: basename(result.filePath) }
      } finally {
        if (!destination.path && destinations.get(owner) === destination) {
          destinations.delete(owner)
        }
      }
    })(event),
  )

  ipcMain.handle('export:write', (event, id: unknown, bytes: unknown) =>
    createHandler(async () => {
      const owner = fromMainFrame(event)
      const destination = destinations.get(owner)
      if (!destination?.path || destination.id !== id) {
        throw new AppError(
          'ACCESS_DENIED',
          'Choose an export destination before saving',
        )
      }
      if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
        throw new AppError(
          'INVALID_INPUT',
          'The exported file is empty or invalid',
        )
      }
      destinations.delete(owner)
      const temporaryDirectory = await mkdtemp(
        join(dirname(destination.path), '.opencad-export-'),
      )
      try {
        const temporaryFile = join(temporaryDirectory, 'output')
        await writeFile(temporaryFile, bytes)
        await rename(temporaryFile, destination.path)
      } finally {
        await rm(temporaryDirectory, { recursive: true, force: true })
      }
    })(event),
  )

  ipcMain.handle('export:discard', (event, id: unknown) =>
    createHandler(() => {
      const owner = fromMainFrame(event)
      if (destinations.get(owner)?.id === id) destinations.delete(owner)
    })(event),
  )
}
