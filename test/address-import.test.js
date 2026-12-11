'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

async function fixture(t, streetNeighborhood) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kaya-address-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'province-11'));
  const sources = {
    'provinces.jsonl': [{ id: 11, full_official_name: 'BİLECİK' }],
    'province-11/districts.jsonl': [{ id: 1192, province_id: 11, full_official_name: 'MERKEZ' }],
    'province-11/neighborhoods.jsonl': [
      { id: 15683, province_id: 11, district_id: 1192, full_official_name: 'ABADİYE KÖYÜ', name: null },
      { id: 12345, province_id: 11, district_id: 1192, full_official_name: 'İSTASYON MAHALLESİ' }
    ],
    'province-11/streets.jsonl': [
      { id: 12, province_id: 11, district_id: 1192, neighborhood_id: streetNeighborhood, full_official_name: 'ÇINAR (Sokak)' },
      { id: 12, province_id: 11, district_id: 1192, neighborhood_id: 12345, full_official_name: 'ÇINAR (Cadde)' }
    ]
  };
  for (const [filename, rows] of Object.entries(sources)) {
    await fs.writeFile(path.join(root, filename), rows.map(row => JSON.stringify(row)).join('\n'));
  }
  return root;
}

test('import keeps village labels and separately scopes reused street IDs under their neighborhoods', async t => {
  const root = await fixture(t, 15683);
  const { readAddressPlaces } = require('../scripts/import-address-places');
  const rows = [];
  for await (const row of readAddressPlaces(root)) rows.push(row);
  assert.deepEqual(rows, [
    ['p11', null, 'province', 'BİLECİK'],
    ['d11-1192', 'p11', 'district', 'MERKEZ'],
    ['n11-1192-15683', 'd11-1192', 'neighborhood', 'ABADİYE KÖYÜ'],
    ['n11-1192-12345', 'd11-1192', 'neighborhood', 'İSTASYON MAHALLESİ'],
    ['s11-1192-15683-12', 'n11-1192-15683', 'street', 'ÇINAR (Sokak)'],
    ['s11-1192-12345-12', 'n11-1192-12345', 'street', 'ÇINAR (Cadde)']
  ]);
});

test('import rejects a street with no matching neighborhood', async t => {
  const root = await fixture(t, 99999);
  const { readAddressPlaces } = require('../scripts/import-address-places');
  await assert.rejects(async () => {
    for await (const row of readAddressPlaces(root)) assert.ok(row);
  }, /streets\.jsonl:1.*üst adres/);
});
