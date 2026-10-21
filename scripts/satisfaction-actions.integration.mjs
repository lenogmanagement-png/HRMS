/** Real Express routes and permission middleware, with an isolated memory store.
 * No database connections, schema changes, migrations, or source survey writes.
 */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
const root=process.cwd(),require=createRequire(root+'/artifacts/api-server/package.json');
const built=await require('esbuild').build({entryPoints:['artifacts/api-server/src/routes/hrmsSurveyActions.ts'],bundle:true,write:false,platform:'node',format:'cjs',plugins:[{name:'no-database',setup(b){b.onResolve({filter:/^@workspace\/db$/},()=>({path:'isolated-db',namespace:'qa'}));b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:`export * from '${root}/lib/db/src/schema/index'; export const db = new Proxy({}, {get(){throw Error('Database access forbidden in action QA')}}); export const getUserBySessionToken=()=>{throw Error('Auth database access forbidden')};`,loader:'ts',resolveDir:root}));}}]});
const module={exports:{}};new Function('require','module','exports',built.outputFiles[0].text)(require,module,module.exports);
let nextId=1,storageReady=true;const rows=new Map();
const store={
 async roundExists(id){return [1,2,3,4].includes(id)},async ready(){return storageReady},
 async list(roundId){return [...rows.values()].filter(a=>a.roundId===roundId).sort((a,b)=>b.id-a.id)},
 async create(roundId,input){const row={...input,id:nextId++,roundId,createdAt:new Date(),updatedAt:new Date()};rows.set(row.id,row);return row},
 async update(roundId,id,input){const old=rows.get(id);if(!old||old.roundId!==roundId)return;const row={...old,...input,updatedAt:new Date()};rows.set(id,row);return row},
 async remove(roundId,id){if(rows.get(id)?.roundId!==roundId)return false;return rows.delete(id)},
};
const app=require('express')();app.use(require('express').json());
app.use((req,_res,next)=>{const role=req.headers['x-qa-role']??'hr';if(role!=='anonymous')req.user={id:1,status:'approved',role:role==='hr'?'hr_super_admin':role==='super'?'super_admin':'user',moduleAccess:role==='no-module'?[]:['hrms'],moduleViewOnly:role==='viewer'?['hrms']:[]};next()});
app.use(module.exports.createSurveyActionRouter(store));
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}`;
async function call(path='',method='GET',body,role='hr',round=1){const r=await fetch(`${base}/hrms/survey/rounds/${round}/actions${path}`,{method,headers:{'content-type':'application/json','x-qa-role':role},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:r.status===204?null:await r.json()}}
try{
 const draft={issue:'Synthetic workflow finding',action:'Review the workflow with the responsible team',owner:'HR team',targetDate:'2026-12-15',status:'not_started'};
 assert.equal((await call()).body.actions.length,0);
 const created=await call('','POST',draft);assert.equal(created.status,201);const id=created.body.id;
 assert.equal((await call()).body.actions[0].owner,'HR team');
 for(const status of ['in_progress','completed','on_hold','not_started']){const r=await call('/'+id,'PUT',{...draft,owner:'Operations team',targetDate:'2027-01-15',status});assert.equal(r.status,200);assert.equal(r.body.status,status)}
 const history=JSON.stringify(await store.list(1));assert.equal((await call('','GET',null,'hr',2)).body.actions.length,0);
 assert.equal((await call('/'+id,'PUT',draft,'hr',2)).status,404);assert.equal((await call('/'+id,'DELETE',null,'hr',2)).status,404);assert.equal(JSON.stringify(await store.list(1)),history);
 for(const role of ['viewer','writer','no-module','anonymous']){for(const [method,path,body] of [['POST','',draft],['PUT','/'+id,draft],['DELETE','/'+id,null]]){assert.equal((await call(path,method,body,role)).status,role==='anonymous'?401:403)}}
 assert.equal((await call('','GET',null,'viewer')).status,200);assert.equal((await call('','GET',null,'viewer')).body.canManage,false);assert.equal((await call('','GET',null,'no-module')).status,403);
 for(const bad of [{...draft,issue:' '},{...draft,status:'fictional'},{...draft,targetDate:'2026-02-30'},{...draft,roundId:2},{...draft,owner:'a'.repeat(201)}])assert.equal((await call('','POST',bad)).status,400);
 assert.equal((await call('','GET',null,'hr',999)).status,404);assert.equal((await call('/invalid','DELETE')).status,400);
 storageReady=false;assert.equal((await call()).body.storageReady,false);assert.equal((await call('','POST',draft)).status,503);storageReady=true;
 assert.equal((await call('/'+id,'DELETE')).status,204);assert.equal((await call('/'+id,'DELETE')).status,404);assert.equal((await call()).body.actions.length,0);
 const historical=(await call('','POST',{...draft,issue:'Synthetic historical finding'},'hr',2)).body;
 if(process.env.SATISFACTION_ACTION_BROWSER==='1'){
  const child=spawn(process.execPath,['scripts/satisfaction-actions.browser.mjs'],{stdio:'inherit',env:{...process.env,SATISFACTION_ACTION_QA_API:base}});
  await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Action browser QA failed: '+code)))});
 }
 assert.deepEqual((await call('','GET',null,'hr',2)).body.actions,[historical]);
 console.log('PASS: real action HTTP CRUD, all four statuses, validation, HR-only writes, view-only reads, round isolation, preserved historical action, missing-storage fallback. No database access or migration applied.');
}finally{await new Promise(r=>server.close(r))}
