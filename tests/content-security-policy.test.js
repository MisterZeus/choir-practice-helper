const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

test('allows the GoatCounter script using its integrity hash', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
    const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
    const script = html.match(/<script\b[^>]*src="https:\/\/gc\.zgo\.at\/count\.js"[^>]*>/i)
    assert.ok(policy, 'Content Security Policy is missing')
    assert.ok(script, 'GoatCounter script is missing')

    const integrity = script[0].match(/\bintegrity="([^"]+)"/i)
    const scriptSrc = policy[1].split(';').map((directive) => directive.trim())
        .find((directive) => directive.startsWith('script-src '))
    assert.ok(integrity, 'GoatCounter integrity hash is missing')
    assert.ok(scriptSrc, 'script-src directive is missing')
    assert.ok(scriptSrc.split(/\s+/).includes(`'${integrity[1]}'`))
})
