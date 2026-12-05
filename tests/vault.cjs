const {test}=require('node:test'),a=require('node:assert/strict');globalThis.crypto??=require('node:crypto').webcrypto;const v=require('../vault.js'),fixture=require('../fixtures/baseline.json'),p='test-password-not-real';
test('fixture round trip',async()=>a.deepEqual(await v.open(await v.seal(fixture,p),p),fixture));
test('wrong password rejected',async()=>a.rejects(v.open(await v.seal(fixture,p),'wrong-password-123')));
test('tampering rejected',async()=>{const x=await v.seal(fixture,p);const b=Buffer.from(x.ciphertext,'base64');b[0]^=1;x.ciphertext=b.toString('base64');await a.rejects(v.open(x,p))});
test('fresh salt and IV',async()=>{const x=await v.seal(fixture,p),y=await v.seal(fixture,p);a.notEqual(x.salt,y.salt);a.notEqual(x.iv,y.iv);a.notEqual(x.ciphertext,y.ciphertext)});
test('short password rejected',async()=>a.rejects(v.seal(fixture,'short')));
test('unsupported version rejected',async()=>a.rejects(v.open({format:'LifeOS-vault',version:2},p)));
test('large Hebrew data round trip',async()=>{const x={text:'שלום'.repeat(50000)};a.deepEqual(await v.open(await v.seal(x,p),p),x)});
