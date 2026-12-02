import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null },
})
after(() => vite.close())
const { askStream } = await vite.ssrLoadModule('/src/api/qa.ts')
const { apiFetch } = await vite.ssrLoadModule('/src/api/client.ts')

const chunk = { type: 'chunk', text: '部分回答' }
const done = { type: 'done', answer: '完整回答', citations: [], rejected: false }
const error = { type: 'error', message: '生成失败' }
const data = (event) => `data: ${JSON.stringify(event)}`

async function askWith(t, fetch, signal) {
  t.mock.method(globalThis, 'fetch', fetch)
  const events = []
  const errors = []
  await askStream('doc', '问题', null, {
    onEvent: (event) => events.push(event),
    onError: (message) => errors.push(message),
  }, signal)
  return { events, errors }
}

test('断线时进入错误回调', async (t) => {
  const result = await askWith(t, async () => { throw new TypeError('Failed to fetch') })
  assert.deepEqual(result, { events: [], errors: ['问答连接中断，请重试'] })
})

test('读流失败时进入错误回调', async (t) => {
  const body = new ReadableStream({
    start(controller) { controller.error(new TypeError('Connection lost')) },
  })
  const result = await askWith(t, async () => new Response(body))
  assert.deepEqual(result, { events: [], errors: ['问答连接中断，请重试'] })
})

test('未收到终止事件时，关闭流会进入错误回调', async (t) => {
  const result = await askWith(t, async () => new Response(`${data(chunk)}\n\n`))
  assert.deepEqual(result, { events: [chunk], errors: ['问答连接中断，请重试'] })
})

test('正常回答在最后一行没有换行时也能结束', async (t) => {
  const result = await askWith(t, async () => new Response(`${data(chunk)}\n\n${data(done)}`))
  assert.deepEqual(result, { events: [chunk, done], errors: [] })
})

test('收到后端流式错误后不会额外提示断线', async (t) => {
  const result = await askWith(t, async () => new Response(`${data(error)}\n\n`))
  assert.deepEqual(result, { events: [error], errors: [] })
})

test('保留后端返回的文档尚未解析文案', async (t) => {
  const message = '文档尚未解析完成，请稍后再试'
  const result = await askWith(t, async () => Response.json({ message }, { status: 409 }))
  assert.deepEqual(result, { events: [], errors: [message] })
})

test('主动停止问答时不提示断线', async (t) => {
  const controller = new AbortController()
  const result = await askWith(t, async (_url, { signal }) => {
    controller.abort()
    signal.throwIfAborted()
  }, controller.signal)
  assert.deepEqual(result, { events: [], errors: [] })
})

test('流式问答和文档写请求携带服务端会话和防跨站标记', async (t) => {
  const result = await askWith(t, async (_url, { headers, credentials }) => {
    assert.equal(headers.get('X-RAG-Request'), '1')
    assert.equal(headers.get('Content-Type'), 'application/json')
    assert.equal(credentials, 'include')
    return new Response(`${data(done)}\n\n`)
  })
  assert.deepEqual(result, { events: [done], errors: [] })

  const flags = []
  t.mock.method(globalThis, 'fetch', async (_url, { headers, credentials }) => {
    flags.push(headers.get('X-RAG-Request'))
    assert.equal(credentials, 'include')
    return Response.json([])
  })
  await apiFetch('/documents')
  await apiFetch('/documents/example', { method: 'DELETE' })
  assert.deepEqual(flags, [null, '1'])
})
