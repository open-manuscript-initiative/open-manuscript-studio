// OMI-SPEC-340 §13.65 candidate mapping contract.
// Run the matching JSON Schema first. This module checks semantic consistency
// and exact-version negotiation; it never executes mapping rules.
const dispositions=new Set(['preserved','normalized','degraded','omitted','opaque','rejected']);
const unique=a=>new Set(a).size===a.length;
const list=(v,max)=>Array.isArray(v)&&v.length<=max;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const result=(codes,outcome='invalid')=>({outcome,diagnostics:[...codes].sort().map(code=>({code}))});
const formatSet=new Set(['omi','docx','odt','jats','html','epub','idml']);
const endpoint=e=>object(e)&&formatSet.has(e.format)&&list(e.versions,32)&&e.versions.length>0&&e.versions.every(v=>typeof v==='string'&&v.length<=128);
const ruleShape=r=>object(r)&&typeof r.id==='string'&&typeof r.feature==='string'&&
  list(r.sourceConstructs,32)&&list(r.targetConstructs,32)&&list(r.invariants,128)&&dispositions.has(r.disposition);

export function validateMappingProfile(p) {
  if(!object(p)||p.profile!=='urn:omi:profile:mapping-profile:0.1.0'||
    p.specVersion!=='0.7.0'||p.status!=='draft'||!['import','export'].includes(p.operation)||
    typeof p.id!=='string'||typeof p.version!=='string'||typeof p.canonicalVersion!=='string'||
    !endpoint(p.source)||!endpoint(p.target)||!object(p.invariants)||
    !list(p.invariants.required,128)||!list(p.invariants.optional,128)||
    !list(p.preconditions,64)||!list(p.rules,256)||!p.rules.every(ruleShape)||
    !['reject','report','opaque'].includes(p.unsupportedPolicy))
    return result(['PROFILE_STRUCTURE_REQUIRED']);
  const codes=new Set();
  const add=code=>codes.add(code);
  const canonical=p.operation==='import'?p.target:p.source;
  const external=p.operation==='import'?p.source:p.target;
  if(canonical.format!=='omi'||external.format==='omi')add('CANONICAL_ROUTE_REQUIRED');
  if(canonical.versions.length!==1||canonical.versions[0]!==p.canonicalVersion)add('CANONICAL_VERSION_MISMATCH');
  if(!unique(p.source.versions)||!unique(p.target.versions))add('DUPLICATE_ENDPOINT_VERSION');
  if(!p.preconditions.length||!unique(p.preconditions))add('INVALID_PRECONDITIONS');
  const required=new Set(p.invariants.required),optional=new Set(p.invariants.optional);
  if(!required.size||!unique(p.invariants.required)||!unique(p.invariants.optional)||
     [...required].some(v=>optional.has(v)))add('INVALID_INVARIANT_INVENTORY');
  if(!p.rules.length)add('EMPTY_RULE_INVENTORY');
  const ids=new Set(),source=new Set(),covered=new Set();
  for(const r of p.rules){
    if(ids.has(r.id))add('DUPLICATE_RULE_ID');
    ids.add(r.id);
    // Exact selectors are assigned once; overlapping selector semantics
    // are not inferred by this declarative reviewer.
    for(const s of r.sourceConstructs){
      if(source.has(s))add('AMBIGUOUS_SOURCE_CONSTRUCT');
      source.add(s);
    }
    if(!r.sourceConstructs.length||!unique(r.targetConstructs)||!unique(r.invariants))add('INVALID_RULE_INVENTORY');
    const absent=['omitted','rejected'].includes(r.disposition);
    if(absent){
      if(r.targetConstructs.length||r.cardinality!=='none'||r.identity!=='none'||
         r.order!=='not-applicable'||r.transformation!==null)add('INVALID_ABSENT_RULE');
    }else{
      if(!r.targetConstructs.length||r.cardinality==='none')add('TARGET_CONSTRUCT_REQUIRED');
      if(['normalized','degraded','opaque'].includes(r.disposition)&&
         (typeof r.transformation!=='string'||!r.transformation))add('TRANSFORMATION_REQUIRED');
      if(r.disposition==='preserved'&&r.transformation!==null)add('UNDECLARED_NORMALIZATION');
    }
    if(r.disposition==='preserved'&&(!['preserve','none'].includes(r.identity)||
       r.order==='normalize'))add('PRESERVATION_CONFLICT');
    if(r.disposition==='opaque'&&p.unsupportedPolicy!=='opaque')add('OPAQUE_POLICY_MISMATCH');
    if(r.disposition==='omitted'&&p.unsupportedPolicy==='reject')add('REJECT_POLICY_MISMATCH');
    for(const i of r.invariants){
      if(!required.has(i)&&!optional.has(i))add('UNKNOWN_INVARIANT');
      if(required.has(i)){
        if(!['preserved','normalized'].includes(r.disposition))add('REQUIRED_INVARIANT_LOSS');
        else covered.add(i);
      }
    }
  }
  if([...required].some(i=>!covered.has(i)))add('REQUIRED_INVARIANT_UNMAPPED');
  return result(codes,codes.size?'invalid':'valid-within-scope');
}

// Select only the requested immutable identity/version and exact endpoint
// versions. The caller must supply a schema-validated profile and request.
export function negotiateMappingProfile(p,request){
  const review=validateMappingProfile(p);
  if(review.outcome!=='valid-within-scope')return review;
  if(!object(request)||!object(request.mapping)||!object(request.source)||!object(request.target)||
     !object(request.policy)||!list(request.requiredInvariants,128)||!list(request.satisfiedPreconditions,64))
    return result(['NEGOTIATION_STRUCTURE_REQUIRED']);
  const codes=new Set();
  const add=code=>codes.add(code);
  if(request.mapping.id!==p.id||request.mapping.version!==p.version)add('MAPPING_IDENTITY_MISMATCH');
  if(request.specVersion!==p.specVersion)add('SPEC_REVISION_MISMATCH');
  if(request.operation!==p.operation||request.source.format!==p.source.format||request.target.format!==p.target.format)
    add('ROUTE_MISMATCH');
  if(!['declared','detected'].includes(request.source.versionDetection)||typeof request.source.version!=='string')
    add('SOURCE_VERSION_UNKNOWN');
  else if(!p.source.versions.includes(request.source.version))add('SOURCE_VERSION_UNSUPPORTED');
  if(!p.target.versions.includes(request.target.version))add('TARGET_VERSION_UNSUPPORTED');
  if(request.canonicalVersion!==p.canonicalVersion)add('CANONICAL_VERSION_MISMATCH');
  if(!unique(request.requiredInvariants)||request.requiredInvariants.some(i=>!p.invariants.required.includes(i)))
    add('REQUIRED_INVARIANT_UNAVAILABLE');
  if(!unique(request.satisfiedPreconditions)||p.preconditions.some(i=>!request.satisfiedPreconditions.includes(i)))
    add('PRECONDITION_UNSATISFIED');
  if(request.policy.authorization!=='granted'||request.policy.externalResources!=='blocked'||
     request.policy.activeContent!=='blocked'||request.policy.originalRetained!==true)add('POLICY_UNRESOLVED');
  return result(codes,codes.size?'incompatible':'compatible-within-scope');
}
