// Smoke test tegen een draaiende shop op :3000 (zie .github/workflows/ci.yml).
import assert from 'node:assert/strict'

const q = async (query) => {
  const res = await fetch('http://localhost:3000/shop-api', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }),
  })
  const json = await res.json()
  assert.ok(!json.errors, JSON.stringify(json.errors))
  return json.data
}

const { activeChannel } = await q('{ activeChannel { currencyCode pricesIncludeTax defaultLanguageCode } }')
assert.deepEqual(activeChannel, { currencyCode: 'EUR', pricesIncludeTax: true, defaultLanguageCode: 'nl' })

const mutations = (await q('{ __type(name: "Mutation") { fields { name } } }')).__type.fields.map((f) => f.name)
assert.ok(mutations.includes('createStripePaymentIntent'), 'Stripe-plugin niet geladen')
assert.ok(mutations.includes('createMolliePaymentIntent'), 'Mollie-plugin niet geladen')

assert.equal((await fetch('http://localhost:3000/dashboard/')).status, 200, 'dashboard niet bereikbaar')
assert.equal((await fetch('http://localhost:3000/', { redirect: 'manual' })).headers.get('location'), '/dashboard')
console.log('smoke OK')
