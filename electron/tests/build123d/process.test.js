import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { existsSync, readFileSync, watch } from 'node:fs'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { PythonProcess } from '../../src/utils/cad/build123d/process'

const directories = []
const python = Bun.which('python3') ?? Bun.which('python')

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  )
})

// Every real entry point starts this way: the request arrives on stdin, then
// the process moves into the project.
const PREAMBLE =
  'import json, os, sys\nrequest = json.load(sys.stdin)\nos.chdir(request["cwd"])\n'

async function fixture(source) {
  const cwd = await mkdtemp(join(tmpdir(), 'build123d-process-'))
  directories.push(cwd)
  const entry = join(cwd, 'runner.py')
  await writeFile(entry, PREAMBLE + source)
  return {
    interpreter: python,
    entry,
    cwd,
    input: { script: entry, cwd, sysPath: [cwd], overridesPath: null },
    parseResult: (value) => value,
  }
}

function run(request, options) {
  return new PythonProcess(request.interpreter, request.entry).run({
    input: request.input,
    parseResult: request.parseResult,
    ...options,
  })
}

function waitForFile(file) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      watcher.close()
      reject(new Error(`The script did not create ${file}`))
    }, 2000)
    const complete = () => {
      if (!existsSync(file) || !readFileSync(file, 'utf-8').trim()) return
      watcher.close()
      clearTimeout(timeout)
      resolve()
    }
    const watcher = watch(dirname(file), complete)
    watcher.on('error', (error) => {
      clearTimeout(timeout)
      watcher.close()
      reject(error)
    })
    complete()
  })
}

async function alive(pid) {
  try {
    process.kill(pid, 0)
    if (process.platform === 'linux') {
      const status = await readFile(`/proc/${pid}/stat`, 'utf-8')
      const state = status.slice(
        status.lastIndexOf(')') + 2,
        status.lastIndexOf(')') + 3,
      )
      return state !== 'Z' && state !== 'X'
    }
    return true
  } catch {
    return false
  }
}

async function exited(pid) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (!(await alive(pid))) return true
    await Bun.sleep(10)
  }
  return false
}

describe.skipIf(!python)('Python process lifecycle', () => {
  test('a nonzero exit fails even when stdout contains a complete success result', async () => {
    const request = await fixture(
      'import json,sys\nprint(json.dumps({"ok":True,"logs":"forged success","duration":0,"instances":[],"shapes":{"name":"model","id":"root","parts":[]}}))\nprint("native failure after output", file=sys.stderr)\nsys.exit(7)',
    )
    await expect(
      run(request, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({
      code: 'RUNNER_FAILED',
      message: 'native failure after output',
    })
  })

  test('a successful run warns with what the runner wrote to stderr', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const noisy = await fixture(
        'import sys\nprint("Source tracing stopped", file=sys.stderr)\nprint("{\\"ok\\": true}")',
      )
      const quiet = await fixture('print("{\\"ok\\": true}")')
      const signal = new AbortController().signal
      expect(await run(noisy, { signal })).toEqual({ ok: true })
      expect(await run(quiet, { signal })).toEqual({ ok: true })
      expect(warn.mock.calls).toEqual([
        ['The Python runner wrote to stderr:\nSource tracing stopped'],
      ])
    } finally {
      warn.mockRestore()
    }
  })

  test('invalid result fields are diagnosed by the required result parser', async () => {
    const request = await fixture('print("{\\\"ok\\\": true}")')
    await expect(
      run(request, {
        signal: new AbortController().signal,
        parseResult: () => {
          throw new Error('instances: expected an array')
        },
      }),
    ).rejects.toMatchObject({
      code: 'RUNNER_OUTPUT_INVALID',
      message:
        'The Python runner returned an invalid result: instances: expected an array',
    })
  })

  test('a rejected result does not prevent the next subprocess from succeeding', async () => {
    const request = await fixture('print("null")')
    const options = {
      signal: new AbortController().signal,
      parseResult: (value) => {
        if (value !== 'recovered') throw new Error('expected recovered result')
        return value
      },
    }
    await expect(run(request, options)).rejects.toMatchObject({
      code: 'RUNNER_OUTPUT_INVALID',
    })
    await writeFile(request.entry, PREAMBLE + 'print(\'"recovered"\')')
    expect(await run(request, options)).toBe('recovered')
  })

  test('an already cancelled request does not execute its script', async () => {
    const request = await fixture(
      'import json\nopen("executed", "w").close()\nprint(json.dumps({"ok":True,"logs":"executed","duration":0,"instances":[],"shapes":{"name":"model","id":"root","parts":[]}}))',
    )
    const controller = new AbortController()
    controller.abort()
    await expect(
      run(request, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'BUILD_CANCELLED' })
    expect(existsSync(join(request.cwd, 'executed'))).toBe(false)
  })

  test('timeout is reported independently of child exit', async () => {
    const request = await fixture(
      'import json,time\ntime.sleep(0.2)\nprint(json.dumps({"ok":True,"logs":"too late","duration":0,"instances":[],"shapes":{"name":"model","id":"root","parts":[]}}))',
    )
    await expect(
      run(request, {
        signal: new AbortController().signal,
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ code: 'BUILD_TIMEOUT' })
  })

  test('successful runs receive their request, environment and complete payload', async () => {
    const request = await fixture(
      'print(json.dumps({"ok": False, "error": "script failure", "logs": json.dumps({"request": request, "cwd": os.getcwd(), "noBytecode": os.environ["PYTHONDONTWRITEBYTECODE"]}), "duration": 0.5}))',
    )
    const input = { ...request.input, overridesPath: 'my-overrides.json' }
    const result = await new PythonProcess(
      request.interpreter,
      request.entry,
    ).run({
      input,
      parseResult: request.parseResult,
      signal: new AbortController().signal,
    })
    expect(result).toMatchObject({
      ok: false,
      error: 'script failure',
      duration: 0.5,
    })
    expect(JSON.parse(result.logs)).toEqual({
      request: input,
      cwd: await realpath(request.cwd),
      noBytecode: '1',
    })
  })

  test.skipIf(process.platform === 'win32')(
    'cancellation escalates when the script ignores SIGTERM',
    async () => {
      const request = await fixture(`import os,signal,time
signal.signal(signal.SIGTERM, signal.SIG_IGN)
with open("ready", "w") as handle: handle.write(str(os.getpid()))
while True: time.sleep(1)`)
      const ready = waitForFile(join(request.cwd, 'ready'))
      const controller = new AbortController()
      const settled = run(request, { signal: controller.signal }).then(
        () => ({ status: 'resolved' }),
        (reason) => ({ status: 'rejected', code: reason.code }),
      )
      let pid
      try {
        await ready
        pid = Number(await readFile(join(request.cwd, 'ready'), 'utf-8'))
      } finally {
        controller.abort()
        await settled
      }
      expect(await settled).toEqual({
        status: 'rejected',
        code: 'BUILD_CANCELLED',
      })
      expect(await exited(pid)).toBe(true)
    },
  )

  test.skipIf(process.platform === 'win32')(
    'cancellation kills a descendant even after its parent exits',
    async () => {
      const request = await fixture(`import subprocess,sys,time
subprocess.Popen([sys.executable, "-c", "import os,signal,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); open('descendant', 'w').write(str(os.getpid())); time.sleep(60)"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
while True: time.sleep(1)`)
      const ready = waitForFile(join(request.cwd, 'descendant'))
      const controller = new AbortController()
      const settled = run(request, { signal: controller.signal }).then(
        () => ({ status: 'resolved' }),
        (reason) => ({ status: 'rejected', code: reason.code }),
      )
      let pid
      try {
        await ready
        pid = Number(await readFile(join(request.cwd, 'descendant'), 'utf-8'))
      } finally {
        controller.abort()
        await settled
      }
      expect(await settled).toEqual({
        status: 'rejected',
        code: 'BUILD_CANCELLED',
      })
      expect(await exited(pid)).toBe(true)
    },
  )

  test('spawn errors and invalid output do not wait for the build timeout', async () => {
    const request = await fixture('print("not JSON")')
    await expect(
      run(request, { signal: new AbortController().signal }),
    ).rejects.toMatchObject({ code: 'RUNNER_OUTPUT_INVALID' })
    await expect(
      run(
        { ...request, interpreter: join(request.cwd, 'missing-python') },
        { signal: new AbortController().signal },
      ),
    ).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
