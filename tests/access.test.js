import test from 'node:test';
import assert from 'node:assert/strict';
import { accessDecision, validateApplication, authCallbackState, authEmailRedirect, validChallenge, homeFor } from '../prototype/account/rules.js';

test('protected routes require an authenticated profile', () => {
  assert.equal(accessDecision('caregiver', null), 'signin');
  assert.equal(accessDecision('admin/applications', null), 'signin');
});
test('a client cannot enter caregiver or admin workspaces', () => {
  assert.equal(accessDecision('client', {role:'client'}), 'allow');
  assert.equal(accessDecision('caregiver', {role:'client'}), 'forbidden');
  assert.equal(accessDecision('admin', {role:'client'}), 'forbidden');
});
test('caregivers require live approval, not only a role', () => {
  assert.equal(accessDecision('caregiver', {role:'caregiver',approval:'pending'}), 'forbidden');
  assert.equal(accessDecision('caregiver', {role:'caregiver',approval:'approved'}), 'allow');
  assert.equal(accessDecision('caregiver', {role:'caregiver',approval:'suspended'}), 'forbidden');
});
test('admin is the only reviewer role', () => {
  assert.equal(accessDecision('admin/application', {role:'caregiver',approval:'approved'}), 'forbidden');
  assert.equal(accessDecision('admin/application', {role:'admin'}), 'allow');
});
const valid={full_name:'Taylor Example',email:'taylor@example.com',city:'Irvine',license_type:'RN',license_number:'EXAMPLE-123',license_expires:'2027-10-01',experience_years:4,hourly_rate:85,bio:'Example professional profile for a software test.',travel_radius:20};
test('applications normalize contact data and reject privileged fields', () => {
  const parsed=validateApplication({...valid,email:' Taylor@Example.com ',role:'admin',status:'approved',reviewed_by:'attacker'});
  assert.equal(parsed.email,'taylor@example.com');
  assert.equal(Object.hasOwn(parsed,'role'),false);
  assert.equal(Object.hasOwn(parsed,'status'),false);
});
test('applications require valid professional and city information', () => {
  for(const patch of [{city:''},{email:'invalid'},{license_type:'admin'},{hourly_rate:-1},{experience_years:1000},{bio:'x'.repeat(4001)},{license_expires:'not-a-date'}]){
    assert.throws(()=>validateApplication({...valid,...patch}));
  }
});
test('expired invitation fragments expose recovery rather than silently going home',()=>{
  assert.equal(authCallbackState('#error=access_denied&error_code=otp_expired&error_description=Email+link+expired').expired,true);
  assert.equal(authCallbackState('#access_token=hidden&type=invite').credentialFlow,true);
  assert.equal(authCallbackState('#access_token=hidden&type=recovery').credentialFlow,true);
  assert.equal(authCallbackState('#home').credentialFlow,false);
});
test('email links leave the URL fragment available for the Supabase session', () => {
  const redirect = authEmailRedirect('https://makeatechhomecare.org/#set-password');
  assert.equal(redirect, 'https://makeatechhomecare.org/');
  const callback = new URL(`${redirect}#access_token=fixture&refresh_token=fixture&type=invite`);
  assert.equal(new URLSearchParams(callback.hash.slice(1)).get('access_token'), 'fixture');
  assert.equal(authCallbackState(callback.hash).credentialFlow, true);
});
test('public applications require the expected challenge action and production hostname',()=>{
  assert.equal(validChallenge({success:true,action:'caregiver_application',hostname:'makeatechhomecare.org'},['makeatechhomecare.org']),true);
  for(const change of [{success:false},{action:'login'},{hostname:'localhost'}])assert.equal(validChallenge({success:true,action:'caregiver_application',hostname:'makeatechhomecare.org',...change},['makeatechhomecare.org']),false);
});
test('Care Rounds requires sign-in and is closed to administrators', () => {
  assert.equal(accessDecision('rounds', null), 'signin');
  assert.equal(accessDecision('rounds/stop/x', {role:'client'}), 'allow');
  for (const approval of ['rejected', 'needs_changes', 'suspended']) {
    assert.equal(accessDecision('rounds/stop/x', {role:'client',approval}), 'forbidden');
  }
  assert.equal(accessDecision('rounds', {role:'caregiver',approval:'approved'}), 'allow');
  assert.equal(accessDecision('rounds', {role:'admin'}), 'forbidden');
  assert.equal(accessDecision('client', {role:'admin'}), 'forbidden');
});
test('accounts land on the right workspace', () => {
  assert.equal(homeFor({role:'admin'}, false), 'admin');
  assert.equal(homeFor({role:'client'}, true), 'rounds');
  assert.equal(homeFor({role:'caregiver',approval:'approved'}, false), 'rounds');
  assert.equal(homeFor({role:'caregiver',approval:'suspended'}, false), 'client');
  assert.equal(homeFor({role:'client',approval:'suspended'}, true), 'client');
  assert.equal(homeFor({role:'client'}, false), 'client');
});
