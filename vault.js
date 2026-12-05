/* Life OS vault format 1. Compatible with the original security core. */
(function (root) {
  'use strict';
  const iterations = 600000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', {fatal: true});
  const aad = encoder.encode('LifeOS:vault:1:PBKDF2-SHA256:600000:AES-256-GCM');

  function encode(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(binary);
  }

  function decode(value) {
    if (typeof value !== 'string') throw Error('Invalid vault');
    return Uint8Array.from(atob(value), c => c.charCodeAt(0));
  }

  async function session(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
    if (typeof password !== 'string' || [...password].length < 12) {
      throw Error('Password must contain at least 12 characters');
    }
    const bytes = encoder.encode(password);
    let material;
    try {
      material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    } finally {
      bytes.fill(0);
      password = null;
    }
    const key = await crypto.subtle.deriveKey(
      {name: 'PBKDF2', salt, iterations, hash: 'SHA-256'},
      material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']
    );
    const encodedSalt = encode(salt);

    async function seal(data) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const raw = JSON.stringify(data);
      if (raw === undefined) throw Error('Invalid data');
      const ciphertext = await crypto.subtle.encrypt(
        {name: 'AES-GCM', iv, additionalData: aad}, key, encoder.encode(raw)
      );
      return {
        format: 'LifeOS-vault', version: 1, iterations, salt: encodedSalt,
        iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext))
      };
    }

    async function open(envelope) {
      validate(envelope);
      if (envelope.salt !== encodedSalt) throw Error('Invalid salt');
      const iv = decode(envelope.iv);
      const ciphertext = decode(envelope.ciphertext);
      if (iv.length !== 12 || ciphertext.length < 16) throw Error('Invalid vault');
      const plaintext = await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: aad}, key, ciphertext);
      return JSON.parse(decoder.decode(plaintext));
    }

    return Object.freeze({seal, open});
  }

  function validate(v) {
    if (!v || v.format !== 'LifeOS-vault' || v.version !== 1 || v.iterations !== iterations) {
      throw Error('Unsupported vault');
    }
  }

  async function resume(envelope, password) {
    validate(envelope);
    const salt = decode(envelope.salt);
    if (salt.length !== 16) throw Error('Invalid salt');
    return session(password, salt);
  }

  const api = Object.freeze({
    session, resume,
    seal: async (data, password) => (await session(password)).seal(data),
    open: async (envelope, password) => (await resume(envelope, password)).open(envelope)
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LifeVault = api;
})(globalThis);
