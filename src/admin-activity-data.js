'use strict';

const pageSize = 30;
const epochBoundary = "COALESCE(FROM_UNIXTIME(?),TIMESTAMP('9999-12-31 23:59:59'))";
const changes = `SELECT a.id AS activity_id,a.kind,a.actor_name,a.subject_id,a.subject_label,a.subject_reference,
  NULL AS subject_detail,a.before_value,a.after_value,NULL AS reason,a.created_at AS activity_time
  FROM management_activity a`;
const stock = `SELECT m.id AS activity_id,'stock' AS kind,COALESCE(m.actor_name,u.name) AS actor_name,
  p.id AS subject_id,COALESCE(m.product_name,p.name) AS subject_label,COALESCE(m.sku,v.sku) AS subject_reference,
  CONCAT_WS(' · ',COALESCE(m.color,v.color),COALESCE(m.size_label,v.size_label),o.reference) AS subject_detail,
  CAST(m.stock_before AS CHAR) AS before_value,CAST(m.stock_after AS CHAR) AS after_value,m.reason,m.created_at AS activity_time
  FROM stock_movements m JOIN variants v ON v.id=m.variant_id JOIN products p ON p.id=v.product_id
  LEFT JOIN users u ON u.id=m.user_id LEFT JOIN return_requests r ON r.id=m.return_request_id
  LEFT JOIN order_items i ON i.id=r.order_item_id LEFT JOIN orders o ON o.id=COALESCE(m.order_id,i.order_id)`;

async function recordManagementActivity(db,{kind,actorId=null,subjectId,subjectLabel,subjectReference,before,after}) {
  await db.execute(`INSERT INTO management_activity
    (kind,actor_id,actor_name,subject_id,subject_label,subject_reference,before_value,after_value)
    VALUES (?,?,(SELECT name FROM users WHERE id=?),?,?,?,?,?)`,
  [kind,actorId,actorId,subjectId,subjectLabel,subjectReference,before,after]);
}

async function readLatestCatalogClear(pool) {
  const [[event]]=await pool.execute(`SELECT actor_name,UNIX_TIMESTAMP(created_at) AS created_epoch
    FROM management_activity WHERE kind='cache_clear' ORDER BY created_at DESC,id DESC LIMIT 1`);
  return event ?? null;
}

async function readManagementActivity(pool,{q,kind,page,startEpoch,endEpoch,includeStaff=false}) {
  const params=[];
  const source=(select,createdAt,conditions=[])=>{
    if (startEpoch!=null) {
      conditions.push(`${createdAt}>=${epochBoundary}`);
      params.push(startEpoch);
    }
    if (endEpoch!=null) {
      conditions.push(`${createdAt}<${epochBoundary}`);
      params.push(endEpoch);
    }
    return select+(conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '');
  };
  const scopes=[];
  const kindConditions = {price:"a.kind='price'",order:"a.kind IN ('fulfillment','payment')",cache:"a.kind='cache_clear'",staff:"a.kind='staff_role'"};
  if (kind!=='stock') {
    const conditions = kindConditions[kind] ? [kindConditions[kind]] : [];
    if (!includeStaff) conditions.push("a.kind<>'staff_role'");
    scopes.push(source(changes,'a.created_at',conditions));
  }
  if (kind==='all' || kind==='stock') scopes.push(source(stock,'m.created_at'));
  const like = `%${q.replace(/[!%_]/g,'!$&')}%`;
  const filter = q ? `WHERE COALESCE(activity.actor_name,'Sistem') LIKE ? ESCAPE '!'
    OR activity.subject_label LIKE ? ESCAPE '!' OR activity.subject_reference LIKE ? ESCAPE '!'
    OR activity.subject_detail LIKE ? ESCAPE '!'
    OR (activity.kind='price' AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id=activity.subject_id AND v.sku LIKE ? ESCAPE '!'))` : '';
  const offset = (page-1)*pageSize;
  if (q) params.push(like,like,like,like,like);
  const [rows]=await pool.execute(`SELECT activity.*,UNIX_TIMESTAMP(activity_time) AS created_epoch FROM (${scopes.join(' UNION ALL ')}) AS activity
    ${filter} ORDER BY activity_time DESC,kind,activity_id DESC LIMIT ${pageSize+1} OFFSET ${offset}`,
  params);
  return {rows:rows.slice(0,pageSize),more:rows.length>pageSize};
}

module.exports = {recordManagementActivity,readManagementActivity,readLatestCatalogClear};
