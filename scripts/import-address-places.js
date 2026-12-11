'use strict';

const { randomBytes } = require('node:crypto');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const mysql = require('mysql2/promise');
const { loadConfig } = require('../src/config');

const sourceCounts = { province: 81, district: 973, neighborhood: 73398, street: 1276922 };
const batchSize = 500;

class ImportError extends Error {}

async function* readJsonLines(filename) {
  const input = createReadStream(filename, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const source = path.join(path.basename(path.dirname(filename)), path.basename(filename));
  let lineNumber = 0;
  try {
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      const location = source + ':' + lineNumber;
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        throw new ImportError(location + ' geçersiz JSON.');
      }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new ImportError(location + ' geçersiz adres kaydı.');
      }
      yield { row, location };
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

function place(row, location, id, parentId, level) {
  const label = row.full_official_name ?? row.name;
  const name = typeof label === 'string' ? label.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
  if (!Number.isSafeInteger(row.id) || row.id < 1 || !name || [...name].length > 180 ||
      name.includes('\uFFFD') || !/^[pdnsb][0-9][a-z0-9-]{0,62}$/.test(id)) {
    throw new ImportError(location + ' geçersiz adres kimliği veya adı.');
  }
  return [id, parentId, level, name];
}

async function* readAddressPlaces(root) {
  for await (const { row: province, location } of readJsonLines(path.join(root, 'provinces.jsonl'))) {
    const provinceId = province.id;
    const provinceKey = 'p' + provinceId;
    yield place(province, location, provinceKey, null, 'province');

    const directory = path.join(root, 'province-' + provinceId);
    const districts = new Set();
    const neighborhoods = new Set();
    for await (const { row, location } of readJsonLines(path.join(directory, 'districts.jsonl'))) {
      if (row.province_id !== provinceId) throw new ImportError(location + ' üst adres bulunamadı.');
      const districtKey = 'd' + provinceId + '-' + row.id;
      yield place(row, location, districtKey, provinceKey, 'district');
      districts.add(row.id);
    }
    for await (const { row, location } of readJsonLines(path.join(directory, 'neighborhoods.jsonl'))) {
      if (row.province_id !== provinceId || !districts.has(row.district_id)) {
        throw new ImportError(location + ' üst adres bulunamadı.');
      }
      const districtPath = provinceId + '-' + row.district_id;
      const neighborhoodPath = districtPath + '-' + row.id;
      yield place(row, location, 'n' + neighborhoodPath, 'd' + districtPath, 'neighborhood');
      neighborhoods.add(neighborhoodPath);
    }
    for await (const { row, location } of readJsonLines(path.join(directory, 'streets.jsonl'))) {
      const neighborhoodPath = provinceId + '-' + row.district_id + '-' + row.neighborhood_id;
      if (row.province_id !== provinceId || !neighborhoods.has(neighborhoodPath)) {
        throw new ImportError(location + ' üst adres bulunamadı.');
      }
      yield place(row, location, 's' + neighborhoodPath + '-' + row.id, 'n' + neighborhoodPath, 'street');
    }
  }
}

async function insertBatch(connection, table, rows) {
  const placeholders = rows.map(() => '(?, ?, ?, ?)').join(', ');
  await connection.execute('INSERT INTO ' + table + ' (id, parent_id, level, name) VALUES ' + placeholders, rows.flat());
}

async function importAddressPlaces(connection, root) {
  const [[{ acquired }]] = await connection.execute(
    "SELECT GET_LOCK(SHA2(CONCAT('kaya-address-places:', DATABASE()), 256), 5) AS acquired");
  if (Number(acquired) !== 1) throw new ImportError('Adres aktarımı zaten çalışıyor. Biraz sonra yeniden deneyin.');

  const suffix = randomBytes(6).toString('hex');
  const stage = 'address_places_import_' + suffix;
  const previous = 'address_places_previous_' + suffix;
  let stageCreated = false;
  try {
    await connection.query('CREATE TABLE ?? LIKE address_places', [stage]);
    stageCreated = true;

    const counts = { province: 0, district: 0, neighborhood: 0, street: 0, door: 0 };
    let batch = [];
    for await (const row of readAddressPlaces(root)) {
      counts[row[2]]++;
      batch.push(row);
      if (batch.length === batchSize) {
        await insertBatch(connection, stage, batch);
        batch = [];
      }
    }
    if (batch.length) await insertBatch(connection, stage, batch);
    for (const [level, expected] of Object.entries(sourceCounts)) {
      if (counts[level] !== expected) {
        throw new ImportError(level + ' kayıt sayısı beklenen kaynakla eşleşmiyor (' + counts[level] + '/' + expected + ').');
      }
    }

    const [[doorCount]] = await connection.execute("SELECT COUNT(*) AS total FROM address_places WHERE level = 'door'");
    const [doors] = await connection.query(
      "INSERT INTO ?? (id, parent_id, level, name) " +
      "SELECT door.id, door.parent_id, door.level, door.name FROM address_places AS door " +
      "JOIN ?? AS street ON street.id = door.parent_id AND street.level = 'street' WHERE door.level = 'door'",
      [stage, stage]);
    if (doors.affectedRows !== Number(doorCount.total)) {
      throw new ImportError('Mevcut kapı numaralarının bir bölümü yeni cadde/sokak verisiyle eşleşmiyor.');
    }
    counts.door = doors.affectedRows;

    await connection.query('RENAME TABLE address_places TO ??, ?? TO address_places', [previous, stage]);
    stageCreated = false;
    try {
      await connection.query('DROP TABLE ??', [previous]);
    } catch {
      process.stderr.write('Yeni adres verisi etkin. Önceki adres tablosu hâlâ duruyor: ' + previous + '\n');
    }
    return counts;
  } finally {
    if (stageCreated) {
      await connection.query('DROP TABLE IF EXISTS ??', [stage]).catch(() => {
        process.stderr.write('Geçici adres tablosu kaldırılamadı: ' + stage + '\n');
      });
    }
  }
}

async function main() {
  const [root, ...unused] = process.argv.slice(2);
  if (!root || unused.length) throw new ImportError('Kullanım: npm run addresses:import -- /tam/yol/data/jsonl');
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    throw new ImportError(error.message);
  }
  const connection = await mysql.createConnection(config.db);
  try {
    const counts = await importAddressPlaces(connection, path.resolve(root));
    process.stdout.write(JSON.stringify(counts) + '\n');
  } finally {
    // Closing the dedicated connection releases the import lock.
    await connection.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    const message = error instanceof ImportError ? error.message :
      error.code === 'ENOENT' ? 'Adres veri dosyası bulunamadı. Açılmış arşivin data/jsonl yolunu kontrol edin.' :
      'Adres aktarımı tamamlanamadı. Veritabanı bağlantısını, 009_address_book sürümünü ve erişim yetkilerini kontrol edin' +
        (typeof error.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? ' (' + error.code + ').' : '.');
    process.stderr.write(message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { readAddressPlaces };
