// Cloudflare entry point. Static files in dist/ are served by Workers Assets; only /api/*
// reaches this code. Every API request goes to one Durable Object, which runs the same
// Express API as server.js and keeps the database in its own persistent SQLite storage.
import { DurableObject } from 'cloudflare:workers'
import { handleAsNodeRequest } from 'cloudflare:node'
import express from 'express'
import { createApi } from '../api.js'

const hour = 3600000
// Ports only name a server inside the isolate; a restarted object needs a fresh one.
let nextPort = 8000

export class Market extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.api = createApi(ctx.storage, env.DEMO !== '0', {adminToken:env.ADMIN_TOKEN, hideAfter:env.REPORT_HIDE_AFTER, timer:false})
    const app = express()
    app.disable('x-powered-by')
    // The Worker below replaces X-Forwarded-For with the one address Cloudflare vouches for.
    app.set('trust proxy', true)
    app.use((req,res,next)=>{ res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Strict-Transport-Security':'max-age=15552000'}); next() })
    app.use('/api', this.api)
    app.use((req,res)=>res.status(404).type('text/plain').send('Not found.'))
    app.use((err,req,res,next)=>{
      if (res.headersSent) return next(err)
      const status = Number(err.status || err.statusCode) || 500
      const code = status>=400 && status<600 ? status : 500
      if (code>=500) console.error(err)
      res.status(code).type('text/plain').send(code<500 ? 'Bad request.' : 'Something went wrong. Please try again.')
    })
    this.port = nextPort++
    app.listen(this.port)
    // An alarm replaces the hourly timer, which would keep the object awake (and billed).
    ctx.blockConcurrencyWhile(async()=>{
      if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(Date.now()+hour)
    })
  }
  fetch(request) { return handleAsNodeRequest(this.port, request) }
  async alarm() {
    this.api.maintain()
    await this.ctx.storage.setAlarm(Date.now()+hour)
  }
}

export default {
  fetch(request, env) {
    const headers = new Headers(request.headers)
    // Overwritten, never appended: a visitor could otherwise choose their own address.
    headers.set('X-Forwarded-For', request.headers.get('CF-Connecting-IP') || '0.0.0.0')
    // Placement is decided once, when the object is first created: close to Nigerian users.
    return env.MARKET.getByName('main',{locationHint:'afr'}).fetch(new Request(request,{headers}))
  }
}
