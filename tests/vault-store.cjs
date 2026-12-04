const {test}=require('node:test'),a=require('node:assert/strict');globalThis.crypto??=require('node:crypto').webcrypto;
const {create}=require('../vault-store.js'),fixture=require('../fixtures/baseline.json'),p='test-password-not-real';
function setup(){const m=new Map([['lifeos01',JSON.stringify(fixture)]]);const s={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};return {m,s,v:create(s)}}
test('migration preserves fixture and removes plaintext',async()=>{const {m,v}=setup();a.deepEqual(await v.migrate(p),fixture);a.equal(m.has('lifeos01'),false);a.equal(v.state(),'encrypted');await v.lock();a.deepEqual(await v.unlock(p),fixture)});
test('failed write preserves legacy',async()=>{const {m,s,v}=setup();s.setItem=()=>{throw Error('quota')};await a.rejects(v.migrate(p));a.equal(m.get('lifeos01'),JSON.stringify(fixture));a.equal(v.isUnlocked(),false)});
test('locked writes rejected; save survives reload',async()=>{const {s,v}=setup();await v.migrate(p);const next={...fixture,extra:'שלום'};await v.save(next);await v.lock();await a.rejects(v.save(fixture));a.deepEqual(await create(s).unlock(p),next)});
test('stale writer rejected',async()=>{const {s,v}=setup();await v.migrate(p);const other=create(s);await other.unlock(p);await v.save({...fixture,extra:1});await a.rejects(other.save(fixture),/changed/)});
test('wrong password leaves encrypted data intact',async()=>{const {v}=setup();await v.migrate(p);await v.lock();const before=v.exportEncrypted();await a.rejects(v.unlock('wrong-password-123'));a.equal(v.exportEncrypted(),before);a.equal(v.isUnlocked(),false)});
test('invalid legacy not overwritten',async()=>{const {m,v}=setup();m.set('lifeos01','bad');await a.rejects(v.migrate(p));a.equal(m.get('lifeos01'),'bad');a.equal(v.state(),'legacy')});

test('simultaneous writes from two sessions allow only one current snapshot', async () => {
  const {s}=setup();
  let gate=Promise.resolve();
  const withLock=fn=>{
    const operation=gate.then(fn);
    gate=operation.catch(()=>{});
    return operation;
  };
  const first=create(s,withLock),second=create(s,withLock);
  await first.migrate(p);
  await second.unlock(p);
  const results=await Promise.allSettled([first.save({...fixture,winner:1}),second.save({...fixture,winner:2})]);
  a.deepEqual(results.map(result=>result.status),['fulfilled','rejected']);
  a.equal((await create(s).unlock(p)).winner,1);
});

test('interrupted migration cleans up only the matching legacy copy', async () => {
  const {m,s,v}=setup();
  const remove=s.removeItem;
  s.removeItem=()=>{throw Error('interrupted')};
  await a.rejects(v.migrate(p));
  a.equal(m.has('lifeos01'),true);
  s.removeItem=remove;
  a.deepEqual(await v.unlock(p),fixture);
  a.equal(m.has('lifeos01'),false);
});

test('divergent plaintext and encrypted copies are both retained', async () => {
  const {m,v}=setup();
  await v.migrate(p);
  await v.lock();
  const older=JSON.stringify({...fixture,divergent:1});
  m.set('lifeos01',older);
  const before=v.exportEncrypted();
  await a.rejects(v.unlock(p),/conflict/);
  a.equal(m.get('lifeos01'),older);
  a.equal(v.exportEncrypted(),before);
});

test('serialized snapshots survive lock and use distinct IVs', async () => {
  const {v,s}=setup();
  await v.migrate(p);
  const first=JSON.parse(v.exportEncrypted());
  const one=v.save({...fixture,mark:1}),two=v.save({...fixture,mark:2});
  await Promise.all([one,two,v.lock()]);
  const last=JSON.parse(v.exportEncrypted());
  a.equal(last.salt,first.salt);
  a.notEqual(last.iv,first.iv);
  a.equal(v.isUnlocked(),false);
  a.equal((await create(s).unlock(p)).mark,2);
});
