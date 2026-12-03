import 'dotenv/config';
import { spawn } from 'node:child_process';
import { identityPrisma } from '../lib/identityPrisma.js';
import { env } from '../config/env.js';
import { expiryMailStage, formatExpiryMail } from '../services/institutionExpiryMailPolicy.js';

function send(message:string):Promise<void>{
  return new Promise((resolve,reject)=>{
    const child=spawn(env.SENDMAIL_PATH,['-i','-t'],{stdio:['pipe','ignore','ignore']});
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('mail timeout'));},15000);
    child.once('error',()=>{clearTimeout(timer);reject(new Error('mail transport failed'));});
    child.once('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(new Error('mail transport failed'));});
    child.stdin.on('error',()=>{child.kill('SIGKILL');});
    child.stdin.end(message);
  });
}
try{
  const args=process.argv.slice(2);
  if(args.length>1||args.some(arg=>arg!=='--apply'))throw new Error('invalid arguments');
  const apply=args[0]==='--apply';
  if(apply&&!env.OMI_SUBSCRIPTION_EXPIRY_EMAIL_ENABLED)throw new Error('mail disabled');
  const totals={candidates:0,alreadyClaimed:0,accepted:0,uncertain:0,invalidAddress:0};
  const now=new Date();
  let after:string|undefined;
  const eligibility={role:'OWNER' as const,expiryEmailEnabled:true,serviceGrant:{is:{enabled:true}},user:{status:'ACTIVE' as const},institution:{status:'ACTIVE' as const,subscription:{is:{status:{in:['trial','active']},startsAt:{lte:now},endsAt:{gt:new Date(now.getTime()-7*86400000),lte:new Date(now.getTime()+7*86400000)}}}}};
  for(;;){
    const rows=await identityPrisma.institutionMembership.findMany({where:{...eligibility,...(after?{id:{gt:after}}:{})},orderBy:{id:'asc'},take:100,select:{id:true}});
    if(!rows.length)break;
    for(const candidate of rows){
      const row=await identityPrisma.institutionMembership.findFirst({where:{id:candidate.id,...eligibility},select:{id:true,user:{select:{email:true,interfaceLanguage:true}},institution:{select:{subscription:true}}}});
      if(!row||!row.institution.subscription)continue;
      const sub=row.institution.subscription;
      const stage=expiryMailStage(sub,new Date());
      if(!stage)continue;
      const key={membershipId:row.id,subscriptionEndsAt:sub.endsAt,stage};
      if(await identityPrisma.institutionExpiryNotice.findUnique({where:{membershipId_subscriptionEndsAt_stage:key}})){totals.alreadyClaimed++;continue;}
      let message:string;
      try{message=formatExpiryMail(row.user.email,env.MAIL_FROM,row.user.interfaceLanguage);}catch{totals.invalidAddress++;continue;}
      totals.candidates++;
      if(!apply)continue;
      // Unique claim before external I/O. No automatic retry of any claimed message.
      const claimed=await identityPrisma.institutionExpiryNotice.createMany({data:[key],skipDuplicates:true});
      if(!claimed.count){totals.alreadyClaimed++;continue;}
      let status:'accepted'|'uncertain'='uncertain';
      try{
        const latest=await identityPrisma.institutionMembership.findFirst({where:{id:row.id,...eligibility,user:{status:'ACTIVE',email:row.user.email}},select:{institution:{select:{subscription:true}}}});
        if(!latest?.institution.subscription || latest.institution.subscription.endsAt.getTime()!==sub.endsAt.getTime() || expiryMailStage(latest.institution.subscription,new Date())!==stage)throw new Error('recipient or period changed');
        await send(message);status='accepted';totals.accepted++;
      }catch{totals.uncertain++;}
      await identityPrisma.institutionExpiryNotice.update({where:{membershipId_subscriptionEndsAt_stage:key},data:{status}});
    }
    after=rows.at(-1)?.id;
    if(rows.length<100||!after)break;
  }
  console.log(JSON.stringify({mode:apply?'apply':'dry-run',...totals}));
  if(totals.uncertain)process.exitCode=2;
}catch{console.error('Expiry notice job failed or is disabled. No automatic retry of claimed messages.');process.exitCode=1;}
finally{await identityPrisma.$disconnect();}
