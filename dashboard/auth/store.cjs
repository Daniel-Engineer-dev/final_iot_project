const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');

function createAccountStore({ uri, database, directory }) {
  if (uri) {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 4500, waitQueueTimeoutMS: 3000, socketTimeoutMS: 8000, maxPoolSize: 3
    });
    const accounts = client.db(database).collection('accounts');
    return {
      find: username => accounts.findOne({ _id: username }),
      async create(account) {
        try {
          await accounts.insertOne(account);
          return true;
        } catch (err) {
          if (err.code === 11000) return false;
          throw err;
        }
      },
      close: () => client.close()
    };
  }

  const file = path.join(directory, 'nc5-accounts.json');
  let latestWrite = Promise.resolve();
  async function read() {
    try {
      const accounts = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Array.isArray(accounts)) throw new Error('invalid account store');
      return accounts;
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  function create(account) {
    const write = latestWrite.then(async () => {
      const accounts = await read();
      if (accounts.some(entry => entry._id === account._id)) return false;
      accounts.push(account);
      await fs.mkdir(directory, { recursive: true });
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, JSON.stringify(accounts) + '\n', { flag: 'wx', flush: true, mode: 0o600 });
        await fs.rename(temp, file);
      } catch (err) {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw err;
      }
      return true;
    });
    latestWrite = write.catch(() => {});
    return write;
  }

  return {
    find: async username => (await read()).find(entry => entry._id === username),
    create,
    close: () => latestWrite
  };
}

module.exports = { createAccountStore };
