'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');

const DB_VERSION = 1;

function emptyDatabase() {
  return {
    version: DB_VERSION,
    secret: crypto.randomBytes(32).toString('hex'),
    employees: [],
    runs: [],
  };
}

/**
 * Tiny JSON document store. All mutations happen in memory and are flushed
 * through a serialized queue, so concurrent requests cannot interleave writes.
 * The file is replaced atomically (write temp file, then rename).
 */
class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'db.json');
    this.data = null;
    this.writeQueue = Promise.resolve();
    this.lastWriteError = null;
  }

  async init() {
    await fsp.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      this.data = JSON.parse(raw);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new Error(`无法读取数据文件 ${this.file}: ${error.message}`);
      }
      this.data = emptyDatabase();
      await this.flush();
    }

    if (!this.data || typeof this.data !== 'object') this.data = emptyDatabase();
    if (!this.data.secret) this.data.secret = crypto.randomBytes(32).toString('hex');
    if (!Array.isArray(this.data.employees)) this.data.employees = [];
    if (!Array.isArray(this.data.runs)) this.data.runs = [];
    this.data.version = DB_VERSION;
    return this;
  }

  flush() {
    const snapshot = JSON.stringify(this.data);
    const task = this.writeQueue.then(async () => {
      const tmp = `${this.file}.${process.pid}.tmp`;
      const payload = Buffer.from(snapshot, 'utf8');
      await fsp.writeFile(tmp, payload, { mode: 0o600 });

      // Windows + OneDrive/antivirus can transiently lock the destination and
      // make rename fail with EPERM/EBUSY. Retry, then fall back to an in-place
      // write so a sync scanner cannot take the whole game offline.
      let renamed = false;
      for (let attempt = 0; attempt < 5 && !renamed; attempt += 1) {
        try {
          await fsp.rename(tmp, this.file);
          renamed = true;
        } catch (error) {
          const transient = ['EPERM', 'EBUSY', 'EACCES'].includes(error.code);
          if (!transient || attempt === 4) break;
          await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
        }
      }
      if (!renamed) {
        await fsp.writeFile(this.file, payload, { mode: 0o600 });
        await fsp.unlink(tmp).catch(() => {});
      }
      this.lastWriteError = null;
    });

    this.writeQueue = task.catch((error) => {
      this.lastWriteError = error;
      console.error('[store] 写入数据失败:', error);
    });
    return task;
  }
}

module.exports = { Store };
