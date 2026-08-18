'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const Fastify = require('..')

test('reply.setDecorator updates declared reply decorators only', async () => {
  const fastify = Fastify()
  fastify.decorateReply('session', null)
  fastify.decorateReply('utility', null)

  fastify.addHook('onRequest', (request, reply, done) => {
    reply.setDecorator('session', { user: 'Ada' })
    reply.setDecorator('utility', function () {
      return this
    })

    try {
      reply.setDecorator('missing', true)
      assert.fail('setDecorator accepted an undeclared reply decorator')
    } catch (err) {
      assert.strictEqual(err.code, 'FST_ERR_DEC_UNDECLARED')
      assert.strictEqual(err.message, "No decorator 'missing' has been declared on reply.")
    }
    done()
  })

  fastify.get('/', (request, reply) => {
    assert.deepEqual(reply.getDecorator('session'), { user: 'Ada' })
    assert.strictEqual(reply.getDecorator('utility')(), reply)
    reply.send()
  })

  try {
    const response = await fastify.inject('/')
    assert.strictEqual(response.statusCode, 200)
  } finally {
    await fastify.close()
  }
})
