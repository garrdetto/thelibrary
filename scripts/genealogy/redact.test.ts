import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasContact, redactContact, redactFullDates, redactJson, REDACTED } from '../../src/lib/genealogy/redact'
import { CONTACT_CASES, KEEP_TEXT } from './fixtures/contact-adversarial'

test('the adversarial fixture covers at least 60 address and contact formats', () => {
  assert.ok(CONTACT_CASES.length >= 60, String(CONTACT_CASES.length))
  assert.ok(new Set(CONTACT_CASES.map(item => item.kind)).size >= 10)
})

test('every address and contact format is removed, alone and inside obituary text', () => {
  for (const { secret, kind } of CONTACT_CASES) {
    for (const text of [secret, `Survived by Jane, who lives at ${secret}, and two sons.`, `${secret}.`, `Services: ${secret}; visitation follows.`]) {
      const out = redactContact(text)
      assert.ok(!out.includes(secret), `${kind}: "${secret}" survived in "${out}"`)
      assert.ok(out.includes(REDACTED), `${kind}: nothing marked in "${out}"`)
      assert.equal(hasContact(out), false, `${kind}: "${out}" still looks like contact data`)
    }
  }
})

test('ordinary genealogy text is left alone', () => {
  for (const text of KEEP_TEXT) assert.equal(redactContact(text), text)
})

test('full dates are cut to the year for living people', () => {
  assert.equal(redactFullDates('born March 3, 1985 in Madison'), 'born 1985 in Madison')
  assert.equal(redactFullDates('b. 3 March 1985'), 'b. 1985')
  assert.equal(redactFullDates('1985-03-03'), '1985')
  assert.equal(redactFullDates('3/3/1985'), '1985')
  assert.equal(redactFullDates('born 1985'), 'born 1985')
})

test('raw JSON keeps links, keys and dates but loses contact data', () => {
  const out = redactJson({ Name: 'Lincoln-7', BirthDate: '1809-02-12', url: 'https://www.loc.gov/item/x/', text: 'Mrs. Doe of 12 Elm Street, phone 608-555-0142', zip: '53703', list: ['ok text', 'jane@example.com'] })
  assert.equal(out.Name, 'Lincoln-7')
  assert.equal(out.BirthDate, '1809-02-12')
  assert.equal(out.url, 'https://www.loc.gov/item/x/')
  assert.ok(!out.text.includes('12 Elm') && !out.text.includes('555'))
  assert.equal(out.zip, REDACTED)
  assert.equal(out.list[1], REDACTED)
})

test('redaction stays linear on long unbroken runs (OCR dot leaders, digit strings)', () => {
  for (const text of ['x'.repeat(200_000), '1'.repeat(200_000), 'a.'.repeat(100_000), '1-'.repeat(100_000), 'A '.repeat(100_000)]) {
    const started = performance.now()
    redactContact(text)
    assert.ok(performance.now() - started < 1_500, `${text.slice(0, 4)}… took too long`)
  }
  assert.equal(redactContact('write to jane.doe@example.co.uk today'), 'write to [removed] today')
  assert.equal(redactContact('jane (at) example (dot) com'), '[removed]')
})
