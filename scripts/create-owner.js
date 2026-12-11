'use strict';

const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { accountDetails, hashPassword } = require('../src/auth-password');
const { loadConfig } = require('../src/config');
const { createPool } = require('../src/db');

class SetupError extends Error {}

async function promptOwner() {
  if (!process.stdin.isTTY || !process.stderr.isTTY || process.argv.length !== 2) {
    throw new SetupError('Kurulumu özel bir etkileşimli terminalde, komut satırı parametresi kullanmadan çalıştırın.');
  }
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) process.stderr.write(chunk, encoding);
      callback();
    }
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const stop = () => controller.abort();
  terminal.on('SIGINT', stop);
  terminal.on('close', stop);
  const ask = prompt => terminal.question(prompt, { signal: controller.signal });
  async function secret(label) {
    process.stderr.write(label);
    hidden = true;
    try {
      return await ask('');
    } finally {
      hidden = false;
      process.stderr.write('\n');
    }
  }
  try {
    const name = await ask('Mağaza sahibinin adı soyadı: ');
    const email = await ask('Mağaza sahibinin e-posta adresi: ');
    const password = await secret('Parola (12–128 karakter, ekranda görünmez): ');
    const repeat = await secret('Parolayı tekrar girin: ');
    if (password !== repeat) throw new SetupError('Parolalar eşleşmedi.');
    const owner = accountDetails({ name, email, password });
    if (!owner) throw new SetupError('Ad soyad, e-posta adresi veya parola geçersiz.');
    return owner;
  } finally {
    terminal.close();
  }
}

async function createFirstOwner(pool, details) {
  const passwordHash = await hashPassword(details.password);
  const connection = await pool.getConnection();
  try {
    const [[{ acquired }]] = await connection.execute(
      "SELECT GET_LOCK(SHA2(CONCAT('kaya-owner:', DATABASE()), 256), 5) AS acquired");
    if (Number(acquired) !== 1) throw new SetupError('Kurulum kilidi alınamadı. Biraz sonra yeniden deneyin.');
    const [owners] = await connection.execute("SELECT id FROM users WHERE role = 'owner' LIMIT 1");
    if (owners.length) throw new SetupError('Mağazanın zaten bir sahibi var.');
    await connection.execute("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'owner')",
      [details.email, details.name, passwordHash]);
  } finally {
    // Closing this dedicated connection releases its named lock, including on error.
    connection.destroy();
  }
}

async function main() {
  const details = await promptOwner();
  const pool = createPool(loadConfig());
  try {
    await createFirstOwner(pool, details);
    process.stderr.write('Mağaza sahibi oluşturuldu. /hesabim sayfasından giriş yapabilirsiniz.\n');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    const message = error instanceof SetupError ? error.message :
      error.code === 'ER_DUP_ENTRY' ? 'E-posta adresi zaten kullanımda.' :
      error.name === 'AbortError' ? 'Kurulum iptal edildi.' :
      'Kurulum tamamlanamadı. Veritabanı bağlantısını, şemayı ve erişim yetkilerini kontrol edin.';
    process.stderr.write(message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { createFirstOwner };
