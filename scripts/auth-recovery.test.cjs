const fs = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');

const source = ts.transpileModule(fs.readFileSync('src/store/useAuthStore.ts','utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

function harness(recoveryRedirect, initialSession) {
  let listener;
  let passwordUpdates = 0;
  let emailRequest;
  let session = initialSession;
  globalThis.window = {
    location: { href:'https://stasochec.github.io/VozMess/#/', pathname:'/VozMess/', search:'' },
    history: { replaceState() {} },
  };
  const supabase = {
    auth: {
      onAuthStateChange(callback) { listener = callback; },
      getSession: async () => ({data:{session}, error:null}),
      resetPasswordForEmail: async (email, options) => { emailRequest = {email,...options}; return {error:null}; },
      updateUser: async () => { passwordUpdates++; return {error:null}; },
      signOut: async () => { session = null; listener('SIGNED_OUT',null); return {error:null}; },
    },
    from: () => ({ select() {return this;}, eq(){return this;}, maybeSingle:async()=>({data:null,error:null}) }),
  };
  const exports = {};
  new Function('exports','require',source)(exports,name=>({
    zustand:require('zustand'),
    '@/lib/supabase':{ supabase, isSupabaseConfigured:()=>true, recoveryRedirect },
  })[name]);
  return {store:exports.useAuthStore, event:(name,value)=>{session=value;listener(name,value);},
    updates:()=>passwordUpdates, request:()=>emailRequest};
}

test('password reset redirects to the GitHub Pages project root', async()=>{
  const h=harness({requested:false,accessToken:null},null);
  await h.store.getState().init();
  assert.deepEqual(await h.store.getState().resetPassword('friend@example.invalid'),{});
  assert.deepEqual(h.request(),{email:'friend@example.invalid',redirectTo:'https://stasochec.github.io/VozMess/'});
});

test('expired or forged recovery links cannot change an existing account password', async()=>{
  const h=harness({requested:true,accessToken:'unverified'}, {access_token:'existing',user:{id:'existing'}});
  await h.store.getState().init();
  assert.equal(h.store.getState().recovery,'invalid');
  assert.ok((await h.store.getState().updatePassword('new-password')).error);
  assert.equal(h.updates(),0);
});

test('a verified recovery session updates the password and returns to sign-in', async()=>{
  const h=harness({requested:true,accessToken:'verified'}, {access_token:'verified',user:{id:'person'}});
  await h.store.getState().init();
  assert.equal(h.store.getState().recovery,'ready');
  assert.deepEqual(await h.store.getState().updatePassword('new-password'),{});
  assert.equal(h.updates(),1);
  assert.equal(h.store.getState().recovery,'complete');
  assert.equal(h.store.getState().user,null);
});

test('account changes during recovery disable the password update', async()=>{
  const h=harness({requested:true,accessToken:'verified'}, {access_token:'verified',user:{id:'person'}});
  await h.store.getState().init();
  h.event('SIGNED_IN',{access_token:'different',user:{id:'other'}});
  assert.equal(h.store.getState().recovery,'invalid');
  assert.ok((await h.store.getState().updatePassword('new-password')).error);
  assert.equal(h.updates(),0);
});
