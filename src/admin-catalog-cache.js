'use strict';

const express = require('express');
const {requireManagementAccess} = require('./auth');
const {managementLayout} = require('./admin-overview');
const {catalogChanged,readCatalogRevision} = require('./catalog-cache');
const {transaction} = require('./cart-service');
const {activityTime} = require('./admin-activity');
const {recordManagementActivity,readLatestCatalogClear} = require('./admin-activity-data');
const {escapeHtml:e,icon} = require('./view');

const path = '/yonetim/onbellek';
const clearFailed = 'Katalog önbelleği temizlenemedi. Biraz sonra tekrar deneyin.';
const connections = {ready:'Bağlı',limited:'Bağlı, önbellek erişimi yok',offline:'Bağlantı yok',disabled:'Yapılandırılmadı'};
const number = new Intl.NumberFormat('tr-TR');
const compactNumber = new Intl.NumberFormat('tr-TR',{notation:'compact',maximumFractionDigits:1});
const percent = new Intl.NumberFormat('tr-TR',{style:'percent',maximumFractionDigits:1});
const shortDate = new Intl.DateTimeFormat('tr-TR',{day:'2-digit',month:'2-digit',timeZone:'Europe/Istanbul'});
const shortTime = new Intl.DateTimeFormat('tr-TR',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Istanbul'});
const ranges = {'24h':'Son 24 saat','7d':'Son 7 gün'};
const layers = {local:'Yerel bellek',redis:'Redis'};
const chartHeight = 160;

function hitRate(hit,miss) {
  const total = hit+miss;
  return total ? percent.format(Number(hit)/Number(total)) : '—';
}

function statisticsRow(label,{hit,miss}) {
  return `<tr><th scope="row">${label}</th><td>${number.format(hit)}</td><td>${number.format(miss)}</td>
    <td>${hitRate(hit,miss)}</td></tr>`;
}

function chartBar(value,ceiling,x,attributes) {
  if (!value) return '';
  const height = Math.max(1,Number(value*BigInt(chartHeight)/ceiling));
  return `<rect x="${x}" y="${chartHeight-height}" width="7" height="${height}" ${attributes}/>`;
}

function historyChart(layer,bins,{hit,miss},hourly) {
  const label = layers[layer];
  const id = 'catalog-cache-chart-'+layer;
  const points = bins.map(bin=>bin[layer]);
  const peak = points.reduce((max,{hit,miss})=>{
    const top = hit>miss ? hit : miss;
    return top>max ? top : max;
  },1n);
  const step = (peak+3n)/4n;
  const levels = [4n,3n,2n,1n,0n].map(level=>level*step);
  const width = bins.length*20;
  const markers = bins.map(({startEpoch},i)=>{
    if (hourly && i%6!==3) return '<li></li>';
    const date = new Date(startEpoch*1000);
    return `<li><time datetime="${date.toISOString()}">${shortDate.format(date)}${hourly ? `<span>${shortTime.format(date)}</span>` : ''}</time></li>`;
  }).join('');

  return `<section class="catalog-cache-history-card is-${layer}" aria-labelledby="${id}-heading">
    <h3 id="${id}-heading">${label}</h3>
    <dl class="catalog-cache-history-totals">
      <div><dt><span class="catalog-cache-swatch is-hit" aria-hidden="true"></span>Hit</dt><dd>${number.format(hit)}</dd></div>
      <div><dt><span class="catalog-cache-swatch is-miss" aria-hidden="true"></span>Miss</dt><dd>${number.format(miss)}</dd></div>
      <div><dt>Hit oranı</dt><dd>${hitRate(hit,miss)}</dd></div>
    </dl>
    <div class="catalog-cache-chart" aria-hidden="true">
      <ol class="catalog-cache-chart-amounts">${levels.map(value=>`<li>${compactNumber.format(value)}</li>`).join('')}</ol>
      <svg class="catalog-cache-chart-plot" viewBox="0 0 ${width} ${chartHeight}" preserveAspectRatio="none" focusable="false">
        <defs><pattern id="${id}-miss" width="4" height="4" patternUnits="userSpaceOnUse">
          <rect class="catalog-cache-miss-bg" width="4" height="4"/>
          <path class="catalog-cache-miss-hatch" d="M-1 1L1 -1M0 4L4 0M3 5L5 3"/>
        </pattern></defs>
        <path class="catalog-cache-chart-lines" vector-effect="non-scaling-stroke" d="${[.75,40,80,120,159.25].map(y=>`M0 ${y}H${width}`).join(' ')}"/>
        ${points.map((point,i)=>chartBar(point.hit,levels[0],i*20+2,'class="catalog-cache-hit-bar"')+
          chartBar(point.miss,levels[0],i*20+11,`fill="url(#${id}-miss)"`)).join('')}
      </svg>
      <ol class="catalog-cache-chart-times ${hourly?'is-hourly':'is-daily'}">${markers}</ol>
    </div>
    <details class="catalog-cache-history-values">
      <summary>${label} için ${hourly?'saatlik':'günlük'} değerler</summary>
      <table class="catalog-cache-stats catalog-cache-bin-values" aria-labelledby="${id}-heading">
        <thead><tr><th scope="col">İstanbul saati</th><th scope="col">Hit</th><th scope="col">Miss</th></tr></thead>
        <tbody>${bins.map(bin=>`<tr><th scope="row">${activityTime(bin.startEpoch)} – ${activityTime(bin.endEpoch)}</th><td>${number.format(bin[layer].hit)}</td><td>${number.format(bin[layer].miss)}</td></tr>`).join('')}</tbody>
      </table>
    </details>
  </section>`;
}

function statisticsHistory(history,range) {
  if (!history) return '<p class="management-empty" role="alert">Önbellek geçmişi şu anda okunamıyor.</p>';
  const {bins,totals} = history;
  const hourly = range==='24h';
  const hasActivity = Object.values(totals).some(({hit,miss})=>hit+miss>0n);
  return `<p class="catalog-cache-period">
    ${activityTime(bins[0].startEpoch)} <span>–</span> ${activityTime(bins.at(-1).endEpoch)}
    <span class="catalog-cache-period-zone">İstanbul saati · ${hourly?'Saatlik':'Günlük'} aralıklar</span>
  </p>
  ${hasActivity ? '' : '<p class="catalog-cache-history-empty">Bu dönemde kaydedilmiş okuma yok. Katalog okumaları kaydedildikçe grafikler güncellenir.</p>'}
  <div class="catalog-cache-history-grid">
    ${Object.keys(layers).map(layer=>historyChart(layer,bins,totals[layer],hourly)).join('')}
  </div>`;
}

function createAdminCatalogCache({pool,config,redis,stats}) {
  const router = express.Router();

  async function show(req,res,range,error) {
    const [revision,connection,lastClear,totals,history] = await Promise.all([
      readCatalogRevision(pool).catch(()=>null),
      redis?.status() ?? (config.catalogRedisUrl ? 'offline' : 'disabled'),
      readLatestCatalogClear(pool).catch(()=>undefined),
      stats.read().catch(()=>null),
      stats.history(range).catch(()=>null)
    ]);
    const ready = connection==='ready';
    const mode = revision===null ? 'Doğrulanamadı' : ready && revision!=='0' ? 'Redis ve yerel bellek' : 'Yerel bellek';
    const issue = error || (revision===null || lastClear===undefined ? 'Katalog önbelleği durumu şu anda okunamıyor.' : '');
    const notice = issue ? `<p class="checkout-notice" role="alert">${issue}</p>` :
      req.query.temizlendi==='1' ? `<p class="catalog-cache-success" role="status">${icon('check')} Katalog önbelleği temizlendi.</p>` : '';

    return managementLayout(req,res,{title:'Önbellek durumu',active:path,status:issue?503:200,
      head:'<link rel="stylesheet" href="/admin-catalog-cache.css?v=4">',
      body:`${notice}<div class="catalog-cache-layout">
        <section class="checkout-block" aria-labelledby="catalog-cache-status">
          <header class="checkout-block-heading management-card-head">
            <div class="catalog-cache-heading"><span class="checkout-icon">${icon('grid')}</span><h2 id="catalog-cache-status">Katalog önbelleği</h2></div>
            <a href="${path}?aralik=${range}">${icon('refresh')} Durumu yenile</a>
          </header>
          <dl class="checkout-block-body catalog-cache-details">
            <div class="catalog-cache-mode"><dt>Kullanılan önbellek</dt><dd>${mode}</dd>
              ${ready && revision==='0' ? '<dd class="checkout-note">Redis paylaşımı ilk katalog değişikliğinde başlar.</dd>' : ''}</div>
            <div class="catalog-cache-connection"><dt>Redis bağlantısı</dt>
              <dd><span class="catalog-cache-badge${ready?' is-connected':''}">${connections[connection]}</span></dd></div>
          </dl>
        </section>
        <section class="checkout-block" aria-labelledby="catalog-cache-clear">
          <header class="checkout-block-heading"><span class="checkout-icon">${icon('refresh')}</span><h2 id="catalog-cache-clear">Önbelleği temizle</h2></header>
          <form class="checkout-block-body catalog-cache-action" method="post" action="${path}/temizle">
            <input type="hidden" name="_csrf" value="${e(res.locals.csrfToken)}">
            <input type="hidden" name="aralik" value="${range}">
            <p id="catalog-cache-scope" class="checkout-note">Ana sayfadaki yeni ürünler, marka ve kategori listeleri ile filtresiz kataloğun ilk sayfası, sonraki isteklerde MySQL’den yeniden yüklenir.</p>
            <button type="submit" class="checkout-primary" aria-describedby="catalog-cache-scope">${icon('refresh')} Katalog önbelleğini temizle</button>
          </form>
        </section>
      </div>
      <section class="checkout-block" aria-labelledby="catalog-cache-statistics">
        <header class="checkout-block-heading management-card-head">
          <div class="catalog-cache-heading"><span class="checkout-icon">${icon('chart')}</span><h2 id="catalog-cache-statistics" tabindex="-1">Önbellek istatistikleri</h2></div>
          <nav class="catalog-cache-range" aria-label="İstatistik dönemi">
            ${Object.entries(ranges).map(([value,label])=>`<a href="${path}?aralik=${value}#catalog-cache-statistics"${value===range?' aria-current="true"':''}>${label}</a>`).join('')}
          </nav>
        </header>
        <div class="checkout-block-body catalog-cache-stats-body">
          ${statisticsHistory(history,range)}
          <p class="checkout-note" id="catalog-cache-stats-help">Hit, önbellekten karşılanan katalog okumasıdır. Miss, o katmanda hazır veri bulunmamasıdır. Grafikler, zaman dilimiyle birlikte kaydedilen okumaları gösterir. Yeni okumalar yaklaşık beş saniyede bir eklenir.</p>
          <details class="catalog-cache-history-values catalog-cache-lifetime">
            <summary id="catalog-cache-lifetime">Tüm zamanların toplamı</summary>
            ${totals ? `<table class="catalog-cache-stats" aria-labelledby="catalog-cache-lifetime" aria-describedby="catalog-cache-stats-help">
              <thead><tr><th scope="col">Katman</th><th scope="col">Hit</th><th scope="col">Miss</th><th scope="col">Hit oranı</th></tr></thead>
              <tbody>${Object.keys(layers).map(layer=>statisticsRow(layers[layer],totals[layer])).join('')}</tbody>
            </table>` : '<p class="management-empty" role="alert">Tüm zamanların toplamı şu anda okunamıyor.</p>'}
          </details>
        </div>
      </section>
      <section class="checkout-block" aria-labelledby="catalog-cache-last-clear">
        <header class="checkout-block-heading management-card-head">
          <div class="catalog-cache-heading"><span class="checkout-icon">${icon('clock')}</span><h2 id="catalog-cache-last-clear">Son temizleme</h2></div>
          <a href="/yonetim/islem-gecmisi?tur=cache">Temizleme geçmişi ${icon('arrow')}</a>
        </header>
        <div class="checkout-block-body">
          ${lastClear ? `<dl class="catalog-cache-audit">
            <div><dt>İşlemi yapan</dt><dd>${e(lastClear.actor_name || 'Sistem')}</dd></div>
            <div><dt>İstanbul saati</dt><dd>${activityTime(lastClear.created_epoch)}</dd></div>
          </dl>` : `<p class="management-empty">${lastClear===null ? 'Henüz temizleme kaydı yok.' : 'Son temizleme kaydı şu anda okunamıyor.'}</p>`}
        </div>
      </section>`});
  }

  router.get(path,requireManagementAccess,(req,res)=>show(req,res,req.query.aralik==='7d'?'7d':'24h'));
  router.post(path+'/temizle',requireManagementAccess,async(req,res)=>{
    const range = (req.body?.aralik ?? req.query.aralik)==='7d' ? '7d' : '24h';
    try {
      await transaction(pool,async db=>{
        await catalogChanged(db);
        await recordManagementActivity(db,{kind:'cache_clear',actorId:req.user.id,
          subjectId:1,subjectLabel:'Katalog önbelleği',subjectReference:'',before:'',after:'cleared'});
      });
    }
    catch { return show(req,res,range,clearFailed); }
    return res.redirect(303,path+'?temizlendi=1'+(range==='7d'?'&aralik=7d':''));
  });
  return router;
}

module.exports = {createAdminCatalogCache};
