'use strict';

const {managementLayout} = require('./admin-overview');
const {currency,priceCents} = require('./money');
const {escapeHtml: e,icon} = require('./view');

const path = '/yonetim/raporlar';
const count = new Intl.NumberFormat('tr-TR');
const dateTime = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
const calendarDate = new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeZone:'UTC'});
const pairs = value => `${count.format(value)} çift`;
const amount = value => currency(priceCents(value));

function reportUrl({start,end},page=1) {
  const query = new URLSearchParams({baslangic:start,bitis:end});
  if (page>1) query.set('gun-sayfa',String(page));
  return `${path}?${query}`;
}

function filterPanel(filters,errors,presets) {
  function dateField(name,key,label) {
    const error = errors[key];
    const errorId = `report-${key}-error`;
    return `<div class="report-date-field"><label for="report-${key}">${label}</label>
      <input type="date" id="report-${key}" name="${name}" value="${e(filters[key])}" required${error ? ' aria-invalid="true"' : ''}
        aria-describedby="report-period-help${error ? ' '+errorId : ''}${errors.range ? ' report-range-error' : ''}">
      ${error ? `<p class="report-field-error" id="${errorId}">${e(error)}</p>` : ''}</div>`;
  }
  return `<section class="checkout-block" aria-labelledby="report-period-title">
    <header class="checkout-block-heading"><h2 id="report-period-title">Rapor dönemi</h2></header>
    <div class="checkout-block-body">
      <p id="report-period-help" class="report-muted">Başlangıç ve bitiş tarihleri dahil. İstanbul saati.</p>
      ${errors.range ? `<p id="report-range-error" class="report-field-error" role="alert">${e(errors.range)}</p>` : ''}
      <form class="report-date-form" method="get" action="${path}">${dateField('baslangic','start','Başlangıç tarihi')}
        ${dateField('bitis','end','Bitiş tarihi')}
        <div class="report-date-actions">
          <button type="submit" class="checkout-primary">Raporu göster ${icon('arrow')}</button>
          <button type="submit" class="report-export" formaction="${path}/excel">Excel indir ${icon('down')}</button>
        </div>
      </form>
      ${presets.length ? `<nav class="report-presets" aria-label="Hazır rapor dönemleri">${presets.map(preset=>{
        const selected = filters.start===preset.start && filters.end===preset.end;
        return `<a href="${e(reportUrl(preset))}"${selected ? ' aria-current="true"' : ''}>${e(preset.label)}</a>`;
      }).join('')}</nav>` : ''}
    </div>
  </section>`;
}

function dailyActivity({rows,page,pages,totalDays},filters) {
  const pageLink = (number,label)=>`<a class="management-shop" href="${e(reportUrl(filters,number))}#rapor-gunluk">${label}</a>`;
  return `<section class="checkout-block" id="rapor-gunluk" aria-labelledby="report-daily-title">
    <header class="checkout-block-heading"><h2 id="report-daily-title">Günlük satış ve iadeler</h2></header>
    ${rows.length ? `<div class="checkout-block-body">
      <p class="report-muted" id="report-daily-help">Satış veya iade kaydı olan ${count.format(totalDays)} gün.</p>
      <table class="report-daily-table" aria-labelledby="report-daily-title" aria-describedby="report-daily-help">
        <thead><tr><th scope="col">Tarih</th><th scope="col">Satış tahsilatı</th><th scope="col">Tamamlanan iade</th></tr></thead>
        <tbody>${rows.map(({date,sales,refunds})=>`<tr>
          <th scope="row"><time datetime="${e(date)}">${e(calendarDate.format(new Date(date+'T00:00:00Z')))}</time></th>
          <td><strong>${amount(sales.total)}</strong><small>${count.format(sales.orders)} sipariş · ${pairs(sales.units)}</small></td>
          <td><strong>${amount(refunds.total)}</strong><small>${count.format(refunds.requests)} iade · ${pairs(refunds.units)}</small></td>
        </tr>`).join('')}</tbody>
      </table>
      ${pages>1 ? `<nav class="report-daily-pages" aria-label="Günlük rapor sayfaları">
        ${page>1 ? pageLink(page-1,'Önceki sayfa') : ''}<span>Sayfa ${count.format(page)} / ${count.format(pages)}</span>
        ${page<pages ? pageLink(page+1,'Sonraki sayfa') : ''}</nav>` : ''}
    </div>` : '<p class="checkout-block-body management-empty">Bu tarih aralığında günlük satış veya iade kaydı yok.</p>'}
  </section>`;
}

function dailyChart(rows,filters) {
  const title = '<header class="checkout-block-heading"><h2 id="report-chart-title">Günlük satış ve iade grafiği</h2></header>';
  if (!rows.length) return `<section class="checkout-block" id="rapor-grafik" aria-labelledby="report-chart-title">${title}
    <p class="checkout-block-body management-empty">Bu tarih aralığında grafiğe yansıyacak satış veya iade kaydı yok.</p></section>`;

  const latest = rows[0];
  const values = rows.map(({date,sales,refunds})=>[date,sales.total,refunds.total]);
  return `<section id="rapor-grafik" class="checkout-block report-chart" aria-labelledby="report-chart-title"
      data-report-chart data-start="${e(filters.start)}" data-end="${e(filters.end)}" data-series="${e(JSON.stringify(values))}">
    ${title}
    <div class="checkout-block-body report-chart-body">
      <p class="report-muted" id="report-chart-help">Tutarlar TL cinsinden. İşlem olmayan günler sıfır olarak gösterilir.</p>
      <ul class="report-chart-legend" aria-label="Grafik açıklaması">
        <li class="report-chart-sales-key">Satış tahsilatı</li><li class="report-chart-refunds-key">Tamamlanan iade</li>
      </ul>
      <canvas data-report-plot role="img" aria-labelledby="report-chart-title" aria-describedby="report-chart-help"></canvas>
      <div class="report-chart-inspector">
        <label for="report-chart-date">İncelenen gün
          <input id="report-chart-date" type="date" data-report-date min="${e(filters.start)}" max="${e(filters.end)}" value="${e(latest.date)}" disabled>
        </label>
        <dl aria-live="polite" aria-atomic="true">
          <div><dt>Satış tahsilatı</dt><dd data-report-sale>${amount(latest.sales.total)}</dd></div>
          <div><dt>Tamamlanan iade</dt><dd data-report-refund>${amount(latest.refunds.total)}</dd></div>
        </dl>
      </div>
    </div></section>`;
}

function totals({sales,refunds}) {
  const difference = priceCents(sales.total)-priceCents(refunds.total);
  const delta = difference<0n ? '−'+currency(-difference) : currency(difference);
  return `<section class="report-totals" aria-label="Dönem toplamları">
    <div class="checkout-block report-metric" data-report-metric="sales"><p>Satış tahsilatı</p>
      <strong>${amount(sales.total)}</strong>
      <small>${count.format(sales.orders)} sipariş · ${pairs(sales.units)} · kargo dahil</small></div>
    <div class="checkout-block report-metric" data-report-metric="refunds"><p>Tamamlanan iadeler</p>
      <strong>${amount(refunds.total)}</strong>
      <small>${count.format(refunds.requests)} iade · ${pairs(refunds.units)}</small></div>
    <div class="checkout-block report-metric" data-report-metric="difference"><p>İade sonrası tahsilat</p>
      <strong>${delta}</strong><small>Dönem tahsilatı − dönem iadeleri</small></div>
  </section>`;
}

function model({productId,name}) {
  return productId == null ? e(name) : `<a href="/yonetim/urunler/${encodeURIComponent(productId)}">${e(name)}</a>`;
}

function topProducts(rows) {
  const most = Math.max(1,...rows.map(row=>Number(row.units)));
  return `<section class="checkout-block" aria-labelledby="report-top-title">
    <header class="checkout-block-heading"><h2 id="report-top-title">En çok satan ürünler</h2></header>
    ${rows.length ? `<div class="checkout-block-body">
      <p class="report-muted">Satılan çift sayısına göre ilk 10 model. Ürün tutarı indirim sonrası.</p>
      <ol class="report-top-products">${rows.map(row=>`<li>
        <div class="report-product-line"><strong>${model(row)}</strong><span>${pairs(row.units)} · ${amount(row.total)}</span></div>
        <meter min="0" max="${most}" value="${Number(row.units)}" aria-hidden="true"></meter>
      </li>`).join('')}</ol></div>` : '<p class="checkout-block-body management-empty">Bu tarih aralığında satış kaydı yok.</p>'}
  </section>`;
}

function currentStock(stock) {
  return `<section class="checkout-block report-stock-now" aria-labelledby="report-stock-now-title">
    <header class="checkout-block-heading"><h2 id="report-stock-now-title">Güncel stok</h2></header>
    <div class="checkout-block-body"><p class="report-muted">Yayındaki satışa açık modeller</p>
      <dl class="report-stock-counts"><div><dt>Fiziksel stok</dt><dd>${pairs(stock.onHand)}</dd></div>
        <div><dt>Rezerve edilen</dt><dd>${pairs(stock.reserved)}</dd></div>
        <div><dt>Satılabilir</dt><dd>${pairs(stock.sellable)}</dd></div></dl>
      <a class="management-shop" href="/yonetim/stok">Düşük stokları gör ${icon('arrow')}</a>
    </div>
  </section>`;
}

function movementList(rows,stock) {
  return `<section class="checkout-block report-stock-movements" aria-labelledby="report-movements-title">
    <header class="checkout-block-heading"><h2 id="report-movements-title">Son stok hareketleri</h2></header>
    <div class="checkout-block-body"><dl class="report-movement-summary" aria-label="Dönem stok hareketleri">
      <div><dt>Stok girişi</dt><dd>${pairs(stock.added)}</dd></div>
      <div><dt>Stok çıkışı</dt><dd>${pairs(stock.removed)}</dd></div>
      <div><dt>Hareket sayısı</dt><dd>${count.format(stock.movements)}</dd></div>
    </dl>
    ${rows.length ? `<p class="report-muted">Seçili dönemin en yeni 20 hareketi.</p><ol class="report-movement-list">${rows.map(row=>{
      const variant = [row.color,row.sizeLabel ? row.sizeLabel+' numara' : null,row.sku].filter(Boolean).join(' · ');
      const time = new Date(Number(row.epoch)*1000);
      const change = BigInt(row.after)-BigInt(row.before);
      const sign = change<0n ? '−' : change>0n ? '+' : '';
      const direction = change<0n ? 'out' : change>0n ? 'in' : 'same';
      return `<li id="report-movement-${e(row.id)}"><div class="report-movement-model">
        <strong>${model(row)}</strong><small>${e(variant)}</small></div>
        <div class="report-movement-date"><time datetime="${time.toISOString()}">${e(dateTime.format(time))}</time><small>${e(row.reason)}</small></div>
        <div class="report-movement-delta" data-direction="${direction}"><strong>${sign}${pairs(change<0n ? -change : change)}</strong>
          <small aria-label="Önceki stok ${count.format(row.before)}, sonraki stok ${count.format(row.after)}">${count.format(row.before)} → ${count.format(row.after)}</small></div></li>`;
    }).join('')}</ol>` : '<p class="management-empty">Bu tarih aralığında stok hareketi yok.</p>'}
    </div>
  </section>`;
}

function reportsPage(req,res,{filters,report,errors={},presets=[],daily}) {
  const invalid = Object.values(errors).some(Boolean);
  const body = filterPanel(filters,errors,presets)+(invalid || !report ? '' : `${totals(report)}
    ${dailyChart(report.daily ?? [],filters)}
    ${daily ? dailyActivity(daily,filters) : ''}
    <div class="report-analysis">${topProducts(report.topProducts)}${currentStock(report.stock)}</div>
    ${movementList(report.movements,report.stock)}`);
  const chartAssets = !invalid && report?.daily?.length
    ? '<link rel="stylesheet" href="/admin-report-chart.css?v=1"><script src="/admin-report-chart.js?v=1" defer></script>' : '';
  return managementLayout(req,res,{title:'Satış ve stok raporları',active:path,status:invalid ? 422 : 200,
    head:'<link rel="stylesheet" href="/admin-reports.css?v=3">'+chartAssets,body});
}

module.exports = { reportsPage };
