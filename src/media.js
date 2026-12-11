'use strict';
const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { imageSize } = require('image-size');
const { requireManagementAccess } = require('./auth');
const { CatalogError, pageNumber } = require('./catalog-data');
const { MediaError, mediaName, listMedia, mediaInUse, deleteMedia } = require('./media-files');
const { renderMedia } = require('./admin-media-view');

const base = '/yonetim/medya';
const pageSize = 12;

function photoType(data) {
  if (!Buffer.isBuffer(data)) return null;
  try {
    const { type, width, height } = imageSize(data);
    if (!width || !height || width * height > 40000000) return null;
    return ['jpg','png','webp'].includes(type) ? type : null;
  } catch { return null; }
}

function createMedia({config,pool}) {
  const router = express.Router();
  async function library(req,res,error) {
    let pageNo;
    try { pageNo = pageNumber(req.query.sayfa); }
    catch (failure) {
      if (!(failure instanceof CatalogError)) throw failure;
      pageNo = 1;
      error ||= failure;
    }
    const deleted = !error && req.query.silindi==='1';
    const uploadedName = !error && typeof req.query.yuklendi==='string' && mediaName.test(req.query.yuklendi)
      ? req.query.yuklendi : '';
    let all,used;
    try {
      [all,used] = await Promise.all([listMedia(config.mediaDir),mediaInUse(pool,config.siteUrl)]);
    } catch (failure) {
      console.error('Kaya medya kütüphanesi:',String(failure.code || 'SERVER_ERROR').replace(/[^A-Z0-9_]/gi,'').slice(0,64));
      return renderMedia(req,res,{files:[],total:0,pageNo,pageSize,
        error:'Medya kütüphanesi açılamadı. Biraz sonra yeniden dene.',status:503});
    }
    const total = all.length;
    const last = Math.max(1,Math.ceil(total/pageSize));
    if (pageNo > last) {
      if (!error) return res.redirect(303,base+(deleted?'?silindi=1':''));
      pageNo = last;
    }
    const files = all.slice((pageNo-1)*pageSize,pageNo*pageSize).map(file=>({...file,used:used.has(file.name)}));
    const selected = all.find(file=>file.name===uploadedName);
    const uploaded = selected && {...selected,used:used.has(selected.name)};
    return renderMedia(req,res,{files,total,pageNo,pageSize,uploaded,deleted,error:error?.message,status:error?.status});
  }

  router.get(base,requireManagementAccess,(req,res)=>library(req,res));
  router.post(base,requireManagementAccess,express.raw({type:['image/png','image/jpeg','image/webp'],limit:'5mb',inflate:false}),async (req,res) => {
    const ext = photoType(req.body);
    if (!ext) return res.status(422).json({error:'Geçerli bir JPEG, PNG veya WebP fotoğrafı seçin (en fazla 40 megapiksel).'});
    const filename = randomUUID() + '.' + ext;
    await fs.mkdir(config.mediaDir,{recursive:true});
    const pending = path.join(config.mediaDir,'.'+filename+'.upload');
    try {
      await fs.writeFile(pending,req.body,{flag:'wx'});
      await fs.rename(pending,path.join(config.mediaDir,filename));
    } catch (error) {
      await fs.unlink(pending).catch(()=>{});
      throw error;
    }
    res.status(201).json({url:'/media/'+filename});
  });
  router.post(base+'/:filename/sil',requireManagementAccess,async (req,res) => {
    let pageNo;
    try {
      pageNo = pageNumber(req.query.sayfa);
      await deleteMedia(pool,config,req.params.filename);
    } catch (error) {
      if (!(error instanceof MediaError || error instanceof CatalogError)) throw error;
      return library(req,res,error);
    }
    return res.redirect(303,base+'?silindi=1'+(pageNo>1?'&sayfa='+pageNo:''));
  });
  return router;
}
module.exports = { photoType, createMedia };
