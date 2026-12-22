import { existsSync } from 'node:fs'

import type { PythonEnvStatus } from 'shared/python'
import { PYTHON_REQUIREMENTS } from 'shared/python'

import { getSettings } from '../settings.js'
import { MANAGED_INTERPRETER } from './paths.js'
import { probeInterpreter } from './probe.js'

// Probing costs an OCCT import, so the answer is held until something that
// could change it happens - an install, a repair, a new interpreter.
let cached: PythonEnvStatus | null = null
let inFlight: Promise<PythonEnvStatus> | null = null
let generation = 0
const invalidationListeners = new Set<() => void>()

export function onPythonStatusInvalidated(listener: () => void) {
  invalidationListeners.add(listener)
}

export function invalidatePythonStatus() {
  generation++
  cached = null
  inFlight = null
  for (const listener of invalidationListeners) listener()
}

async function resolvePythonStatus(): Promise<PythonEnvStatus> {
  const custom = getSettings().python.interpreter
  const source = custom ? 'custom' : 'managed'
  const interpreter = custom ?? MANAGED_INTERPRETER

  if (!existsSync(interpreter)) {
    // A missing managed environment is the state every new install starts in;
    // a missing interpreter the user chose themselves is something being wrong.
    if (!custom) {
      return { state: 'not-installed' }
    }
    return {
      state: 'broken',
      source,
      interpreter,
      reason: `No interpreter at ${interpreter}`,
    }
  }

  const probe = await probeInterpreter(interpreter)
  if (!probe.ok) {
    return { state: 'broken', source, interpreter, reason: probe.reason }
  }

  const drifted = Object.entries(PYTHON_REQUIREMENTS).some(
    ([name, pinned]) => probe.packages[name] !== pinned,
  )

  return drifted
    ? {
        state: 'outdated',
        source,
        interpreter,
        pythonVersion: probe.pythonVersion,
        packages: probe.packages,
        expected: PYTHON_REQUIREMENTS,
      }
    : {
        state: 'ready',
        source,
        interpreter,
        pythonVersion: probe.pythonVersion,
        packages: probe.packages,
      }
}

export function getPythonStatus(): Promise<PythonEnvStatus> {
  if (cached) {
    return Promise.resolve(cached)
  }
  if (inFlight) {
    return inFlight
  }

  const currentGeneration = generation
  const promise = resolvePythonStatus()
    .then((status) => {
      if (
        generation === currentGeneration &&
        status.state !== 'not-installed'
      ) {
        cached = status
      }
      return status
    })
    .finally(() => {
      if (inFlight === promise) {
        inFlight = null
      }
    })
  inFlight = promise
  return promise
}
