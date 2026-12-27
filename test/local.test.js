import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createLocalApi, isLocalMode} from '../src/localApi.js'
import {samples} from '../seed.js'
import {day} from '../shared.js'

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => { data.set(key, String(value)) }
  }
}

function setup(t) {
  const storage = memoryStorage()
  const api = createLocalApi({storage})
  async function call(path = 'market', body, status = 200) {
    try {
      const result = await api(path, body)
      assert.equal(status, 200, path + ' ' + (result?.error || ''))
      return result
    } catch (error) {
      assert.equal(error.status, status, path + ': ' + error.message)
      if (status === 200) throw error
      return {error: error.message, status: error.status}
    }
  }
  async function register(name, phone, password = 'somethingsafe') {
    await call('market')
    await call('account/register', {name, phone, password})
    return call
  }
  async function login(phone, password = 'somethingsafe') {
    await call('account/logout', {})
    await call('account/login', {phone, password})
    return call
  }
  return {api, storage, call, register, login}
}

const listing = {title:'Local rice',crop:'rice',kind:'request',qty:100,price:950,state:'Niger',town:'Minna',method:'delivery',deadline:day(3),notes:''}
const offer = {qty:60,price:900,cost:10000,note:'Can deliver'}

test('local mode starts with all samples, persists a guest, and allows practice offers only',async t=>{
  const {api, storage, call} = setup(t)
  let d = await call()
  assert.equal(d.demo,true)
  assert.equal(d.listings.length,samples.length)
  assert.ok(d.me.id > 0)
  const first = d.listings[0]
  assert.equal(first.pending,0)
  assert.equal(first.hidden,0)
  assert.equal(first.deals,0)
  assert.equal(first.rating,null)
  assert.equal(first.ratings,0)
  assert.ok(first.since > 0)
  await call('saved/'+first.id,{save:true})
  await call('offers/'+first.id,{qty:10,price:100,note:'Practice'})
  d = await call()
  assert.deepEqual(d.saved,[first.id])
  assert.equal(d.offers.length,1)
  assert.equal(d.offers[0].status,'Pending')
  await call('listings',listing,401)
  // Reloading from the same storage keeps the guest and their practice data.
  const again = await createLocalApi({storage})('market')
  assert.equal(again.me.id,d.me.id)
  assert.deepEqual(again.saved,[first.id])
})

test('accounts can complete a real local exchange and rate each other',async t=>{
  const {call, register, login} = setup(t)
  await register('Buyer','08000000001')
  let d = await call('listings',listing)
  const l = d.listings.find(x=>x.title==='Local rice')
  await call('account/logout',{})
  await register('Farmer','08000000002')
  d = await call('offers/'+l.id,offer)
  let o = d.offers.find(x=>x.listing===l.id)
  assert.equal(o.cost,10000)
  assert.equal(o.contact,null)
  await login('08000000001')
  d = await call()
  o = d.offers.find(x=>x.listing===l.id)
  assert.equal(o.cost,undefined)
  assert.equal(d.listings.find(x=>x.id===l.id).pending,1)
  d = await call('decision/'+o.id,{status:'Accepted'})
  o = d.offers.find(x=>x.listing===l.id)
  assert.equal(o.status,'Accepted')
  assert.equal(o.contact,'08000000002')
  assert.equal(d.listings.find(x=>x.id===l.id).qty,40)
  await call('review/'+o.id,{stars:5,comment:'Good farmer'})
  await login('08000000002')
  d = await call()
  o = d.offers.find(x=>x.listing===l.id)
  assert.equal(o.contact,'08000000001')
  assert.equal(o.received,null)
  assert.equal(o.rated,null)
  await call('review/'+o.id,{stars:4,comment:'Good buyer'})
  d = await call()
  o = d.offers.find(x=>x.listing===l.id)
  assert.equal(o.rated,4)
  assert.equal(o.received,5)
  assert.equal(o.receivedComment,'Good farmer')
  const ownerListing = d.listings.find(x=>x.id===l.id)
  assert.equal(ownerListing.deals,1)
  assert.equal(ownerListing.rating,4)
  assert.equal(ownerListing.ratings,1)
})

test('counter-offers validate the named price and freeze relied-on terms',async t=>{
  const {call, register, login} = setup(t)
  await register('Buyer','08000000001')
  let d = await call('listings',listing)
  const l = d.listings.find(x=>x.title==='Local rice')
  await call('account/logout',{})
  await register('Farmer','08000000002')
  d = await call('offers/'+l.id,offer)
  const o = d.offers.find(x=>x.listing===l.id)
  await login('08000000001')
  d = await call('decision/'+o.id,{status:'Countered',price:980})
  let ownerOffer = d.offers.find(x=>x.id===o.id)
  assert.equal(ownerOffer.counter,980)
  await call('decision/'+o.id,{status:'Countered',price:900},400)
  await login('08000000002')
  await call('decision/'+o.id,{status:'Accepted',price:950},409)
  d = await call('decision/'+o.id,{status:'Accepted',price:980})
  assert.equal(d.offers.find(x=>x.id===o.id).status,'Accepted')
  assert.equal(d.offers.find(x=>x.id===o.id).price,980)
  await login('08000000001')
  await call('listings/'+l.id,{...listing,town:'Suleja'},409)
  d = await call('listings/'+l.id,{...listing,price:990})
  assert.equal(d.listings.find(x=>x.id===l.id).price,990)
})

test('profile, password, sign-out and wrong-password errors work locally',async t=>{
  const storage = memoryStorage()
  const api = createLocalApi({storage})
  await api('market')
  await api('account/register',{name:'Ada','phone':'08000000001',password:'somethingsafe'})
  let d = await api('account/profile',{name:'Ada Farms'})
  assert.equal(d.me.name,'Ada Farms')
  await api('account/password',{current:'wrong-password',password:'newpassword'}).then(
    ()=>assert.fail('expected error'),
    error=>assert.equal(error.message,'Your current password is incorrect.')
  )
  await api('account/password',{current:'somethingsafe',password:'newpassword'})
  await api('account/logout',{})
  await api('account/login',{phone:'08000000001',password:'somethingsafe'}).then(
    ()=>assert.fail('expected error'),
    error=>assert.equal(error.message,'Incorrect phone number or password.')
  )
  const ok = await api('account/login',{phone:'08000000001',password:'newpassword'})
  assert.equal(ok.me.name,'Ada Farms')
})

test('local mode detection is limited to the bundled native app or ?local=1',()=>{
  assert.equal(isLocalMode({location:{search:'',hostname:'farmlink.example'},Capacitor:{isNativePlatform:()=>true}}),false)
  assert.equal(isLocalMode({location:{search:'',hostname:'localhost'},Capacitor:{isNativePlatform:()=>true}}),true)
  assert.equal(isLocalMode({location:{search:'',hostname:'localhost'},Capacitor:{isNativePlatform:()=>false}}),false)
  assert.equal(isLocalMode({location:{search:'?local=1',hostname:'farmlink.example'},Capacitor:{isNativePlatform:()=>false}}),true)
})
