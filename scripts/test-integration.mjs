import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

const env=Object.fromEntries(fs.readFileSync('.env.supabase.local','utf8').trim().split('\n').map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
const options={auth:{persistSession:false,autoRefreshToken:false}};
const service=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,options);
const projectRef=new URL(env.SUPABASE_URL).hostname.split('.')[0];
const accounts=[];let applicationId;
function sql(text){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'matc-test-'));
  const file=path.join(dir,'test.sql');fs.writeFileSync(file,text);
  try{const result=spawnSync('supabase',['db','query','--linked','--project-ref',projectRef,'--file',file,'--output','json'],{encoding:'utf8'});if(result.status!==0)throw new Error(result.stderr);}finally{fs.rmSync(dir,{recursive:true});}
}
try{
  for(const kind of ['client','caregiver','admin']){
    const email=`qa-${kind}-${randomUUID()}@example.invalid`,password=randomBytes(24).toString('base64url');
    const {data,error}=await service.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:`QA ${kind}`,role:'admin'}});
    assert.ifError(error);assert.match(data.user.id,/^[0-9a-f-]+$/);
    const client=createClient(env.SUPABASE_URL,env.SUPABASE_PUBLISHABLE_KEY,options);
    const signed=await client.auth.signInWithPassword({email,password});assert.ifError(signed.error);
    accounts.push({kind,email,password,id:data.user.id,client,token:signed.data.session.access_token});
  }
  const [one,caregiver,admin]=accounts;
  let result=await one.client.rpc('get_my_access');assert.ifError(result.error);assert.equal(result.data[0].role,'client');
  result=await one.client.from('profiles').select('*');assert.ifError(result.error);assert.equal(result.data.length,1);assert.equal(result.data[0].id,one.id);
  result=await one.client.from('profiles').update({full_name:'QA updated'}).eq('id',one.id).select();assert.ifError(result.error);assert.equal(result.data[0].full_name,'QA updated');
  result=await one.client.from('profiles').update({full_name:'Forbidden'}).eq('id',caregiver.id).select();assert.ifError(result.error);assert.equal(result.data.length,0);
  result=await one.client.rpc('review_application',{application:randomUUID(),decision:'approved',note:'Self approval attempt'});assert.ok(result.error);
  result=await one.client.from('caregiver_workspaces').select('*');assert.ifError(result.error);assert.equal(result.data.length,0);
  const response=await fetch(env.SUPABASE_URL+'/functions/v1/caregiver-invitation',{method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:`Bearer ${one.token}`,'Content-Type':'application/json'},body:JSON.stringify({application_id:randomUUID()})});assert.equal(response.status,403);
  const app={user_id:caregiver.id,email:caregiver.email,full_name:'QA caregiver',city:'Irvine',license_type:'RN',license_number:'TEST-ONLY',license_expires:'2099-01-01',experience_years:5,hourly_rate:85,travel_radius:20,bio:'Fictional integration test application.'};
  result=await service.from('caregiver_applications').insert(app).select('id').single();assert.ifError(result.error);applicationId=result.data.id;
  sql(`insert into private.account_roles(user_id,role) values('${admin.id}','admin') on conflict(user_id) do update set role='admin';`);
  result=await admin.client.rpc('review_application',{application:applicationId,decision:'approved',note:'Automated QA, no real license verification.'});assert.ifError(result.error);
  result=await caregiver.client.rpc('get_my_access');assert.ifError(result.error);assert.equal(result.data[0].role,'caregiver');assert.equal(result.data[0].approval,'approved');
  result=await caregiver.client.from('caregiver_workspaces').select('*');assert.ifError(result.error);assert.equal(result.data.length,1);
  result=await caregiver.client.from('caregiver_workspaces').update({city:'Tustin'}).eq('user_id',caregiver.id).select();assert.ifError(result.error);assert.equal(result.data[0].city,'Tustin');
  result=await admin.client.rpc('review_application',{application:applicationId,decision:'suspended',note:'Test immediate revocation with existing access token.'});assert.ifError(result.error);
  result=await caregiver.client.from('caregiver_workspaces').select('*');assert.ifError(result.error);assert.equal(result.data.length,0);
  result=await caregiver.client.from('caregiver_workspaces').update({city:'Forbidden'}).eq('user_id',caregiver.id).select();assert.ifError(result.error);assert.equal(result.data.length,0);
  const denied=await fetch(env.SUPABASE_URL+'/functions/v1/caregiver-application',{method:'POST',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},body:JSON.stringify(app)});assert.equal(denied.status,403);
  console.log('Integration checks passed: auth login, profile persistence, account isolation, forged metadata, self-approval denial, invitation authorization, approval, caregiver preferences, live revocation, and missing-challenge rejection.');
}finally{
  if(applicationId)await service.from('caregiver_applications').delete().eq('id',applicationId);
  for(const account of accounts){
    const {error}=await service.auth.admin.deleteUser(account.id);
    if(error)throw new Error(`Unable to remove temporary QA identity ${account.id}`);
  }
}
