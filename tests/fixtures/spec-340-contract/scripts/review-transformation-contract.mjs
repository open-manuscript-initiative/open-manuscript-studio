// Offline consistency reviewer for candidate SPEC-340 single-leg contracts.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import Ajv2020 from 'ajv2020/dist/2020.js';
import {validateMappingProfile,negotiateMappingProfile} from '../static/tools/mapping-profile-0.1.mjs';

const ajv=new Ajv2020({strict:true});
const schema=name=>ajv.compile(JSON.parse(readFileSync(new URL('../static/schemas/'+name+'.schema.json',import.meta.url),'utf8')));
const profileSchema=schema('omi-mapping-profile-0.1');
const requestSchema=schema('omi-transformation-request-0.1');
const resultSchema=schema('omi-transformation-result-0.1');
const MAX_JSON=1024*1024,MAX_ARTIFACT=4*1024*1024;
const bytes=(v,max)=>v instanceof Uint8Array&&v.byteLength<=max;
const digest=v=>'sha256:'+createHash('sha256').update(v).digest('hex');
const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});

// Reject duplicate object members, including escaped equivalent names.
// Only bounded JSON is accepted. The standard parser still validates syntax.
export function parseBoundedContractJSON(v){
  const text=decoder.decode(v);
  const value=JSON.parse(text);
  let i=0;
  const skip=()=>{while(i<text.length&&/\s/.test(text[i]))i++;};
  function string(){
    const start=i++;
    while(i<text.length){
      if(text[i]==='\\'){i+=2;continue;}
      if(text[i++]==='"')return JSON.parse(text.slice(start,i));
    }
    throw Error('STRING');
  }
  function visit(depth){
    if(depth>64)throw Error('DEPTH');
    skip();
    if(text[i]==='{'){
      i++;skip();const keys=new Set();
      if(text[i]==='}'){i++;return;}
      while(true){
        skip();const key=string();
        if(keys.has(key))throw Error('DUPLICATE');
        keys.add(key);skip();i++;visit(depth+1);skip();
        if(text[i++]==='}')return;
      }
    }
    if(text[i]==='['){
      i++;skip();if(text[i]===']'){i++;return;}
      while(true){visit(depth+1);skip();if(text[i++]===']')return;}
    }
    if(text[i]==='"'){string();return;}
    while(i<text.length&&!/[\s,\]}]/.test(text[i]))i++;
  }
  visit(0);
  return value;
}
const sameEngine=(a,b)=>a.id===b.id&&a.version===b.version;
const review=(outcome,codes)=>({outcome,coverage:'incomplete',evidenceStatus:'unverified',
  diagnostics:[...new Set(codes)].sort().map(code=>({code}))});

export function reviewTransformation(input={}){
  if(!input||typeof input!=='object')return review('invalid',['INPUT_REQUIRED']);
  const {profileBytes,requestBytes,resultBytes,sourceBytes,optionsBytes,outputBytes,lossReportBytes}=input;
  if(![profileBytes,requestBytes,resultBytes,optionsBytes].every(v=>bytes(v,MAX_JSON))||
     !bytes(sourceBytes,MAX_ARTIFACT)||
     (outputBytes!==undefined&&!bytes(outputBytes,MAX_ARTIFACT))||
     (lossReportBytes!==undefined&&!bytes(lossReportBytes,MAX_JSON)))
    return review('invalid',['RESOURCE_OR_INPUT_LIMIT']);
  let p,q,r;
  try{p=parseBoundedContractJSON(profileBytes);q=parseBoundedContractJSON(requestBytes);r=parseBoundedContractJSON(resultBytes);}
  catch{return review('invalid',['INVALID_OR_AMBIGUOUS_JSON']);}
  if(!profileSchema(p)||!requestSchema(q)||!resultSchema(r))
    return review('invalid',['CONTRACT_SCHEMA_INVALID']);
  if(validateMappingProfile(p).outcome!=='valid-within-scope')
    return review('invalid',['MAPPING_PROFILE_INVALID']);
  const codes=[];
  const add=code=>codes.push(code);
  const n=q.negotiation;
  const complete=['completed','completed-with-loss'].includes(r.status);
  const negotiated=negotiateMappingProfile(p,n).outcome==='compatible-within-scope';
  if(!negotiated&&complete)add('NEGOTIATION_INCOMPATIBLE');
  if(q.mappingDigest!==digest(profileBytes)||r.mappingDigest!==q.mappingDigest)add('MAPPING_DIGEST_MISMATCH');
  if(r.requestId!==q.requestId||r.requestDigest!==digest(requestBytes))add('REQUEST_BINDING_MISMATCH');
  if(!sameEngine(q.engine,r.engine))add('ENGINE_MISMATCH');
  if(q.sourceArtifact.digest!==digest(sourceBytes)||q.sourceArtifact.bytes!==sourceBytes.byteLength||
     r.sourceDigest!==q.sourceArtifact.digest)add('SOURCE_BINDING_MISMATCH');
  if(q.optionsDigest!==digest(optionsBytes))add('OPTIONS_DIGEST_MISMATCH');
  if(sourceBytes.byteLength>q.limits.maxBytes||(outputBytes&&outputBytes.byteLength>q.limits.maxBytes))
    add('DECLARED_BYTE_LIMIT_EXCEEDED');
  if(!r.recovery.retained||r.recovery.originalDigest!==q.sourceArtifact.digest)add('RECOVERY_DECLARATION_INVALID');
  if(complete){
    if(r.terminationCode!==null)add('COMPLETION_WITH_TERMINATION');
    if(r.candidate===null||outputBytes===undefined)add('CANDIDATE_REQUIRED');
    else{
      if(r.candidate.format!==n.target.format||r.candidate.version!==n.target.version)add('TARGET_ROUTE_MISMATCH');
      if(!outputBytes.byteLength||r.candidate.bytes!==outputBytes.byteLength||
         r.candidate.digest!==digest(outputBytes))add('OUTPUT_BINDING_MISMATCH');
      if(r.validation.subjectDigest!==r.candidate.digest)add('VALIDATION_SUBJECT_MISMATCH');
    }
    if(r.validation.outcome!=='pass'||r.validation.evidenceDigest===null)add('COMPLETION_REQUIRES_VALIDATION');
  }else{
    if(r.candidate!==null||outputBytes!==undefined)add('TERMINATED_CANDIDATE_FORBIDDEN');
    if(r.terminationCode===null)add('TERMINATION_CODE_REQUIRED');
    if(r.validation.outcome!=='not-run'||r.validation.subjectDigest!==null||r.validation.evidenceDigest!==null)
      add('TERMINATED_VALIDATION_SCOPE');
  }
  const required=new Set([...p.invariants.required,...n.requiredInvariants]);
  const declared=new Set([...p.invariants.required,...p.invariants.optional]);
  const seen=new Map();
  for(const item of r.invariants){
    if(seen.has(item.id))add('DUPLICATE_INVARIANT');
    if(!declared.has(item.id))add('UNDECLARED_INVARIANT');
    if(item.outcome!=='indeterminate'&&item.evidenceDigest===null)add('INVARIANT_EVIDENCE_REQUIRED');
    seen.set(item.id,item);
  }
  if(complete&&[...required].some(id=>seen.get(id)?.outcome!=='pass'||!seen.get(id)?.evidenceDigest))
    add('MANDATORY_INVARIANT_UNPROVEN');
  if(r.coverage==='complete'&&([...declared].some(id=>!seen.has(id))||
      [...seen.values()].some(v=>v.outcome==='indeterminate')||r.loss.state==='unknown'))
    add('INCOMPLETE_EVIDENCE_COVERAGE');
  if(!complete&&r.coverage!=='incomplete')add('TERMINATED_COVERAGE_INVALID');
  if(r.loss.state==='reported'){
    if(r.loss.reportDigest===null||lossReportBytes===undefined)add('LOSS_REPORT_REQUIRED');
    else if(r.loss.reportDigest!==digest(lossReportBytes))add('LOSS_REPORT_DIGEST_MISMATCH');
  }else if(r.loss.reportDigest!==null||lossReportBytes!==undefined)add('UNEXPECTED_LOSS_REPORT');
  if(r.status==='completed'&&(r.coverage!=='complete'||r.loss.state!=='none-known'||
     [...seen.values()].some(v=>v.outcome!=='pass')))add('UNQUALIFIED_COMPLETION');
  if(r.status==='completed-with-loss'&&r.loss.state!=='reported'&&r.coverage!=='incomplete')
    add('LOSS_OR_INCOMPLETE_COVERAGE_REQUIRED');
  if(complete&&[...seen.values()].some(v=>v.outcome==='fail')&&r.loss.state!=='reported')
    add('FAILED_INVARIANT_LOSS_UNREPORTED');
  if(codes.length)return review('invalid',codes);
  return review('consistent-within-scope',['ARTIFACT_BINDINGS_CONSISTENT',
    'DECLARATIONS_AND_EVIDENCE_NOT_INDEPENDENTLY_VERIFIED','NO_COMMIT_AUTHORIZATION']);
}
