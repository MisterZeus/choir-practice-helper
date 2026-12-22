const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

test('allows the GoatCounter script by host and pins it with an integrity hash', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
    const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
    const script = html.match(/<script\b[^>]*src="https:\/\/gc\.zgo\.at\/count[^"]*\.js"[^>]*>/i)
    assert.ok(policy, 'Content Security Policy is missing')
    assert.ok(script, 'GoatCounter script is missing')

    assert.match(script[0], /\bintegrity="sha(256|384|512)-[^"]+"/i, 'GoatCounter integrity hash is missing')
    assert.match(script[0], /\bcrossorigin="anonymous"/i, 'GoatCounter script needs crossorigin="anonymous" for SRI')

    const scriptSrc = policy[1].split(';').map((directive) => directive.trim())
        .find((directive) => directive.startsWith('script-src '))
    assert.ok(scriptSrc, 'script-src directive is missing')
    assert.ok(scriptSrc.split(/\s+/).includes('https://gc.zgo.at'), 'script-src does not allow https://gc.zgo.at')
})

test('sends policy violation reports to an address the policy allows', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')
    const policy = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
    const settings = html.match(/<script type="text\/json" id="csp-report-uri">([\s\S]*?)<\/script>\s*<script src="csp-report\.js"><\/script>/)
    assert.ok(settings, 'the report settings must be followed by csp-report.js')

    const { reportUri } = JSON.parse(settings[1])
    const connectSrc = policy[1].split(';').map((directive) => directive.trim())
        .find((directive) => directive.startsWith('connect-src '))
    assert.ok(connectSrc.split(/\s+/).includes(new URL(reportUri).origin), 'connect-src does not allow the report address')
})
