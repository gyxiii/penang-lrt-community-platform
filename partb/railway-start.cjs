'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mount = '/app/data';
if (process.env.RAILWAY_VOLUME_MOUNT_PATH !== mount ||
    process.env.DB_FILE !== path.join(mount, 'app.db')) {
  throw new Error('Attach the persistent Railway volume at /app/data before starting.');
}
// The Railway mount is owned by root. Give the node user only the database directory.
if (process.getuid() === 0) {
  fs.chownSync(mount, 1000, 1000);
  fs.chmodSync(mount, 0o700);
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
}
fs.accessSync(mount, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
const { preservePreviousRelease } = require('./lib/cutover-backup');
preservePreviousRelease(process.env.DB_FILE)
  .then(() => require('./server.js'))
  .catch(error => {
    console.error('Railway startup stopped:', error.message);
    process.exitCode = 1;
  });
