#!/usr/bin/env bash
# Isolated browser test using the real editor, router and a disposable database.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'if [[ -n ${server:-} ]]; then kill "$server" || true; fi; pg_ctl -D "$tmp/pg" stop >/dev/null; rm -rf "$tmp"' EXIT
unset PGHOSTADDR PGSERVICE PGPORT PGUSER
export PGHOST=$tmp PGDATABASE=postgres
initdb -A trust -D "$tmp/pg" >/dev/null
pg_ctl -D "$tmp/pg" -o "-k $tmp -h ''" -l "$tmp/log" start
psql -Xq -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE users(id integer PRIMARY KEY);
CREATE TABLE hrms_departments(id integer PRIMARY KEY,name text,active integer);
INSERT INTO users VALUES(1),(2),(3);
INSERT INTO hrms_departments VALUES(1,'Finance',1),(2,'Engineering',1),(3,'Operation',1),(4,'Other',1),(5,'Inactive',0);
\i lib/db/migrations/20261216_fte_ics_permissions.sql
INSERT INTO fte_ics_permissions(user_id,access_mode,hod,department_id) VALUES(2,'edit',true,1),(3,'edit',true,4);
\i lib/db/migrations/20261217_fte_ics_hod_departments.sql
SQL
cd artifacts/api-server
pnpm exec esbuild --bundle --platform=node --external:pg-native --outfile="$tmp/server.cjs" <<'JS'
import express from 'express';
import router from './src/routes/fteIcs';
const app=express();
app.use(express.json());
app.use('/api',(req,res,next)=>{req.user={id:1,role:'super_admin'};next()},router);
app.use(express.static(process.env.PUBLIC_TEST_DIR));
app.listen(0,'127.0.0.1',function(){require('fs').writeFileSync(process.env.PORT_FILE,String(this.address().port))});
JS
mkdir "$tmp/web"
echo '<div id="root"></div><script src="/editor.js"></script>' >"$tmp/web/index.html"
esbuild=$PWD/node_modules/.bin/esbuild
cd ../data-app
"$esbuild" --bundle --loader=tsx --jsx=automatic --tsconfig=tsconfig.json --outfile="$tmp/web/editor.js" <<'JS'
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {FtePermissionSettings} from './src/components/fte-permissions';
createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><FtePermissionSettings id={2} isSelf={false}/></QueryClientProvider>);
JS
env -i PATH="$PATH" PUBLIC_TEST_DIR="$tmp/web" PORT_FILE="$tmp/port" APP_DATABASE_URL="postgresql://$(id -un)@localhost/postgres?host=$tmp" node "$tmp/server.cjs" &
server=$!
for i in {1..50}; do [[ -f "$tmp/port" ]] && break; sleep .1; done
PORT=$(cat "$tmp/port") node --input-type=module <<'JS'
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.REPLIT_PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined});
try {
const p=await browser.newPage();
p.setDefaultTimeout(5000);
p.on('pageerror',console.error);
const base='http://127.0.0.1:'+process.env.PORT;
const api=base+'/api/admin/users/2/fte-ics';
const grant=async()=> (await (await p.request.get(api)).json()).permissions;
await p.goto(base);
const chip=name=>p.getByRole('button',{name:'Remove '+name});
await chip('Finance').waitFor();
assert.deepEqual((await grant()).departmentIds,[1]);
await p.locator('summary').click();
for (const name of ['Operation','Engineering']){
 await p.getByPlaceholder('Search departments…').fill(name.slice(0,4));
 await p.getByRole('checkbox',{name,exact:true}).click();
 await chip(name).waitFor();
}
async function save(ids){
 const response=p.waitForResponse(r=>r.request().method()==='PUT');
 await p.getByRole('button',{name:'Save FTE & ICS permissions'}).click();
 assert.equal((await response).status(),200);
 await p.reload();
 await chip('Engineering').waitFor();
 assert.deepEqual((await grant()).departmentIds,ids);
}
await save([1,2,3]);
await chip('Finance').click();
await save([2,3]);
await chip('Operation').waitFor();
assert.equal(await chip('Finance').count(),0);
for(const departmentIds of [[],[2,2],[5],[999]]){
 const r=await p.request.put(api,{data:{...await grant(),departmentIds}});
 assert.equal(r.status(),400);
}
assert.deepEqual((await grant()).departmentIds,[2,3]);
console.log('PASS single assignment migration, search, save, refresh, primary removal, invalid selections and user isolation');
} finally {await browser.close()}
JS
