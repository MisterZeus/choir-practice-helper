const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')

// WCAG 2.5.3 (Label in Name): a button that shows words is named by them, so voice control users can say what
// they see ("click SATB").
test('buttons with visible words have accessible names that start with them', () => {
    const buttons = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
    const checked = buttons.filter(([, attributes, content]) => {
        const text = content.replace(/<[^>]*>/g, '').trim()
        const label = /aria-label="([^"]*)"/.exec(attributes)
        if (!label || !/[A-Za-z]/.test(text)) {
            return false
        }
        assert.ok(label[1].startsWith(text), `aria-label "${label[1]}" does not start with the visible text "${text}"`)
        return true
    })
    assert.ok(checked.length >= 2)
})
