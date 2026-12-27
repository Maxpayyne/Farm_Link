// Offline API for the bundled Android app. It mirrors the Express API contract closely
// enough for the existing React UI, persisting one device-local farm marketplace in
// localStorage. There is no server, network sync, moderation queue or rate limiting.
import { crops, day, states, transport } from '../shared.js'
import { samples, sampleKey } from '../seed.js'

const KEY = 'farmlink.local.v1'
const reasons = ['spam', 'misleading', 'duplicate', 'other']
const hour = 3600000
const days = 86400000
const underReview = 'This listing is under review.'
const gone = 'This listing is no longer open.'

export function isLocalMode(win = globalThis) {
  const loc = win?.location
  if (!loc) return false
  try {
    if (new URLSearchParams(loc.search || '').get('local') === '1') return true
  } catch {}
  const native = win?.Capacitor?.isNativePlatform?.() ?? !!win?.androidBridge
  return !!native && ['localhost', '127.0.0.1'].includes(loc.hostname)
}

function memoryStorage() {
  const data = new Map()
  return {
    getItem: key => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => { data.set(key, String(value)) }
  }
}

function defaultStorage() {
  try {
    if (globalThis.localStorage) {
      const probe = KEY + '.probe'
      globalThis.localStorage.setItem(probe, '1')
      globalThis.localStorage.removeItem(probe)
      return globalThis.localStorage
    }
  } catch {}
  return memoryStorage()
}

const blank = () => ({
  version: 1,
  currentUserId: null,
  users: [],
  listings: [],
  offers: [],
  saved: [],
  reports: [],
  reviews: [],
  next: { users: 1, listings: 1, offers: 1, reports: 1, reviews: 1 }
})

const requireValue = (ok, message, status = 400) => {
  if (!ok) throw Object.assign(new Error(message), { status })
}
function field(val, max, min = 1) {
  requireValue(typeof val === 'string' && val.trim().length >= min && val.trim().length <= max, 'Check the length of your entries.')
  return val.trim()
}
function number(val, max = 10000000, min = 1) {
  const n = Number(val)
  requireValue(Number.isSafeInteger(n) && n >= min && n <= max, 'Enter a whole number between ' + min + ' and ' + max + '.')
  return n
}
function newPassword(val) {
  requireValue(typeof val === 'string' && val.length >= 8 && val.length <= 128, 'Use 8 to 128 characters for your password.')
  return val
}
function capped(val, max, message) {
  const n = Number(val)
  requireValue(Number.isSafeInteger(n) && n >= 1, 'Enter a whole number of at least 1.')
  requireValue(n <= max, message)
  return n
}
const price = val => capped(val, 100000, 'Enter a price up to ₦100,000 per kg.')
const quantity = val => capped(val, 1000000, 'Enter a quantity up to 1,000,000 kg.')
const normalPhone = val => String(val ?? '').replace(/[ ()-]/g, '').replace(/^\+?234/, '0')
const month = t => { if (t == null) return null; const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) }
const token = () => Math.random().toString(36).slice(2) + Date.now().toString(36)

async function passwordHash(password, salt) {
  const data = new TextEncoder().encode(salt + ':' + password)
  if (globalThis.crypto?.subtle) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', data)
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
  }
  let h = 2166136261
  for (const b of data) { h ^= b; h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(36)
}

function listingFields(b) {
  requireValue(Object.hasOwn(crops, b.crop) && states.includes(b.state) && Object.hasOwn(transport, b.method), 'Choose a crop, state and transport option.')
  requireValue(typeof b.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.deadline) && b.deadline >= day() && b.deadline <= day(365) && Number.isFinite(Date.parse(b.deadline)) && new Date(b.deadline).toISOString().startsWith(b.deadline), 'Choose a valid deadline within the next year.')
  return [b.crop, field(b.title, 48, 2), quantity(b.qty), price(b.price), field(b.town, 48, 2), b.state, b.method, b.deadline, field(b.notes, 500, 0)]
}

export function createLocalApi(options = {}) {
  const storage = options.storage || defaultStorage()
  const now = options.now || Date.now
  const revealAfter = Number.isFinite(options.revealAfter) ? options.revealAfter : 14 * days
  const cap = Number.isSafeInteger(options.marketCap) && options.marketCap > 0 ? options.marketCap : 500

  let state = load()
  ensureShape()
  const seeded = seedSamples()
  const rolled = rollSamples()
  if (seeded || rolled) save()

  function load() {
    try {
      const raw = storage.getItem(KEY)
      if (!raw) return blank()
      const parsed = JSON.parse(raw)
      if (!parsed || parsed.version !== 1) return blank()
      return { ...blank(), ...parsed }
    } catch {
      return blank()
    }
  }

  function ensureShape() {
    const base = blank()
    for (const k of ['users', 'listings', 'offers', 'saved', 'reports', 'reviews']) if (!Array.isArray(state[k])) state[k] = []
    if (!state.next || typeof state.next !== 'object') state.next = base.next
    for (const [name, rows] of [['users', state.users], ['listings', state.listings], ['offers', state.offers], ['reports', state.reports], ['reviews', state.reviews]]) {
      const top = rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
      if (!Number.isSafeInteger(state.next[name]) || state.next[name] < top) state.next[name] = top
    }
  }

  function save() {
    try { storage.setItem(KEY, JSON.stringify(state)) } catch (e) { console.warn('Could not save local CropPlace data.', e) }
  }

  function nextId(name) { return state.next[name]++ }
  function user(id) { return state.users.find(u => u.id === id) }
  function listing(id) { return state.listings.find(l => l.id === id) }
  function offer(id) { return state.offers.find(o => o.id === id) }
  const publicUser = u => ({ id: u.id, name: u.name ?? null, phone: u.phone ?? null, seen: u.seen ?? 0 })
  const spread = new Map(samples.map(s => [sampleKey(s), s[7]]))

  function seedSamples() {
    let changed = false
    const stored = new Set(state.listings.filter(l => l.demo === 1).map(l => l.kind + '|' + l.title + '|' + l.town))
    samples.forEach(([crop, title, qty, priceValue, town, stateName, method, daysOff, name, notes, kind], i) => {
      const key = kind + '|' + title + '|' + town
      if (stored.has(key)) {
        const existing = state.listings.find(l => l.demo === 1 && l.kind + '|' + l.title + '|' + l.town === key)
        const owner = existing && user(existing.owner)
        if (owner && owner.created == null) {
          owner.created = now() - (40 + (i * 97) % 480) * days
          changed = true
        }
        return
      }
      const joined = now() - (40 + (i * 97) % 480) * days
      const owner = { id: nextId('users'), name, phone: null, salt: null, password: null, created: joined, seen: 0 }
      state.users.push(owner)
      state.listings.push({
        id: nextId('listings'), owner: owner.id, kind, crop, title, qty, price: priceValue,
        town, state: stateName, method, deadline: day(daysOff), notes,
        created: now() - (i + 1) * 2700000, demo: 1, closed: 0, updated: null
      })
      stored.add(key)
      changed = true
    })
    return changed
  }

  function rollSamples() {
    let changed = false
    const today = day()
    for (const l of state.listings) {
      if (l.demo === 1 && !l.closed && l.deadline < today) {
        l.deadline = day(spread.get(l.kind + '|' + l.title + '|' + l.town) ?? 7)
        changed = true
      }
    }
    return changed
  }

  function addGuest() {
    const guest = { id: nextId('users'), name: null, phone: null, salt: null, password: null, created: now(), seen: 0 }
    state.users.push(guest)
    state.currentUserId = guest.id
    return guest
  }

  function current() {
    let me = user(state.currentUserId)
    if (!me) {
      me = addGuest()
      save()
    }
    return me
  }

  function stats(subjectId) {
    const cutoff = now() - revealAfter
    const accepted = new Set()
    for (const l of state.listings) {
      if (l.demo) continue
      for (const o of state.offers) {
        if (o.listing !== l.id || o.status !== 'Accepted') continue
        if (l.owner === subjectId) accepted.add(o.sender)
        if (o.sender === subjectId) accepted.add(l.owner)
      }
    }
    const latest = new Map()
    const reviews = state.reviews.filter(r => r.subject === subjectId)
    for (const r of [...reviews].sort((a, b) => b.created - a.created || b.id - a.id)) {
      const revealed = r.created <= cutoff || state.reviews.some(z => z.offer === r.offer && z.author === r.subject)
      if (!revealed) continue
      if (!latest.has(r.author)) latest.set(r.author, r)
    }
    const stars = [...latest.values()].map(r => r.stars)
    return {
      deals: accepted.size,
      rating: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null,
      ratings: stars.length
    }
  }

  function respond() {
    const me = current()
    const meId = me.id
    const today = day()
    const mine = new Set([
      ...state.listings.filter(l => l.owner === meId).map(l => l.id),
      ...state.offers.filter(o => o.sender === meId).map(o => o.listing),
      ...state.saved.filter(s => s.user === meId).map(s => s.listing)
    ])
    const pub = state.listings
      .filter(l => !mine.has(l.id) && !l.closed && l.deadline >= today && l.demo <= 1)
      .sort((a, b) => b.created - a.created || b.id - a.id)
    const more = pub.length > cap
    const picked = new Set([...pub.slice(0, cap).map(l => l.id), ...mine])
    const listings = state.listings
      .filter(l => picked.has(l.id) && l.demo <= 1)
      .sort((a, b) => b.created - a.created || b.id - a.id)
      .map(l => {
        const owner = user(l.owner)
        const s = stats(l.owner)
        const pending = !l.closed && l.deadline >= today
          ? state.offers.filter(o => o.listing === l.id && o.status === 'Pending' && !!user(o.sender)?.phone).length
          : 0
        return {
          ...l, name: owner?.name ?? null, since: month(owner?.created),
          deals: s.deals, rating: s.rating, ratings: s.ratings, hidden: 0, pending
        }
      })
    const offers = state.offers
      .filter(o => {
        const l = listing(o.listing)
        return l && l.demo <= 1 && (l.owner === meId || o.sender === meId)
      })
      .sort((a, b) => b.updated - a.updated || b.id - a.id)
      .map(o => {
        const l = listing(o.listing)
        const sender = user(o.sender)
        const owner = user(l.owner)
        const s = stats(o.sender)
        const mineReview = state.reviews.find(r => r.offer === o.id && r.author === meId) || null
        const theirReview = mineReview ? state.reviews.find(r => r.offer === o.id && r.subject === meId && r.author !== meId) || null : null
        const row = {
          ...o, name: sender?.name ?? null, since: month(sender?.created),
          deals: s.deals, rating: s.rating, ratings: s.ratings,
          contact: o.status === 'Accepted' ? (o.sender === meId ? owner?.phone ?? null : sender?.phone ?? null) : null,
          rated: mineReview?.stars ?? null,
          ratedComment: mineReview ? mineReview.comment ?? '' : null,
          received: theirReview?.stars ?? null,
          receivedComment: theirReview ? theirReview.comment ?? '' : null
        }
        if (o.sender !== meId) delete row.cost
        return row
      })
    return {
      me: publicUser(me), listings, more, offers,
      saved: state.saved.filter(s => s.user === meId).map(s => s.listing),
      reported: state.reports.filter(r => r.user === meId).map(r => r.listing),
      demo: true
    }
  }

  const isOpen = l => !!l && !l.closed && l.deadline >= day()
  const participant = (l, meId) => l.owner === meId || state.saved.some(s => s.listing === l.id && s.user === meId)
    || state.offers.some(o => o.listing === l.id && o.sender === meId)
  function active(id) {
    const l = listing(number(id))
    requireValue(isOpen(l), gone, 409)
    return l
  }
  function close(id, status) {
    const l = listing(id)
    if (l) l.closed = 1
    const at = now()
    for (const o of state.offers) if (o.listing === id && o.status === 'Pending') { o.status = status; o.updated = at }
  }

  async function route(path, body = {}) {
    const clean = String(path || '').split('?')[0].replace(/^\/+|\/+$/g, '')
    if (clean === 'market') return respond()
    const me = current()
    const meId = me.id

    if (clean === 'seen') {
      me.seen = now()
      save()
      return respond()
    }

    let m = clean.match(/^account\/(logout|profile|password|login|register)$/)
    if (m) {
      const action = m[1]
      if (action === 'logout') {
        addGuest()
        save()
        return respond()
      }
      if (action === 'profile') {
        requireValue(me.phone, 'Create an account first.', 401)
        me.name = field(body.name, 60, 2)
        save()
        return respond()
      }
      if (action === 'password') {
        requireValue(me.phone, 'Create an account first.', 401)
        newPassword(body.password)
        const currentPassword = body.current
        const digest = await passwordHash(typeof currentPassword === 'string' ? currentPassword.slice(0, 128) : '', me.salt || '')
        requireValue(typeof currentPassword === 'string' && currentPassword.length <= 128 && digest === me.password, 'Your current password is incorrect.', 401)
        me.salt = token()
        me.password = await passwordHash(body.password, me.salt)
        save()
        return respond()
      }
      requireValue(!me.phone, 'Sign out before switching accounts.')
      requireValue(['login', 'register'].includes(action), 'Not found.', 404)
      const phone = normalPhone(field(body.phone, 24))
      requireValue(/^0[789][0-9]{9}$/.test(phone), 'Enter a Nigerian mobile number, e.g. 08012345678.')
      const password = newPassword(body.password)
      const name = action === 'register' ? field(body.name, 60, 2) : ''
      if (action === 'register') {
        requireValue(!state.users.some(u => u.phone === phone), 'That number already has an account. Sign in instead.')
        me.salt = token()
        me.password = await passwordHash(password, me.salt)
        me.name = name
        me.phone = phone
        me.created = now()
        save()
        return respond()
      }
      const account = state.users.find(u => u.phone === phone)
      const digest = await passwordHash(password, account?.salt || token())
      requireValue(account && digest === account.password, 'Incorrect phone number or password.', 401)
      const guestId = me.id
      for (const s of state.saved.filter(s => s.user === guestId)) {
        if (!state.saved.some(x => x.user === account.id && x.listing === s.listing)) state.saved.push({ user: account.id, listing: s.listing })
      }
      state.currentUserId = account.id
      save()
      return respond()
    }

    m = clean.match(/^listings\/(\d+)$/)
    if (m) {
      const l = listing(number(m[1]))
      requireValue(l, gone, 409)
      requireValue(l.owner === meId, 'Only the listing owner can edit it.', 403)
      requireValue(isOpen(l), gone, 409)
      const values = listingFields(body)
      const [crop, title, qty, priceValue, town, stateName, method, deadline, notes] = values
      if (crop !== l.crop || town !== l.town || stateName !== l.state || method !== l.method) {
        requireValue(!state.offers.some(o => o.listing === l.id && ['Pending', 'Accepted'].includes(o.status)), 'Offers already depend on these details. Close this listing and post a new one.', 409)
      }
      const at = now()
      Object.assign(l, { crop, title, qty, price: priceValue, town, state: stateName, method, deadline, notes, updated: at })
      for (const o of state.offers) if (o.listing === l.id && o.status === 'Pending' && o.qty > qty) { o.status = 'Outbid'; o.updated = at }
      save()
      return respond()
    }

    if (clean === 'listings') {
      requireValue(me.phone, 'Create an account to publish.', 401)
      requireValue(['request', 'produce'].includes(body.kind), 'Choose a crop, state and transport option.')
      const values = listingFields(body)
      state.listings.push({
        id: nextId('listings'), owner: meId, kind: body.kind, ...Object.fromEntries(['crop', 'title', 'qty', 'price', 'town', 'state', 'method', 'deadline', 'notes'].map((k, i) => [k, values[i]])),
        created: now(), demo: 0, closed: 0, updated: null
      })
      save()
      return respond()
    }

    m = clean.match(/^saved\/(\d+)$/)
    if (m) {
      const id = number(m[1])
      if (body.save) {
        const l = active(id)
        if (!state.saved.some(s => s.user === meId && s.listing === l.id)) state.saved.push({ user: meId, listing: l.id })
      } else {
        state.saved = state.saved.filter(s => !(s.user === meId && s.listing === id))
      }
      save()
      return respond()
    }

    m = clean.match(/^report\/(\d+)$/)
    if (m) {
      const l = listing(number(m[1]))
      requireValue(l && (isOpen(l) || participant(l, meId)), 'This listing is no longer available.', 404)
      requireValue(l.owner !== meId, 'You cannot report your own listing.')
      requireValue(reasons.includes(body.reason), 'Choose a reason for your report.')
      const details = body.details == null ? '' : field(body.details, 500, 0)
      if (!state.reports.some(r => r.user === meId && r.listing === l.id)) {
        state.reports.push({ id: nextId('reports'), user: meId, listing: l.id, reason: body.reason, details, created: now(), dismissed: null })
        save()
      }
      return respond()
    }

    m = clean.match(/^close\/(\d+)$/)
    if (m) {
      const l = active(m[1])
      requireValue(l.owner === meId, 'Only the listing owner can close it.', 403)
      close(l.id, 'Closed')
      save()
      return respond()
    }

    m = clean.match(/^offers\/(\d+)$/)
    if (m) {
      const l = active(m[1])
      requireValue(me.phone || l.demo, 'Sign in to send an offer.', 401)
      requireValue(l.owner !== meId, 'You own this listing.')
      requireValue(!state.offers.some(o => o.listing === l.id && o.sender === meId && o.status === 'Pending'), 'You already have an offer here. Withdraw it before sending another.')
      const cost = l.method === 'delivery' && l.kind === 'request' ? number(body.cost, 1000000000, 0) : 0
      state.offers.push({
        id: nextId('offers'), listing: l.id, sender: meId,
        qty: number(quantity(body.qty), l.qty), price: price(body.price),
        cost, note: field(body.note, 500, 0), status: 'Pending', updated: now(), counter: null
      })
      save()
      return respond()
    }

    m = clean.match(/^decision\/(\d+)$/)
    if (m) {
      const o = offer(number(m[1]))
      const l = o && listing(o.listing)
      const owner = l?.owner === meId
      const sender = o?.sender === meId
      requireValue(owner || sender, 'You cannot change this offer.', 403)
      requireValue(o.status === 'Pending', 'This offer has already changed.', 409)
      const status = body.status
      const at = now()
      if (status === 'Withdrawn' || status === 'Declined') {
        requireValue(status === 'Withdrawn' ? sender : owner, 'You cannot change this offer.', 403)
        o.status = status
        o.updated = at
      } else if (status === 'Countered') {
        requireValue(owner, 'You cannot change this offer.', 403)
        requireValue(isOpen(l), gone, 409)
        const counter = price(body.price)
        requireValue(counter !== o.price, 'Choose a price different from the offer.')
        o.counter = counter
        o.updated = at
      } else if (status === 'Accepted') {
        requireValue(owner || o.counter != null, 'You cannot change this offer.', 403)
        requireValue(!owner || o.counter == null, 'Waiting for a reply to your counter-offer.', 409)
        const named = body.price
        requireValue(owner || ((typeof named === 'number' || typeof named === 'string') && named !== '' && Number(named) === o.counter), 'The counter-offer has changed. Check the new price.', 409)
        requireValue(isOpen(l), gone, 409)
        requireValue(o.qty <= l.qty, 'This offer is for more than the quantity still open.', 409)
        o.status = 'Accepted'
        o.price = owner ? o.price : o.counter
        o.updated = at
        const before = l.qty
        l.qty = before - o.qty
        if (o.qty === before) close(l.id, 'Filled')
        else for (const other of state.offers) if (other.listing === l.id && other.status === 'Pending' && other.qty > before - o.qty) { other.status = 'Outbid'; other.updated = at }
      } else requireValue(false, 'You cannot change this offer.', 403)
      save()
      return respond()
    }

    m = clean.match(/^review\/(\d+)$/)
    if (m) {
      const o = offer(number(m[1]))
      const l = o && listing(o.listing)
      const owner = l?.owner === meId
      const sender = o?.sender === meId
      requireValue(l && (owner || sender) && !l.demo, 'You cannot rate this deal.', 403)
      requireValue(o.status === 'Accepted', 'You can rate a deal once the offer is accepted.', 409)
      const stars = number(body.stars, 5, 1)
      const comment = body.comment == null ? '' : field(body.comment, 300, 0)
      const existing = state.reviews.find(r => r.offer === o.id && r.author === meId)
      const at = now()
      if (existing) Object.assign(existing, { stars, comment, created: at })
      else state.reviews.push({ id: nextId('reviews'), offer: o.id, author: meId, subject: owner ? o.sender : l.owner, stars, comment, created: at })
      save()
      return respond()
    }

    requireValue(false, 'Not found.', 404)
  }

  return async function api(path, body) {
    try {
      return await route(path, body && typeof body === 'object' ? body : {})
    } catch (error) {
      if (!error.status) console.error(error)
      if (!error.status) error.status = 500
      throw error
    }
  }
}
