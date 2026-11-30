import type { Agent, PackageManagerConfig } from './types.ts'
import { execFile } from 'node:child_process'
import process from 'node:process'

export interface GetPackageManagerConfigOptions {
  /**
   * Directory to read the config from.
   * @default `process.cwd()`
   */
  cwd?: string
}

interface ConfigReader {
  command: string
  args: string[]
  parse: (stdout: string) => PackageManagerConfig
  /**
   * Args of a command that prints the directory to read the config from.
   * Its output becomes the `cwd` of the config command.
   */
  rootArgs?: string[]
}

function saveExactBoolean(stdout: string): PackageManagerConfig {
  return stdout.trim() === 'true'
    ? { saveExact: true }
    : {}
}

// Agents without a `config get` command (deno, bun, aube, nub, upm) are left out.
const READERS: Partial<Record<Agent, ConfigReader>> = {
  // `npm config` fails with ENOWORKSPACES inside a workspace, so read it from
  // the root that `npm prefix` reports (the workspace root, or the project).
  'npm': {
    command: 'npm',
    args: ['config', 'get', 'save-exact'],
    parse: saveExactBoolean,
    rootArgs: ['prefix'],
  },
  'yarn': {
    command: 'yarn',
    args: ['config', 'get', 'save-exact'],
    parse: saveExactBoolean,
  },
  // Yarn Berry has no `save-exact`; an empty range prefix means exact versions.
  'yarn@berry': {
    command: 'yarn',
    args: [
      'config',
      'get',
      'defaultSemverRangePrefix',
      '--json',
    ],
    parse: stdout => stdout.trim() === '""'
      ? { saveExact: true }
      : {},
  },
  'pnpm': {
    command: 'pnpm',
    args: ['config', 'get', 'save-exact'],
    parse: saveExactBoolean,
  },
  'pnpm@6': {
    command: 'pnpm',
    args: ['config', 'get', 'save-exact'],
    parse: saveExactBoolean,
  },
  // Not verified against a real Rush repo. `rush-pnpm` matches the command table
  // and supplies Rush's pnpm context; if it rejects `config`, this returns `{}`.
  'pnpm-rush': {
    command: 'rush-pnpm',
    args: ['config', 'get', 'save-exact'],
    parse: saveExactBoolean,
  },
}

/**
 * Reads the package manager config and returns the settings that map to
 * `resolveCommand` options. Runs the agent's `config get` command, so it only
 * works where that CLI is installed. Returns `{}` for unsupported agents or
 * when the command fails.
 *
 * The package manager runs in `cwd` with the current environment, and can load
 * project files such as `.npmrc` or `.yarnrc.yml`. Only call it for projects
 * you trust.
 *
 * @example
 * ```ts
 * const config = await getPackageManagerConfig('pnpm')
 * resolveCommand('pnpm', 'add', ['vite'], { ...config })
 * // with `save-exact=true`: { command: 'pnpm', args: ['add', '--save-exact', 'vite'] }
 * ```
 */
export async function getPackageManagerConfig(
  agent: Agent,
  options: GetPackageManagerConfigOptions = {},
): Promise<PackageManagerConfig> {
  const reader = READERS[agent]
  if (!reader) {
    return {}
  }

  let cwd = options.cwd ?? process.cwd()
  if (reader.rootArgs) {
    const root = (await run(reader.command, reader.rootArgs, cwd))?.trim()
    if (!root) {
      return {}
    }
    cwd = root
  }

  const stdout = await run(reader.command, reader.args, cwd)
  return stdout == null
    ? {}
    : reader.parse(stdout)
}

function run(command: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, {
      cwd,
      encoding: 'utf8',
      timeout: 5000,
      // npm, pnpm and yarn are `.cmd` shims on Windows; the args are fixed strings.
      shell: process.platform === 'win32',
    }, (error, stdout) => {
      resolve(error
        ? null
        : stdout)
    })
  })
}
