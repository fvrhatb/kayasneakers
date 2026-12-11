'use strict';

const { isIP } = require('node:net');
const { domainToASCII } = require('node:url');
const nodemailer = require('nodemailer');

const loopback = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const hostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const mailbox = /^([\p{L}\p{N}\p{M}!#$%&'*+/=?^_`{|}~-]+(?:\.[\p{L}\p{N}\p{M}!#$%&'*+/=?^_`{|}~-]+)*)@([\p{L}\p{N}\p{M}.-]+)$/u;

function orderMailAddress(value) {
  const match = typeof value === 'string' && mailbox.exec(value);
  if (!match || value.trim() !== value || Buffer.byteLength(match[1]) > 64) return '';
  const domain = domainToASCII(match[2]);
  if (!domain.includes('.') || !hostname.test(domain)) return '';
  const result = `${match[1]}@${domain}`;
  return Buffer.byteLength(result) <= 254 ? result : '';
}

function required(env, key, { secret = false } = {}) {
  const value = env[key];
  if (!value?.trim() || /[\x00-\x1f\x7f]/.test(value)) throw new Error(key + ' geçersiz veya eksik.');
  return secret ? value : value.trim();
}

function loadMailConfig(env, { production, siteUrl, dbHost }) {
  const mode = env.MAIL_MODE?.trim() || 'disabled';
  if (mode === 'disabled') return { mode };
  if (mode === 'preview' || mode === 'local-smtp') {
    if (production || !loopback.has(new URL(siteUrl).hostname) || !loopback.has(dbHost)) {
      throw new Error('MAIL_MODE=' + mode + ' yalnızca yerel site ve yerel veritabanıyla kullanılabilir.');
    }
    if (mode === 'preview') return { mode };
  }
  if (mode !== 'smtp' && mode !== 'local-smtp') throw new Error('MAIL_MODE geçersiz.');

  const testTo = mode === 'local-smtp' ? orderMailAddress(env.MAIL_LOCAL_TO?.trim()) : undefined;
  if (mode === 'local-smtp' && !testTo) throw new Error('MAIL_LOCAL_TO için tek bir test adresi girin.');

  const from = orderMailAddress(env.MAIL_FROM?.trim());
  if (!from) throw new Error('MAIL_FROM tek bir e-posta adresi olmalı.');
  const host = required(env, 'MAIL_SMTP_HOST');
  if (host.length > 253 || !hostname.test(host) || isIP(host)) {
    throw new Error('MAIL_SMTP_HOST SMTP sertifikasıyla eşleşen sunucu adı olmalı.');
  }
  const configuredPort = env.MAIL_SMTP_PORT?.trim() || '587';
  const port = Number(configuredPort);
  if (!/^\d{1,5}$/.test(configuredPort) || port < 1 || port > 65535) {
    throw new Error('MAIL_SMTP_PORT geçersiz.');
  }
  const user = required(env, 'MAIL_SMTP_USER');
  const pass = required(env, 'MAIL_SMTP_PASS', { secret: true });

  return { mode, from, testTo, smtp: { host, port, secure: port === 465, requireTLS: port !== 465, forceAuth: true,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' }, auth: { user, pass },
    connectionTimeout: 8000, greetingTimeout: 5000, socketTimeout: 10000, dnsTimeout: 4000,
    logger: false, debug: false, maxRecipients: 1, disableFileAccess: true, disableUrlAccess: true } };
}

function rejectedRecipient() {
  const error = new Error('SMTP alıcıyı kabul etmedi.');
  error.code = 'SMTP_RECIPIENT_REJECTED';
  return error;
}

function createOrderMailTransport(mailConfig) {
  if (mailConfig?.mode !== 'smtp' && mailConfig?.mode !== 'local-smtp') return null;
  const { from, smtp, mode, testTo } = mailConfig;
  const transport = nodemailer.createTransport(smtp);
  return {
    async send({ to, subject, text, html, messageId }) {
      const recipient = orderMailAddress(to);
      if (!recipient) throw rejectedRecipient();
      if (mode==='local-smtp' && recipient.toLowerCase()!==testTo?.toLowerCase()) throw rejectedRecipient();
      const result = await transport.sendMail({ from: { name: 'Kaya Sneakers', address: from },
        to: { address: recipient }, envelope: { from, to: [recipient] }, subject, text, html, messageId });
      if (result.accepted?.length !== 1 || result.accepted[0] !== recipient || result.rejected?.length) {
        throw rejectedRecipient();
      }
    },
    close() { transport.close(); }
  };
}

module.exports = { loadMailConfig, createOrderMailTransport, orderMailAddress };
