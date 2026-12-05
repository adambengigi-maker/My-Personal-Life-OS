/* Serialize commits across cooperating tabs. Compare the last observed vault
   inside the critical section so an out-of-date session cannot overwrite it. */
(function (root) {
  'use strict';
  const Vault = typeof module !== 'undefined' && module.exports ? require('./vault.js') : root.LifeVault;
  const legacy = 'lifeos01';
  const encrypted = 'lifeos-vault-1';
  const valid = x => x && typeof x === 'object' && !Array.isArray(x);

  function create(store, withLock = fn => fn(), validate = valid) {
    let session = null;
    let expected = null;
    let queue = Promise.resolve();

    function enqueue(fn) {
      const result = queue.then(() => withLock(fn));
      queue = result.catch(() => {});
      return result;
    }

    function check() {
      if (store.getItem(encrypted) !== expected) throw Error('Storage changed in another window');
    }

    function write(value) {
      check();
      store.setItem(encrypted, value);
      if (store.getItem(encrypted) !== value) throw Error('Storage verification failed');
      expected = value;
    }

    function state() {
      if (store.getItem(encrypted) !== null) return 'encrypted';
      return store.getItem(legacy) !== null ? 'legacy' : 'empty';
    }

    function migrate(password, initial = {}) {
      return enqueue(async () => {
        if (state() === 'encrypted') throw Error('Vault already exists');
        const raw = store.getItem(legacy);
        const data = raw === null ? initial : JSON.parse(raw);
        if (!validate(data)) throw Error('Invalid legacy data');
        const next = await Vault.session(password);
        const envelope = await next.seal(data);
        const roundtrip = await next.open(envelope);
        if (JSON.stringify(roundtrip) !== JSON.stringify(data)) throw Error('Verification failed');
        if (store.getItem(legacy) !== raw || store.getItem(encrypted) !== null) {
          throw Error('Storage changed');
        }
        expected = null;
        write(JSON.stringify(envelope));
        if (raw !== null) store.removeItem(legacy);
        session = next;
        return roundtrip;
      });
    }

    function unlock(password) {
      return enqueue(async () => {
        const raw = store.getItem(encrypted);
        if (raw === null) throw Error('Missing vault');
        const envelope = JSON.parse(raw);
        const next = await Vault.resume(envelope, password);
        const data = await next.open(envelope);
        if (!validate(data)) throw Error('Invalid data');
        if (store.getItem(encrypted) !== raw) throw Error('Storage changed');
        const old = store.getItem(legacy);
        if (old !== null) {
          if (JSON.stringify(JSON.parse(old)) !== JSON.stringify(data)) throw Error('Legacy data conflict');
          store.removeItem(legacy);
        }
        expected = raw;
        session = next;
        return data;
      });
    }

    async function save(data, verify = false) {
      if (!validate(data)) throw Error('Invalid data');
      const snapshot = JSON.parse(JSON.stringify(data));
      return enqueue(async () => {
        if (!session) throw Error('Locked');
        check();
        if (store.getItem(legacy) !== null) throw Error('Legacy data conflict');
        const envelope = await session.seal(snapshot);
        if (verify && JSON.stringify(await session.open(envelope)) !== JSON.stringify(snapshot)) {
          throw Error('Verification failed');
        }
        write(JSON.stringify(envelope));
      });
    }

    function lock() {
      const result = queue.then(() => {
        session = null;
        expected = null;
      });
      queue = result;
      return result;
    }

    function exportEncrypted() {
      const raw = store.getItem(encrypted);
      if (raw === null) throw Error('Missing vault');
      return raw;
    }

    return Object.freeze({
      state, migrate, unlock, save, lock, exportEncrypted,
      isUnlocked: () => session !== null,
      hasLegacy: () => store.getItem(legacy) !== null
    });
  }

  const api = Object.freeze({create, legacy, encrypted});
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LifeVaultStore = api;
})(globalThis);
