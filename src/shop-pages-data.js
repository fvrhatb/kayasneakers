'use strict';

const shopPages = [
  {
    key: 'delivery',
    path: '/kargo-ve-teslimat',
    name: 'Kargo ve Teslimat',
    icon: 'parcel',
    intro: 'Gönderinizin hangi aşamada olduğunu sipariş ayrıntısından takip edebilirsiniz.',
    topics: [
      ['Kargo bilgilerini bulma', 'Siparişiniz kargoya verildiğinde kargo firması ve takip numarası sipariş ayrıntısında görünür.'],
      ['Teslimat durumunu kontrol etme', 'Sipariş ayrıntısından gönderinizin hazırlık, kargoya veriliş ve teslim durumunu görebilirsiniz.']
    ],
    link: ['/siparis-takibi', 'Sipariş takibini aç']
  },
  {
    key: 'returns',
    path: '/iade-ve-degisim',
    name: 'İade ve Değişim',
    icon: 'refresh',
    intro: 'Ödemesi tamamlanan ve teslim edilen siparişlerde ürün satırından iade veya numara değişimi talebi oluşturabilirsiniz.',
    topics: [
      ['Talep oluşturma', 'Sipariş ayrıntısındaki İade ve değişim bölümünü açın. Ürünü, adedi ve talep nedenini seçin. Numara değişiminde aynı model ve renk için istediğiniz yeni numarayı belirtin.'],
      ['Talebin durumunu görme', 'Sipariş ayrıntısındaki İade ve değişim bölümünde talebinizin güncel durumunu görebilirsiniz. Değişim ürünü gönderildiğinde kargo bilgileri aynı bölümde görünür.']
    ],
    link: ['/siparis-takibi', 'Sipariş ayrıntısına ulaş']
  },
  {
    key: 'contact',
    path: '/iletisim',
    name: 'İletişim',
    icon: 'account',
    intro: 'Kaya Sneakers mağaza ve sipariş bilgilerine buradan ulaşabilirsiniz.',
    body: 'Mevcut siparişlerinizin durumunu, gönderi bilgilerini ve uygun iade veya değişim seçeneklerini sipariş ayrıntısında görebilirsiniz.',
    link: ['/siparis-takibi', 'Sipariş takibini aç']
  }
].map(definition => {
  const body = definition.body ?? definition.topics.map(topic => topic.join('\n')).join('\n\n');
  return {...definition, defaults: {
    revision: 0, title: definition.name, intro: definition.intro, body, contact_email: null, contact_phone: null
  }};
});

const contentFields = [
  {name:'title',label:'Sayfa başlığı',max:120,required:true},
  {name:'intro',label:'Kısa açıklama',max:320,hint:'Sayfanın başında ve arama sonuçlarında kullanılır.'},
  {name:'body',label:'Sayfa metni',max:4500,required:true,multiline:true,hint:'Yeni bir paragraf için arada bir satır boş bırakın.'}
];
const contactFields = [
  {name:'contact_email',label:'E-posta adresi',max:254,type:'email'},
  {name:'contact_phone',label:'Telefon numarası',max:32,type:'tel',hint:'Müşterilerin tıklayarak arayabileceği mağaza numarasını girin.'}
];
const columns = 'page_key, revision, title, intro, body, contact_email, contact_phone';

function shopPageFields(definition) {
  return definition.key === 'contact' ? [...contentFields,...contactFields] : contentFields;
}

function contactEmailHref(value) {
  if (typeof value !== 'string' || value.length > 254) return '';
  const match = /^([a-z0-9.!#$%&'*+\/=?^_{}|~-]+)@([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i.exec(value);
  if (!match || match[0] !== value || match[1].length > 64 || match[1].startsWith('.') ||
      match[1].endsWith('.') || match[1].includes('..')) return '';
  return 'mailto:'+encodeURIComponent(match[1])+'@'+match[2];
}

function contactPhoneHref(value) {
  if (typeof value !== 'string' || value.length > 32 || !/^\+?[\d(][\d ().-]*$/.test(value)) return '';
  const digits = value.replace(/\D/g,'');
  if (digits.length < 7 || digits.length > 15) return '';
  return 'tel:'+(value.startsWith('+') ? '+' : '')+digits;
}

function readPageForm(definition,input) {
  const form = input ?? {};
  const revision = typeof form.revision === 'string' && /^(?:0|[1-9]\d{0,9})$/.test(form.revision) ? Number(form.revision) : NaN;
  const errors = {};
  const values = {contact_email:null,contact_phone:null};
  if (!Number.isInteger(revision) || revision >= 0xffffffff) errors.revision = 'Düzenleme bağlantısını yeniden açın.';
  for (const {name,max,required,multiline,type} of shopPageFields(definition)) {
    const raw = form[name];
    const value = typeof raw === 'string' ? raw.replace(/\r\n?/g,'\n').trim() : '';
    values[name] = value || null;
    const invalidChars = multiline ? /[\u0000-\u0008\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
    if ((raw !== undefined && typeof raw !== 'string') || invalidChars.test(value)) errors[name] = 'Geçerli bir metin girin.';
    else if (required && !value) errors[name] = 'Bu alanı doldurun.';
    else if (value.length > max) errors[name] = `En fazla ${max} karakter girin.`;
    else if (value && type === 'email' && !contactEmailHref(value)) errors[name] = 'Geçerli bir e-posta adresi girin.';
    else if (value && type === 'tel' && !contactPhoneHref(value)) errors[name] = 'Geçerli bir telefon numarası girin.';
  }
  return {revision,values,errors};
}

async function readShopPage(pool,definition) {
  const [[row]] = await pool.execute(`SELECT ${columns} FROM shop_pages WHERE page_key = ?`,[definition.key]);
  return row ?? definition.defaults;
}

async function readShopPages(pool) {
  const [rows] = await pool.execute(`SELECT ${columns} FROM shop_pages`);
  const byKey = new Map(rows.map(row => [row.page_key,row]));
  return shopPages.map(definition => [definition,byKey.get(definition.key) ?? definition.defaults]);
}

async function publishShopPage(pool,key,revision,{title,intro,body,contact_email,contact_phone}) {
  const content = [title,intro,body,contact_email,contact_phone];
  if (revision === 0) {
    try {
      await pool.execute(`INSERT INTO shop_pages (${columns}) VALUES (?, 1, ?, ?, ?, ?, ?)`,[key,...content]);
      return true;
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return false;
      throw error;
    }
  }
  const [updated] = await pool.execute(`UPDATE shop_pages SET title = ?, intro = ?, body = ?, contact_email = ?,
    contact_phone = ?, revision = revision + 1 WHERE page_key = ? AND revision = ?`,[...content,key,revision]);
  return updated.affectedRows === 1;
}

module.exports = { shopPages, shopPageFields, readPageForm, readShopPage, readShopPages, publishShopPage, contactEmailHref, contactPhoneHref };
