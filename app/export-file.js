'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');

// Stage beside the destination so publishing a completed file never crosses volumes.
// Explicit Save As has already confirmed replacement. Folder exports must never replace.
async function exportFile(target, data, {unique = false} = {}) {
  if (data instanceof ArrayBuffer) data = new Uint8Array(data);
  const size = typeof data === 'string' ? Buffer.byteLength(data) : data?.byteLength;
  if (!size) throw Error('The export was empty. No file was saved.');
  const {dir, name, ext} = path.parse(target);
  const tmp = path.join(dir, '.saveit-' + randomUUID() + '.tmp');
  const handle = await fs.open(tmp, 'wx');
  try {
    try {
      await handle.writeFile(data);
      if ((await handle.stat()).size !== size) throw Error('The export was incomplete.');
      await handle.sync();
    } finally { await handle.close(); }
    if (!unique) {
      await fs.rename(tmp, target);
      return target;
    }
    for (let n = 1; ; n++) {
      const file = n === 1 ? target : path.join(dir, name + '-' + n + ext);
      try {
        // Atomic, exclusive publication on NTFS. Support removable drives without links too.
        try { await fs.link(tmp, file); }
        catch (e) {
          if (!['ENOSYS','ENOTSUP','EPERM','EINVAL','EXDEV'].includes(e.code)) throw e;
          await fs.copyFile(tmp, file, fs.constants.COPYFILE_EXCL);
        }
        return file;
      } catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  } finally {
    try { await fs.unlink(tmp); }
    catch (e) { if (e.code !== 'ENOENT') console.warn('Export cleanup failed', e.code); }
  }
}
module.exports = {exportFile};
