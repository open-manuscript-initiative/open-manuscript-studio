import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { centralEntitlementEndpoint, signCentralEntitlementToken, parseCentralEntitlement, queryCentralEntitlement } from '../server/src/services/centralEntitlementClient.ts';
const deploymentId = randomUUID();
const subject = { subjectId: randomUUID(), institutionId: randomUUID() };
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const now = new Date('2026-12-03T12:00:00Z');
const config = { origin: 'http://127.0.0.1:3100', deploymentId, keyPath: '/private/test.pem' };
const eligible = { version:1, mode:'advisory', eligible:true, features:['managed-editorial'] };
const unavailable = { status:'unavailable', features:[] };
test('only explicit canonical IPv4 loopback endpoint is allowed',()=>{
 assert.equal(centralEntitlementEndpoint(config.origin),'http://127.0.0.1:3100/v1/entitlements/me');
 for (const bad of ['https://127.0.0.1:3100','http://localhost:3100','http://127.0.0.1:3100/','http://127.0.0.1:3100/path','http://127.0.0.1:3100?x=1','http://127.0.0.1:3100#x','http://user@127.0.0.1:3100','http://127.1:3100','http://192.0.2.1:3100']) assert.throws(()=>centralEntitlementEndpoint(bad));
});
test('exact Ed25519 claims match the central read contract',()=>{
 const token=signCentralEntitlementToken(deploymentId,subject,privateKey,now);
 const [head='',payload='',signature='']=token.split('.');
 assert.deepEqual(JSON.parse(Buffer.from(head,'base64url').toString()),{alg:'EdDSA',typ:'JWT'});
 const iat=Math.floor(now.getTime()/1000);
 assert.deepEqual(JSON.parse(Buffer.from(payload,'base64url').toString()),{iss:deploymentId,aud:'omi-central-entitlements-v1',sub:subject.subjectId,institution:subject.institutionId,scope:'entitlements:read',iat,exp:iat+60});
 assert.ok(verify(null,Buffer.from(head+'.'+payload),publicKey,Buffer.from(signature,'base64url')));
 assert.throws(()=>signCentralEntitlementToken(deploymentId,subject,publicKey,now));
});
test('strict remote response validation, never trust arbitrary feature strings',()=>{
 assert.deepEqual(parseCentralEntitlement(eligible),{status:'eligible',features:['managed-editorial']});
 assert.deepEqual(parseCentralEntitlement({...eligible,eligible:false,features:[]}),{status:'not-eligible',features:[]});
 for(const bad of [null,{...eligible,mode:'enforce'},{...eligible,features:['unknown']},{...eligible,features:['managed-editorial','managed-editorial']},{...eligible,eligible:false},{...eligible,features:[]},{...eligible,extra:1}])assert.deepEqual(parseCentralEntitlement(bad),unavailable);
});
test('adapter sends only signed read, denies redirect and limits untrusted bodies',async()=>{
 const deps={loadKey:async()=>privateKey,now:()=>now};
 const request:typeof fetch=async (input,init)=>{
   assert.equal(input,'http://127.0.0.1:3100/v1/entitlements/me');
   assert.equal(init?.method,'GET');
   assert.equal(init?.redirect,'error');
   assert.equal(init?.cache,'no-store');
   assert.ok(init?.signal);
   const headers=new Headers(init?.headers);
   assert.ok(headers.get('Authorization')?.startsWith('Bearer '));
   assert.equal(headers.has('Cookie'),false);
   return Response.json(eligible);
 };
 assert.deepEqual(await queryCentralEntitlement(config,subject,{...deps,request}),{status:'eligible',features:['managed-editorial']});
 assert.deepEqual(await queryCentralEntitlement({...config,keyPath:'relative.pem'},subject,{...deps,request}),unavailable);
 for (const response of [new Response('x'.repeat(5000),{headers:{'content-type':'application/json'}}),new Response('',{status:503}),new Response('not json',{headers:{'content-type':'application/json'}})]) assert.deepEqual(await queryCentralEntitlement(config,subject,{...deps,request:async()=>response}),unavailable);
 assert.deepEqual(await queryCentralEntitlement(config,subject,{...deps,request:async()=>{throw Error('private error');}}),unavailable);
});
