import assert from 'node:assert/strict';
import test from 'node:test';
import {servicePreviewCatalogue,servicePreviewState,complimentaryObservationState} from '../src/model/servicePreview.ts';
import {planFeatures} from '../server/src/services/subscriptionPolicy.ts';

test('preview catalogue contains every managed service and the actual minimum plan',()=>{
 assert.deepEqual(servicePreviewCatalogue.map(x=>x.feature),[...planFeatures.institutional]);
 for(const item of servicePreviewCatalogue){
  const first=(['journal','publisher','institutional'] as const).find(plan=>(planFeatures[plan] as readonly string[]).includes(item.feature));
  assert.equal(first,item.minimumPlan);
 }
});
test('neutral preview and unknown status never indicate eligibility',()=>{
 for(const item of servicePreviewCatalogue){
  assert.equal(servicePreviewState(item.feature,null,'ready'),'inactive');
  assert.equal(servicePreviewState(item.feature,null,'loading'),'loading');
  assert.equal(servicePreviewState(item.feature,null,'unavailable'),'unavailable');
  assert.equal(servicePreviewState(item.feature,{eligible:false,features:[item.feature]},'ready'),'inactive');
 }
});
test('selected institution entitlement is advisory; distinguish trial, expiry and higher tier',()=>{
 const journal={eligible:true,features:planFeatures.journal,subscriptionStatus:'trial'};
 assert.equal(servicePreviewState('managed-editorial',journal,'ready'),'trial');
 assert.equal(servicePreviewState('managed-storage',journal,'ready'),'higher-plan');
 assert.equal(servicePreviewState('managed-editorial',{...journal,subscriptionStatus:'active'},'ready'),'active');
 assert.equal(servicePreviewState('managed-editorial',{eligible:false,features:[],notice:{status:'expired'}},'ready'),'expired');
 assert.equal(servicePreviewState('managed-editorial',{eligible:false,features:[],notice:{status:'upcoming'}},'ready'),'upcoming');
 assert.equal(servicePreviewState('managed-editorial',journal,'unavailable'),'unavailable');
});

test('complimentary source is unknown on v1, not equivalent to empty v2; unavailable never claims a grant',()=>{
 const features=['managed-editorial'];
 assert.equal(complimentaryObservationState(null),'unavailable');
 assert.equal(complimentaryObservationState({status:'unavailable',features:[],complimentaryFeatures:[] }),'unavailable');
 assert.equal(complimentaryObservationState({status:'eligible',features}),'unknown');
 assert.equal(complimentaryObservationState({status:'not-eligible',features:[]}),'unknown');
 assert.equal(complimentaryObservationState({status:'eligible',features,complimentaryFeatures:[]}),'none');
 assert.equal(complimentaryObservationState({status:'not-eligible',features:[],complimentaryFeatures:[]}),'none');
 assert.equal(complimentaryObservationState({status:'eligible',features,complimentaryFeatures:['managed-storage']}),'none');
 assert.equal(complimentaryObservationState({status:'eligible',features,complimentaryFeatures:features}),'present');
});
