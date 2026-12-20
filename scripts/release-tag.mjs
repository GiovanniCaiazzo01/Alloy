import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

export function verifyTag(tag, version, rehearsal, cwd = '.') {
  assert.equal(tag, 'v' + version, 'Pass the release tag matching package.json')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  if (!git('tag', '--list', tag)) {
    assert.ok(rehearsal, 'Missing local tag ' + tag)
    return false
  }
  assert.equal(git('rev-parse', 'refs/tags/' + tag + '^{commit}'), git('rev-parse', 'HEAD'),
    'Release tag must point to HEAD')
  assert.equal(git('status', '--porcelain'), '', 'Build from a clean checkout')
  return true
}
