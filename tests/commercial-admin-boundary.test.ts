import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { commercialAdminAllowed, requireCommercialAdminEnabled } from '../server/src/middleware/commercialAdminBoundary.ts';
test('commercial capability requires central OWNER and explicitly enabled host',()=>{
 for (const role of [undefined,null,'ADMIN','MEMBER','OWNER']) {
   assert.equal(commercialAdminAllowed(false,role),false);
   assert.equal(commercialAdminAllowed(true,role),role==='OWNER');
 }
});
test('disabled middleware returns no-store 404 and does not continue',()=>{
 let status=0,nextCalls=0,cache='';
 const response={setHeader:(name:string,value:string)=>{if(name==='Cache-Control')cache=value;},sendStatus:(code:number)=>{status=code;}};
 const args=[{} as never,response as never,()=>{nextCalls++;}] as const;
 requireCommercialAdminEnabled(()=>false)(...args);
 assert.equal(status,404);assert.equal(cache,'no-store');assert.equal(nextCalls,0);
 requireCommercialAdminEnabled(()=>true)(...args);
 assert.equal(nextCalls,1);
});
test('all legacy commercial routes are explicitly guarded; unrelated routes remain independent',()=>{
 const source=readFileSync(new URL('../server/src/routes/centralAdminRoutes.ts',import.meta.url),'utf8');
 const routes=[...source.matchAll(/centralAdminRouter\.(get|put|post|delete|patch)\('([^']+)',([^\n]+)/g)];
 const commercial=routes.filter(([, ,path])=>/^\/(?:subscription-overview|institutions\/:institutionId\/(?:billing|service-usage|renewal-request|subscription|service-members|service-invitations|trial|service-grants)(?:\/.*)?)$/.test(path??''));
 assert.equal(commercial.length,20);
 for(const [,method,path,handler] of commercial)assert.ok(handler?.trim().startsWith('commercialAdminGuard,'),method+' '+path);
 for(const [, ,path,handler] of routes.filter(r=>!commercial.includes(r)))assert.ok(!handler?.includes('commercialAdminGuard'),path);
});
