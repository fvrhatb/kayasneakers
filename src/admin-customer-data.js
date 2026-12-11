'use strict';

const { emailVerified } = require('./email-verification');
const { transaction } = require('./cart-service');
const { hasManagementAccess } = require('./roles');

const listPageSize = 20;
const historyPageSize = 10;
const customerColumns = `u.id,u.name,u.email,UNIX_TIMESTAMP(u.created_at) AS created_epoch,
  ${emailVerified} AS email_verified`;
const noteColumns=`CAST(n.id AS CHAR) AS id,n.body,n.version,n.pinned_at,u.name AS author_name,UNIX_TIMESTAMP(n.created_at) AS created_epoch`;

function pageNumber(value) {
  if (typeof value === 'string' && /^[1-9]\d{0,4}$/.test(value)) value = Number(value);
  return Number.isInteger(value) && value >= 1 && value <= 10000 ? value : 1;
}

function customerFilters(query = {}) {
  return { q: typeof query.q === 'string' ? query.q.trim().slice(0, 254).trimEnd() : '', page: pageNumber(query.sayfa) };
}

function customerDetailPages(query = {}) {
  return { orders: pageNumber(query.siparis), returns: pageNumber(query.iade), notes: pageNumber(query.notlar) };
}

function pagination(page, size) {
  return `LIMIT ${size + 1} OFFSET ${(pageNumber(page) - 1) * size}`;
}

async function readAdminCustomers(pool, { q, page }) {
  const search = q ? `AND (u.name LIKE ? ESCAPE '!' OR u.email COLLATE utf8mb4_unicode_ci LIKE ? ESCAPE '!')` : '';
  const pattern = q ? `%${q.replace(/[!%_]/g, '!$&')}%` : '';
  const [rows] = await pool.execute(`SELECT ${customerColumns} FROM users u WHERE u.role='customer'
    ${search} ORDER BY u.id DESC ${pagination(page, listPageSize)}`, q ? [pattern, pattern] : []);
  return { rows: rows.slice(0, listPageSize), more: rows.length > listPageSize };
}

async function readAdminCustomer(pool, id, pages) {
  const [[customer]] = await pool.execute(`SELECT ${customerColumns} FROM users u WHERE u.id=? AND u.role='customer'`, [id]);
  if (!customer) return null;

  const [[orders], [returns], [notes]] = await Promise.all([
    pool.execute(`SELECT o.reference,o.payment_status,o.fulfillment_status,o.total,o.currency,
      UNIX_TIMESTAMP(o.created_at) AS created_epoch FROM orders o WHERE o.user_id=?
      ORDER BY o.id DESC ${pagination(pages.orders, historyPageSize)}`, [id]),
    pool.execute(`SELECT r.id,o.reference AS order_reference,r.kind,r.status,i.product_name,r.quantity,
      UNIX_TIMESTAMP(r.created_at) AS created_epoch FROM return_requests r JOIN order_items i ON i.id=r.order_item_id
      JOIN orders o ON o.id=i.order_id WHERE o.user_id=?
      ORDER BY r.id DESC ${pagination(pages.returns, historyPageSize)}`, [id]),
    pool.execute(`SELECT ${noteColumns}
      FROM customer_notes n LEFT JOIN users u ON u.id=n.author_id WHERE n.customer_id=? AND n.deleted_at IS NULL
      ORDER BY n.pinned_at DESC,n.id DESC ${pagination(pages.notes, historyPageSize)}`, [id])
  ]);
  return {
    customer, orders: orders.slice(0, historyPageSize), returns: returns.slice(0, historyPageSize), notes: notes.slice(0, historyPageSize),
    more: { orders: orders.length > historyPageSize, returns: returns.length > historyPageSize, notes: notes.length > historyPageSize }
  };
}

function withCustomerNoteRoles(pool,{customerId,actorId},action) {
  return transaction(pool, async db => {
    const [users] = await db.execute('SELECT id,role FROM users WHERE id IN (?,?) ORDER BY id FOR UPDATE', [customerId, actorId]);
    if (!users.some(user => user.id === customerId && user.role === 'customer') ||
        !users.some(user => user.id === actorId && hasManagementAccess(user.role))) return 'missing';

    return action(db);
  });
}

function addCustomerNote(pool,{customerId,actorId,note,requestKey}) {
  return withCustomerNoteRoles(pool,{customerId,actorId},async db=>{
    const [[existing]]=await db.execute('SELECT author_id,body,deleted_at FROM customer_notes WHERE customer_id=? AND request_key=?',
      [customerId,requestKey]);
    if (existing) return !existing.deleted_at && existing.author_id===actorId && existing.body===note ? 'saved' : 'conflict';
    await db.execute('INSERT INTO customer_notes(customer_id,author_id,body,request_key) VALUES (?,?,?,?)',
      [customerId,actorId,note,requestKey]);
    return 'saved';
  });
}

async function readCustomerNote(pool,customerId,noteId) {
  const [[note]]=await pool.execute(`SELECT ${noteColumns} FROM customer_notes n LEFT JOIN users u ON u.id=n.author_id
    WHERE n.customer_id=? AND n.id=CAST(? AS UNSIGNED) AND n.deleted_at IS NULL`,[customerId,noteId]);
  return note;
}

function changeCustomerNote(pool,{customerId,actorId,noteId,version,body,pinned}) {
  const match='customer_id=? AND id=CAST(? AS UNSIGNED) AND deleted_at IS NULL';
  return withCustomerNoteRoles(pool,{customerId,actorId},async db=>{
    const [[note]]=await db.execute(`SELECT version,pinned_at FROM customer_notes WHERE ${match} FOR UPDATE`,[customerId,noteId]);
    if (!note) return 'missing';
    if (pinned!==undefined && Boolean(note.pinned_at)===pinned) return 'unchanged';
    if (note.version!==version) return 'stale';
    if (pinned!==undefined) {
      await db.execute(`UPDATE customer_notes SET pinned_at=IF(?,UTC_TIMESTAMP(6),NULL),version=version+1 WHERE ${match}`,
        [pinned,customerId,noteId]);
    } else if (body===null) {
      // Keep only the form key and deletion marker so a retried creation cannot restore a removed note.
      await db.execute(`UPDATE customer_notes SET body='',author_id=NULL,deleted_at=UTC_TIMESTAMP(6),pinned_at=NULL,version=version+1 WHERE ${match}`,
        [customerId,noteId]);
    } else {
      await db.execute(`UPDATE customer_notes SET body=?,version=version+1 WHERE ${match}`,[body,customerId,noteId]);
    }
    return 'changed';
  });
}

module.exports = { customerFilters,customerDetailPages,readAdminCustomers,readAdminCustomer,addCustomerNote,readCustomerNote,changeCustomerNote };
