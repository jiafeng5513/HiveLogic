import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import fixture from './provider-fixture.cjs'

const bundle = await build({stdin:{resolveDir:process.cwd(),contents:
  "export * from './src/main/agent/settings'; export * from './src/main/agent/adapter'"},
  bundle:true,platform:'node',format:'esm',write:false})
const {ModelStore, ChatAdapter} = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const add = {op:'add', provider:'kimi', name:'primary',key:'private-fixture-token',model:'test-model'}
function setup(t, send = fixture, secure = true, ms = 5000) {
  const dir = mkdtempSync(join(tmpdir(),'hl-provider-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,'models.json')
  const vault = { available:()=>secure, seal:s=>Buffer.from(s).toString('base64'), open:s=>Buffer.from(s,'base64').toString() }
  const start = ()=>new ModelStore(file,vault,send,ms)
  let store = start()
  const run = async (a,expected) => {
    const state = await store.handle(a)
    assert.equal(state.error,expected,a.op)
    assert.ok(!JSON.stringify(state).includes(add.key))
    assert.ok(!existsSync(file) || !readFileSync(file,'utf8').includes(add.key))
    return state
  }
  return { run, restart:()=>{store.close();store=start();return run({op:'list'})}, file }
}

test('provider persistence, isolated credentials, streaming tools, rotation and defaults', async t=>{
  const calls = []
  const {run,restart,file} = setup(t,async(url,init)=>{
    calls.push([url,init.headers.Authorization,init.redirect])
    return fixture(url,init)
  })
  const {id} = (await run(add)).connections[0]
  await run(add,'duplicate')
  await run({...add,key:''},'invalid')
  await run({...add,provider:'code'},'invalid')
  await run({...add,url:'https://invalid.example'},'invalid')
  await run({op:'default',role:'tools',id},'unverified')
  const probe = mode=>run({op:'probe',id,mode})
  assert.deepEqual((await probe('discover')).connections[0].check.models,['test-model'])
  await probe('answer')
  await run({op:'default',role:'tools',id},'unverified')
  await probe('tools')
  await run({op:'default',role:'tools',id})
  assert.equal((await restart()).defaults.tools,id)
  assert.equal(calls.length,4)
  assert.ok(calls.every(([url,k,r])=>url.startsWith('https://api.moonshot.cn/v1/') && k==='Bearer '+add.key && r==='error'))
  assert.deepEqual((await run({op:'model',id,model:'next'})).defaults,{})
  await probe('tools')
  await run({op:'default',role:'chat',id})
  assert.deepEqual((await run({op:'rotate',id,key:'new-token'})).defaults,{})
  await restart()
  await probe('answer')
  assert.equal(calls.at(-1)[1],'Bearer new-token')
  await run({op:'default',role:'chat',id})
  assert.deepEqual((await run({op:'enable',id,enabled:false})).defaults,{})
  await run({op:'probe',id,mode:'answer'},'missing')
  const other = (await run({...add,name:'second',provider:'deepseek',key:'second-token'})).connections[1]
  await run({op:'probe',id:other.id,mode:'answer'})
  assert.deepEqual(calls.at(-1),['https://api.deepseek.com/chat/completions','Bearer second-token','error'])
  await run({op:'remove',id})
  await run({op:'remove',id:other.id})
  assert.deepEqual((await restart()).connections,[])
  assert.deepEqual(JSON.parse(readFileSync(file)).rows,[])
})

test('unavailable vault keeps temporary connection and defaults out of disk',async t=>{
  const {run,restart,file} = setup(t,fixture,false)
  const c = (await run(add)).connections[0]
  assert.ok(c.temporary)
  await run({op:'probe',id:c.id,mode:'tools'})
  await run({op:'default',id:c.id,role:'chat'})
  assert.ok(!readFileSync(file,'utf8').includes(c.id))
  assert.deepEqual((await restart()).connections,[])
})

test('HTTP failures, malformed data and broken streams do not expose responses',async t=>{
  let send
  const {run} = setup(t,(...args)=>send(...args))
  const {id} = (await run(add)).connections[0]
  const a = {op:'probe',id,mode:'answer'}
  for (const [status,error] of [[400,'model'],[401,'auth'],[402,'quota'],[403,'denied'],[429,'rate'],[503,'server']]) {
    send=async()=>new Response(add.key,{status})
    await run(a,error)
  }
  send=async()=>{throw Error(add.key)}
  await run(a,'network')
  for (const invalid of ['data: {"choices":[]}\n','data: {bad}\n','data: [DONE]\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"connection_check","arguments":"{"}}]},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n']) {
    send=async()=>new Response(invalid)
    await run({...a,mode:'tools'},'protocol')
  }
})

test('streaming decodes split text and usage',async()=>{
  let text = ''
  const api = new ChatAdapter(add,add.key,new AbortController().signal,fixture)
  const response = await api.stream({messages:[{role:'user',content:'test'}]},part=>{ text+=part })
  assert.equal(text,'你好')
  assert.deepEqual(response.usage,{ input:10, output:3 })
})

test('cancellation, removal during request and timeouts never persist a late response',async t=>{
  const {run} = setup(t,async(_, {signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')))),true,50)
  const {id} = (await run(add)).connections[0]
  const a = {op:'probe',id,mode:'answer'}
  const pending = run(a,'cancelled')
  await run(a,'busy')
  await run({op:'cancel',id})
  await pending
  await run(a,'timeout')
  const late = run(a,'cancelled')
  await run({op:'remove',id})
  assert.deepEqual((await late).connections,[])
})

test('tampered connection metadata cannot redirect a persisted key',async t=>{
  let requests = 0
  const {run,restart,file} = setup(t,async()=>{ requests++; return Response.json({data:[]}) })
  const {id} = (await run(add)).connections[0]
  const data = JSON.parse(readFileSync(file))
  data.rows[0].provider = 'deepseek'
  writeFileSync(file, JSON.stringify(data))
  await restart()
  await run({op:'probe',id,mode:'discover'},'storage')
  assert.equal(requests,0)
})

test('failed storage does not leave a partial connection or silently save plaintext',async t=>{
  const {run,file} = setup(t)
  rmSync(join(file,'..'),{recursive:true,force:true})
  assert.deepEqual((await run(add,'storage')).connections,[])
  assert.deepEqual((await run({op:'list'})).connections,[])
})

test('Kimi Code is distinct from Moonshot and restricted to interactive programming',async t=>{
  const calls = []
  const {run} = setup(t,async(url,init)=>{
    calls.push([url,init.headers['User-Agent']])
    return fixture(url,init)
  })
  const a = {...add, provider:'kimiCode', name:undefined, model:'k3.2-flash'}
  const {id,name} = (await run(a)).connections[0]
  assert.equal(name,'Kimi Code')
  assert.equal((await run({...a,name:''})).connections[1].name,'Kimi Code 2')
  await run({op:'probe',id,mode:'answer'})
  await run({op:'probe',id,mode:'tools'})
  assert.equal(calls.length,3)
  assert.ok(calls.every(([url,ua])=>url==='https://api.kimi.com/coding/v1/chat/completions' && ua.startsWith('HiveLogic/')))
  await run({op:'default',role:'chat',id},'unverified')
  await run({op:'default',role:'tools',id},'unverified')
  assert.deepEqual((await run({op:'default',role:'coding',id})).defaults,{coding:id})
})
