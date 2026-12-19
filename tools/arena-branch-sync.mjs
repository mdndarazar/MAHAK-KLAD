#!/usr/bin/env node

/**
 * Keep the Arena checkout on the designated PR branch and prevent a download
 * from being declared ready while local edits or unpushed commits remain.
 *
 *   npm run branch:sync   # fetch and fast-forward only if the worktree is clean
 *   npm run branch:ready  # check only; never move the local branch
 */
import { execFileSync } from 'node:child_process'

const expectedBranch = 'arena/f47fc824-mahak-klad'
const mode = process.argv.includes('--sync') ? 'sync' : 'check'
const remoteRef = `origin/${expectedBranch}`

function git(args, options = {}) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim()
}

function fail(message, details = []) {
  console.error(`BRANCH NOT READY: ${message}`)
  for (const detail of details) console.error(`  ${detail}`)
  process.exit(1)
}

try {
  const branch = git(['branch', '--show-current'])
  if (branch !== expectedBranch) {
    fail(`expected ${expectedBranch}, currently on ${branch || '(detached HEAD)'}.`)
  }

  // Fetch only the named branch; this updates the remote-tracking ref, not files.
  git(['fetch', 'origin', expectedBranch])

  let dirtyLines = git(['status', '--porcelain', '--untracked-files=all'])
    .split('\n')
    .filter(Boolean)
  if (dirtyLines.length) {
    fail(
      `${dirtyLines.length} uncommitted path(s) remain. Review and commit or deliberately discard them before syncing or preparing a download.`,
      [...dirtyLines.slice(0, 8), ...(dirtyLines.length > 8 ? [`…and ${dirtyLines.length - 8} more`] : [])],
    )
  }

  const counts = () => git(['rev-list', '--left-right', '--count', `HEAD...${remoteRef}`])
    .split(/\s+/)
    .map(Number)
  let [ahead, behind] = counts()

  if (ahead > 0) {
    fail(`${ahead} local commit(s) have not reached ${remoteRef}. Push the reviewed commits before preparing a download.`)
  }

  if (behind > 0) {
    if (mode !== 'sync') {
      fail(`local branch is ${behind} commit(s) behind ${remoteRef}. Run npm run branch:sync.`)
    }
    git(['merge', '--ff-only', remoteRef])
    ;[ahead, behind] = counts()
  }

  if (ahead !== 0 || behind !== 0) {
    fail(`unexpected branch divergence (ahead ${ahead}, behind ${behind}); resolve it manually.`)
  }

  console.log(`BRANCH READY: ${expectedBranch} is clean and matches ${remoteRef}.`)
} catch (error) {
  if (error?.status !== undefined) {
    const stderr = error.stderr?.toString().trim()
    fail(stderr || `git command failed with exit code ${error.status}.`)
  }
  fail(error?.message || String(error))
}
