'use strict';

const express = require('express');
const {mkdtemp,rmdir,unlink} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {requireManagementAccess} = require('./auth');
const {loadReport,withReportExport} = require('./admin-report-data');
const {reportsPage} = require('./admin-reports-view');
const {civilDate,dateEpoch,istanbulMidnight,DAY_SECONDS} = require('./report-calendar');
const {writeReportWorkbook} = require('./admin-report-workbook');

const dailyPageSize = 30;

function reportFilters(query,now=Date.now()) {
  const today = civilDate(Math.floor(now/1000));
  const todayEpoch = dateEpoch(today);
  const presets = [[1,'Bugün'],[7,'Son 7 gün'],[30,'Son 30 gün']].map(([days,label])=>({label,end:today,
    start:new Date((todayEpoch-(days-1)*DAY_SECONDS)*1000).toISOString().slice(0,10)}));
  const input = name => typeof query[name] === 'string' ? query[name].trim().slice(0,32) : '';
  const filters = query.baslangic === undefined && query.bitis === undefined
    ? {start:presets[2].start,end:today} : {start:input('baslangic'),end:input('bitis')};
  const start = dateEpoch(filters.start), end = dateEpoch(filters.end);
  const errors = {};
  if (!Number.isFinite(start)) errors.start = 'Geçerli bir başlangıç tarihi girin.';
  if (!Number.isFinite(end)) errors.end = 'Geçerli bir bitiş tarihi girin.';
  if (end < start) errors.range = 'Bitiş tarihi başlangıç tarihinden önce olamaz.';
  const bounds = Object.keys(errors).length ? null : {startEpoch:istanbulMidnight(start),endEpoch:istanbulMidnight(end+DAY_SECONDS)};
  return {filters,errors,bounds,presets};
}

function createAdminReports({pool}) {
  const router = express.Router();
  router.get('/yonetim/raporlar',requireManagementAccess,async (req,res)=>{
    const {filters,errors,bounds,presets} = reportFilters(req.query);
    const report = bounds ? await loadReport(pool,bounds) : null;
    let daily;
    if (report) {
      const totalDays = report.daily.length;
      const pages = Math.max(1,Math.ceil(totalDays/dailyPageSize));
      const requested = typeof req.query['gun-sayfa'] === 'string' ? req.query['gun-sayfa'] : '';
      const page = /^[1-9]\d{0,6}$/.test(requested) ? Math.min(Number(requested),pages) : 1;
      const offset = (page-1)*dailyPageSize;
      daily = {rows:report.daily.slice(offset,offset+dailyPageSize),page,pages,totalDays};
    }
    return reportsPage(req,res,{filters,report,errors,presets,daily});
  });
  router.get('/yonetim/raporlar/excel',requireManagementAccess,async (req,res)=>{
    const {filters,errors,bounds,presets} = reportFilters(req.query);
    if (!bounds) return reportsPage(req,res,{filters,errors,presets});
    const directory = await mkdtemp(join(tmpdir(),'kaya-report-'));
    const filename = join(directory,'report.xlsx');
    const controller = new AbortController();
    const onClose = ()=>{if (!res.writableFinished) controller.abort();};
    res.once('close',onClose);
    try {
      if (res.destroyed) return;
      await withReportExport(pool,bounds,report=>writeReportWorkbook(filename,filters,report,controller.signal));
      if (res.destroyed) return;
      const name = `kaya-satis-stok-${filters.start}_${filters.end}.xlsx`;
      res.set('Cache-Control','private, no-store');
      await new Promise((resolve,reject)=>res.download(filename,name,error=>error ? reject(error) : resolve()));
    } catch (error) {
      if (res.destroyed) return;
      if (error.status===422 && !res.headersSent) return reportsPage(req,res,{filters,presets,
        errors:{range:'Bu dönem Excel satır sınırını aşıyor. Daha kısa bir tarih aralığı seçin.'}});
      throw error;
    } finally {
      res.off('close',onClose);
      await unlink(filename).catch(error=>{if (error.code!=='ENOENT') throw error;});
      await rmdir(directory);
    }
  });
  return router;
}

module.exports = {createAdminReports,reportFilters};
