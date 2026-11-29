import assert from 'node:assert/strict';
import test from 'node:test';
import { createBlankManuscript } from '../src/document/createBlankManuscript.ts';
import { createPersonAgent, createContribution, getPreferredNameForm, getPrimaryAffiliation, updatePersonAgent } from '../src/model/identity.ts';
import { createContributorDraft, editDraftContributor, editDraftContribution, addDraftContributor,
  removeDraftContributor, moveDraftContributor, applyContributorDraft } from '../src/model/contributorDraft.ts';

function fixture() {
  const source = createBlankManuscript({ title: 'Metadata fixture' });
  const agents = [createPersonAgent({givenName:'First',familyName:'Author'}, 'author-1'),
    createPersonAgent({givenName:'Second',familyName:'Author'}, 'author-2')];
  return { ...source, sections:[{id:'study-1',title:'Study',blocks:[]}], agents, contributions: agents.map((agent,index) => createContribution(agent.id,source.id,['author'],index+1)) };
}
test('all author fields remain drafts and one application preserves unrelated text and other author updates', () => {
  const source = fixture(), original = JSON.stringify(source);
  let draft = createContributorDraft(source,source.id);
  for (const name of ['A','Ann','Anna ']) draft = editDraftContributor(draft,'author-1',{givenName:name});
  draft = editDraftContributor(draft,'author-1',{email:'anna@example.test',affiliation:'University',country:'HU',biography:{hu:'Életrajz'},orcid:'0000-0002-1825-0097'});
  draft = editDraftContribution(draft,source.contributions[0]!.id,{corresponding:true,creditRoles:['conceptualization'],attributionName:' Anna Author '});
  assert.equal(draft.inputs['author-1']?.givenName,'Anna ');
  assert.equal(JSON.stringify(source),original);
  const latest = {...source,title:'Unrelated title change',agents:source.agents.map(agent => agent.id === 'author-2' ? updatePersonAgent(agent,{email:'other@example.test'}) : agent)};
  const result = applyContributorDraft(latest,draft);
  assert.equal(result.events.length,2);
  assert.equal(getPreferredNameForm(result.agents[0]!)?.givenName,'Anna');
  assert.equal(getPrimaryAffiliation(result.agents[0]!), 'University');
  assert.equal(result.agents[0]?.biography?.hu,'Életrajz');
  assert.equal(result.agents[1]?.email,'other@example.test');
  assert.equal(result.contributions[0]?.attributionName,'Anna Author');
  assert.equal(result.contributions[0]?.corresponding,true);
  assert.equal(JSON.stringify(source),original);
});
test('add, delete and reorder are batched without deleting agents shared with another target', () => {
  const source = fixture();
  source.sections.push({id:'other-study',title:'Other',blocks:[]});
  const shared = createContribution('author-1','other-study',['author'],1);
  source.contributions.push(shared);
  let draft = createContributorDraft(source,source.id);
  draft = moveDraftContributor(draft,source.contributions[1]!.id,'up');
  assert.equal(draft.contributions[0]?.agentId,'author-2');
  draft = removeDraftContributor(draft,source.contributions[0]!.id);
  const addition = addDraftContributor(draft);
  draft = editDraftContributor(addition.draft,addition.agentId,{givenName:'New',familyName:'Author'});
  const result = applyContributorDraft(source,draft);
  assert.ok(result.agents.some(agent => agent.id === 'author-1'));
  assert.equal(result.contributions.find(item => item.id === shared.id),shared);
  assert.deepEqual(result.contributions.filter(item => item.targetId === source.id).map(item => item.order),[1,2]);
  assert.ok(result.events.some(event => event.operation === 'agent.create'));
  assert.ok(result.events.some(event => event.operation === 'contribution.remove'));
});
test('changed or removed records and different documents cannot be overwritten by a stale draft', () => {
  const source = fixture();
  const draft = editDraftContributor(createContributorDraft(source,source.id),'author-1',{email:'draft@example.test'});
  for (const latest of [
    {...source,id:'other-document'},
    {...source,agents:source.agents.filter(agent => agent.id !== 'author-1')},
    {...source,agents:source.agents.map(agent => agent.id === 'author-1' ? updatePersonAgent(agent,{email:'remote@example.test'}) : agent)},
    {...source,contributions:source.contributions.slice(1)},
  ]) assert.throws(() => applyContributorDraft(latest,draft),/metadata changed/);
  const scoped = createContributorDraft({...source,contributions:source.contributions.map(item => ({...item,targetId:source.sections[0]!.id}))},source.sections[0]!.id);
  assert.throws(() => applyContributorDraft({...source,sections:[],contributions:scoped.contributions},scoped),/metadata changed/);
});
test('saving contributor data emits one store change and retains pending manuscript edits', async () => {
  const {useStudioStore} = await import('../src/app/useStudioStore.ts');
  const source = fixture();
  useStudioStore.getState().loadManuscript(source);
  let draft = createContributorDraft(useStudioStore.getState().manuscript,source.id);
  draft = editDraftContributor(draft,'author-1',{email:'batch@example.test',country:'DE'});
  draft = editDraftContribution(draft,source.contributions[0]!.id,{corresponding:true});
  useStudioStore.getState().setTitle('New title');
  let notifications = 0;
  const unsubscribe = useStudioStore.subscribe(() => notifications++);
  useStudioStore.getState().saveContributorDraft(draft);
  unsubscribe();
  const saved = useStudioStore.getState();
  assert.equal(notifications,1);
  assert.equal(saved.manuscript.title,'New title');
  assert.equal(saved.manuscript.agents[0]?.email,'batch@example.test');
  assert.ok(saved.pendingChangeSet?.events.some(event => event.operation === 'manuscript.title.set'));
  assert.ok(saved.pendingChangeSet?.events.some(event => event.operation === 'agent.update'));
  saved.checkpoint('manual');
});
