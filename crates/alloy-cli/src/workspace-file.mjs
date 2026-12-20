import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Discovery and analysis run in different processes. A file or an ancestor
// could have been replaced between enumeration and this read.
export function readWorkspaceFile(root, file, encoding) {
  const path = join(root,file)
  if (process.env.ALLOY_STUDIO_SCAN !== '1') return readFileSync(path,encoding)
  const fd = openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = fstatSync(fd,{bigint:true})
    const current = statSync(path,{bigint:true})
    if (!opened.isFile() || opened.dev !== current.dev || opened.ino !== current.ino ||
        realpathSync(path) !== path) throw Error('Workspace file changed during indexing')
    return readFileSync(fd,encoding)
  } finally {
    closeSync(fd)
  }
}
