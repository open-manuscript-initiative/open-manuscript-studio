// OMI-SPEC-180@0.2.0. Caller validates schema and byte limits first.
const key = x => JSON.stringify([x.id,x.version]);
const manifestKeys = m => m.checks.map(key).sort();
function sameManifest(a,b) {
  if(!a||!b||!Array.isArray(a.checks)||!Array.isArray(b.checks))return false;
  return a.id===b.id&&a.version===b.version&&JSON.stringify(manifestKeys(a))===JSON.stringify(manifestKeys(b));
}
const digestKey=d=>d?JSON.stringify([d.algorithm,d.value,d.canonicalization]):null;
const bindingKey=s=>JSON.stringify([s.kind,s.representation,s.manuscriptId??null,s.headRevisionId??null,digestKey(s.stateDigest),digestKey(s.evidenceDigest)]);
export function summarizeValidation(checks,diagnostics) {
  const complete=checks.every(c=>c.complete&&!c.truncated);
  return {outcome:checks.some(c=>c.knownError)?'invalid':complete?'valid':'indeterminate',complete,
    errors:diagnostics.filter(d=>d.severity==='error').length,
    warnings:diagnostics.filter(d=>d.severity==='warning').length,
    info:diagnostics.filter(d=>d.severity==='info').length};
}
export function validateReviewReport(r,expected) {
  const diagnostics=[],add=(code,path)=>diagnostics.push({code,path});
  const finish=(outcome,complete)=>({outcome,complete,diagnostics});
  if(r.checks.length>64||r.manifest.checks.length>64||r.diagnostics.length>512||r.exclusions.length>64||
    r.checks.some(c=>c.diagnosticIds.length>512)||expected?.checks?.length>64){
    add('RESOURCE_LIMIT','');return finish('indeterminate',false);
  }
  const stack=[r];
  while(stack.length){const v=stack.pop();if(typeof v==='string'){if(v.length>512){add('RESOURCE_LIMIT','');return finish('indeterminate',false);}if(/[\uD800-\uDFFF]/u.test(v)){add('INVALID_UNICODE','');return finish('invalid',true);}}else if(v&&typeof v==='object')stack.push(...Object.values(v));}
  if(!expected){add('TRUSTED_MANIFEST_UNAVAILABLE','/manifest');return finish('indeterminate',false);}
  if(!sameManifest(r.manifest,expected))add('MANIFEST_MISMATCH','/manifest');
  const required=new Map(),results=new Map(),findings=new Map(),owners=new Set();
  for(const [i,c] of r.manifest.checks.entries()){
    if(required.has(c.id))add('DUPLICATE_MANIFEST_CHECK','/manifest/checks/'+i);
    required.set(c.id,c.version);
  }
  if(new Set(expected.checks.map(c=>c.id)).size!==expected.checks.length)add('TRUSTED_MANIFEST_DUPLICATE','/manifest');
  if(r.subject.kind==='committed-revision'&&!r.subject.headRevisionId)add('COMMITTED_BINDING_MISSING','/subject');
  if(r.subject.kind==='raw-file'&&r.subject.headRevisionId)add('RAW_REVISION_BINDING','/subject');
  for(const [i,d] of r.diagnostics.entries()){
    if(findings.has(d.id))add('DUPLICATE_DIAGNOSTIC','/diagnostics/'+i);
    findings.set(d.id,d);
  }
  for(const [i,c] of r.checks.entries()){
    const p='/checks/'+i;
    if(results.has(c.id))add('DUPLICATE_CHECK_RESULT',p);
    results.set(c.id,c);
    if(required.get(c.id)!==c.version)add('CHECK_VERSION_OR_ID_MISMATCH',p);
    if(c.truncated&&c.complete)add('TRUNCATED_COMPLETE',p);
    if(c.status==='pass'&&(!c.complete||c.knownError))add('PASS_INCONSISTENT',p);
    if(c.status==='fail'&&!c.knownError)add('FAIL_WITHOUT_KNOWN_ERROR',p);
    if((c.status==='skipped'||c.status==='error')&&(c.complete||c.knownError))add('EXECUTION_STATUS_INCONSISTENT',p);
    let hasError=false;
    for(const [j,id] of c.diagnosticIds.entries()){
      const q=p+'/diagnosticIds/'+j,d=findings.get(id);
      if(owners.has(id))add('DIAGNOSTIC_MULTIPLE_OWNERS',q);
      owners.add(id);
      if(!d||d.checkId!==c.id||d.checkVersion!==c.version)add('DIAGNOSTIC_LINK_INVALID',q);
      if(d?.severity==='error')hasError=true;
    }
    if(hasError&&!c.knownError||c.knownError&&!hasError&&!c.truncated)add('KNOWN_ERROR_EVIDENCE_MISMATCH',p);
  }
  for(const id of required.keys())if(!results.has(id))add('REQUIRED_CHECK_MISSING','/checks');
  for(const [i,d] of r.diagnostics.entries())if(!owners.has(d.id))add('ORPHAN_DIAGNOSTIC','/diagnostics/'+i);
  const derived=summarizeValidation(r.checks,r.diagnostics);
  if(Object.keys(derived).some(k=>derived[k]!==r.summary[k]))add('SUMMARY_MISMATCH','/summary');
  return finish(diagnostics.length?'invalid':'valid-within-scope',true);
}
export function reviewReportFreshness(r,expected,currentSubject,currentManifest) {
  if(validateReviewReport(r,expected).outcome!=='valid-within-scope'||!currentSubject||!currentManifest)return 'unknown';
  return sameManifest(r.manifest,currentManifest)&&bindingKey(r.subject)===bindingKey(currentSubject)?'current':'stale';
}
export function fourModelReviewManifest(){
  return {id:'urn:omi:profile:four-model-review',version:'0.1.0',checks:[
    {id:'OMI-SPEC-110.anchor-snapshot-review',version:'0.1.0'},
    {id:'OMI-SPEC-130.annotation-snapshot-review',version:'0.1.0'},
    {id:'OMI-SPEC-150.identity-snapshot-review',version:'0.1.0'},
    {id:'OMI-SPEC-160.revision-graph-review',version:'0.1.0'}]};
}
// Domain inputs are trusted local return values, not arbitrary imported reports.
export function adaptModelReview(checkId,result){
  const ref=fourModelReviewManifest().checks.find(c=>c.id===checkId);
  if(!ref)throw new Error('Unknown bounded review check');
  if(!result||!['valid-within-scope','invalid','indeterminate'].includes(result.outcome)||typeof result.complete!=='boolean'||!Array.isArray(result.diagnostics))throw new Error('Unsupported review result');
  if(result.outcome==='valid-within-scope'&&!result.complete||result.outcome==='indeterminate'&&result.complete)throw new Error('Inconsistent review result');
  const knownError=result.outcome==='invalid';
  const truncated=result.diagnostics.length>128;
  const diagnostics=result.diagnostics.slice(0,128).map((d,i)=>{
    if(typeof d.code!=='string'||!/^[A-Z][A-Z0-9_.-]{0,127}$/.test(d.code)||typeof d.path!=='string'||d.path.length>512||!/^(?:\/(?:[^~/]|~[01])*)*$/.test(d.path))throw new Error('Unsupported review diagnostic');
    return {id:checkId+':'+i,checkId,checkVersion:ref.version,code:d.code,path:d.path,severity:knownError?'error':'warning'};
  });
  if(knownError&&!diagnostics.length&&!truncated)throw new Error('Missing failure evidence');
  const complete=result.complete&&!truncated;
  const status=knownError?'fail':complete?'pass':'skipped';
  return {check:{...ref,status,complete,truncated,knownError,diagnosticIds:diagnostics.map(d=>d.id)},diagnostics};
}
