'use strict';

const express=require('express');
const {randomBytes}=require('node:crypto');
const {requireManagementAccess}=require('./auth');
const {customerFilters,customerDetailPages,readAdminCustomers,readAdminCustomer,addCustomerNote,readCustomerNote,
  changeCustomerNote}=require('./admin-customer-data');
const {adminCustomersPage,adminCustomerPage,customerListUrl,customerDetailUrl}=require('./admin-customers-view');

const base='/yonetim/musteriler';
const notePath=base+'/:id/notlar/:noteId';
const noteText=value=>typeof value==='string' ? value.replace(/\r\n?/g,'\n').trim() : '';
const validNote=note=>note.length>0 && note.length<=1000 && !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(note);
const noteLengthMessage='Destek notunu 1–1000 karakter arasında yaz.';
const staleNoteMessage='Not başka bir işlemde güncellendi. Son halini kontrol edip yeniden dene.';

function customerId(value) {
  if (typeof value!=='string' || !/^[1-9][0-9]{0,9}$/.test(value)) return null;
  const id=Number(value);
  return id<=4294967295 ? id : null;
}

function validNoteId(value) {
  return typeof value==='string' && value.length<=20 && /^[1-9]/.test(value) && !/[^0-9]/.test(value) &&
    BigInt(value)<=18446744073709551615n;
}

function noteVersion(value) {
  if (value==='0') return 0;
  return customerId(value);
}

function createAdminCustomers({pool}) {
  const router=express.Router();
  router.use(base,requireManagementAccess);

  router.get(base,async(req,res)=>{
    const filters=customerFilters(req.query);
    const result=await readAdminCustomers(pool,filters);
    if (filters.page>1 && !result.rows.length) return res.redirect(303,customerListUrl({...filters,page:1}));
    return adminCustomersPage(req,res,{filters,...result});
  });

  async function showCustomer(req,res,next,options={}) {
    const id=customerId(req.params.id);
    if (!id) return next();
    const filters=customerFilters(req.query);
    const pages=customerDetailPages(req.query);
    const data=await readAdminCustomer(pool,id,pages);
    if (!data) return next();
    return adminCustomerPage(req,res,{data,filters,pages,requestKey:randomBytes(16).toString('hex'),...options});
  }

  router.get(base+'/:id',(req,res,next)=>showCustomer(req,res,next,{saved:req.query.kaydedildi==='1',result:req.query.notSonuc}));

  router.post(base+'/:id/notlar',async(req,res,next)=>{
    const id=customerId(req.params.id);
    if (!id) return next();
    const note=noteText(req.body?.note);
    const requestKey=req.body?.request_key;
    if (!validNote(note)) {
      return showCustomer(req,res,next,{status:422,error:noteLengthMessage,draft:note.slice(0,1000)});
    }
    if (typeof requestKey!=='string' || requestKey.length!==32 || !/^[a-f0-9]+$/.test(requestKey)) {
      return showCustomer(req,res,next,{status:422,error:'Formu yeniden açıp notu tekrar kaydet.',draft:note});
    }
    const saved=await addCustomerNote(pool,{customerId:id,actorId:req.user.id,note,requestKey});
    if (saved==='missing') return next();
    if (saved==='conflict') return showCustomer(req,res,next,{status:409,error:'Bu form daha önce kullanıldı. Taslağını yeniden gönderebilirsin.',draft:note});
    const filters=customerFilters(req.query);
    const pages={...customerDetailPages(req.query),notes:1};
    return res.redirect(303,customerDetailUrl(id,filters,pages,{saved:true,section:'destek-notlari'}));
  });

  function noteOperation(mode) {
    return async(req,res,next)=>{
      const id=customerId(req.params.id);
      const noteId=req.params.noteId;
      if (!id || !validNoteId(noteId)) return next();
      const show=async(status,error,draft,expectedVersion=null)=>{
        const note=await readCustomerNote(pool,id,noteId);
        if (!note) return next();
        const stale=status===409 || (expectedVersion!==null && note.version!==expectedVersion);
        return showCustomer(req,res,next,{status:stale?409:status,
          noteOperation:{mode,note,error:stale?staleNoteMessage:error,draft,stale}});
      };
      if (req.method!=='POST') return show(200);

      const removing=mode==='delete';
      const body=removing ? null : noteText(req.body?.note);
      const version=noteVersion(req.body?.version);
      if (removing && req.body?.confirm!=='1') return show(422,'Notu silmek için işlemi onayla.',undefined,version);
      if (!removing && !validNote(body)) return show(422,noteLengthMessage,body.slice(0,1000),version);
      if (version===null) return show(422,'Formun süresi dolmuş olabilir. Notu kontrol edip yeniden dene.',body ?? undefined);

      const result=await changeCustomerNote(pool,{customerId:id,actorId:req.user.id,noteId,version,body});
      if (result==='missing') return next();
      if (result==='stale') return show(409,staleNoteMessage,body ?? undefined);
      const filters=customerFilters(req.query);
      const pages=customerDetailPages(req.query);
      if (removing) pages.notes=1;
      return res.redirect(303,customerDetailUrl(id,filters,pages,{section:'destek-notlari',result:removing?'deleted':'edited'}));
    };
  }

  router.route(notePath+'/duzenle').get(noteOperation('edit')).post(noteOperation('edit'));
  router.route(notePath+'/sil').get(noteOperation('delete')).post(noteOperation('delete'));
  router.post(notePath+'/sabitleme',async(req,res,next)=>{
    const id=customerId(req.params.id);
    const noteId=req.params.noteId;
    if (!id || !validNoteId(noteId)) return next();
    const state=req.body?.pinned;
    const version=noteVersion(req.body?.version);
    if ((state!=='1' && state!=='0') || version===null) {
      return showCustomer(req,res,next,{status:422,error:'Notu kontrol edip sabitleme işlemini tekrar dene.'});
    }
    const pinned=state==='1';
    const result=await changeCustomerNote(pool,{customerId:id,actorId:req.user.id,noteId,version,pinned});
    if (result==='missing') return next();
    if (result==='stale') return showCustomer(req,res,next,{status:409,error:staleNoteMessage});
    const filters=customerFilters(req.query);
    const pages={...customerDetailPages(req.query),notes:1};
    return res.redirect(303,customerDetailUrl(id,filters,pages,{section:'destek-notlari',result:pinned?'pinned':'unpinned'}));
  });

  return router;
}

module.exports={createAdminCustomers};
