'use strict';
const express = require('express');
const { crc32 } = require('node:zlib');
const { photoType } = require('./media');

const photoLimit = 2 * 1024 * 1024;
const formLimit = photoLimit + 64 * 1024;
const textFields = new Set(['_csrf','rating','fit','body','remove_photo']);
const imageTypes = {jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
const rawForm = express.raw({type:isMultipart,limit:formLimit,inflate:false});

function completePng(data) {
  let hasImageData=false;
  for (let offset=8; offset+12<=data.length;) {
    const length=data.readUInt32BE(offset);
    const type=data.toString('ascii',offset+4,offset+8);
    const end=offset+8+length;
    if (end+4>data.length || data.readUInt32BE(end)!==crc32(data.subarray(offset+4,end))) return false;
    if (offset===8 && (type!=='IHDR' || length!==13)) return false;
    if (type==='IDAT' && length>0) hasImageData=true;
    if (type==='IEND') return hasImageData && length===0 && end+4===data.length;
    offset=end+4;
  }
  return false;
}

function completeWebp(data) {
  if (data.length<20 || data.readUInt32LE(4)+8!==data.length) return false;
  let hasImageData=false;
  let offset=12;
  for (;offset+8<=data.length;) {
    const length=data.readUInt32LE(offset+4);
    const type=data.toString('ascii',offset,offset+4);
    const end=offset+8+length+(length%2);
    if (end>data.length) return false;
    if ((type==='VP8 ' && length>10) || (type==='VP8L' && length>5) || (type==='ANMF' && length>24)) hasImageData=true;
    offset=end;
  }
  return hasImageData && offset===data.length;
}

function reviewPhotoType(data) {
  const type=photoType(data);
  if (type==='png' && completePng(data)) return imageTypes.png;
  if (type==='webp' && completeWebp(data)) return imageTypes.webp;
  if (type==='jpg' && data.readUInt16BE(data.length-2)===0xffd9 && data.includes(Buffer.from([0xff,0xda]))) return imageTypes.jpg;
  return null;
}

function isMultipart(req) {
  return /^multipart\/form-data\s*(?:;|$)/i.test(req.get('Content-Type') ?? '');
}

function invalidForm() {
  return Object.assign(new Error('Değerlendirme formu okunamadı.'),{status:422});
}

const reviewMultipart = [
  (req,res,next)=>rawForm(req,res,error=>{
    if (error?.type==='entity.too.large') error.code='REVIEW_PHOTO_REQUEST_TOO_LARGE';
    next(error);
  }),
  async function parseReviewForm(req,res,next) {
    if (!isMultipart(req)) return next();
    if (!Buffer.isBuffer(req.body)) throw invalidForm();

    let form;
    try {
      form = await new Response(req.body,{headers:{'Content-Type':req.get('Content-Type')}}).formData();
    } catch {
      throw invalidForm();
    }

    const fields = Object.create(null);
    let photo;
    for (const [name,value] of form) {
      if (name === 'photo') {
        if (photo || !(value instanceof File)) throw invalidForm();
        photo = value;
      } else {
        if (!textFields.has(name) || Object.hasOwn(fields,name) || typeof value !== 'string') throw invalidForm();
        fields[name] = value;
      }
    }
    req.body = fields;
    if (!photo || (photo.size === 0 && photo.name === '')) return next();
    if (photo.size > photoLimit) {
      req.reviewPhotoError = 'Değerlendirme fotoğrafı en fazla 2 MB olabilir.';
      return next();
    }

    const data = Buffer.from(await photo.arrayBuffer());
    const contentType=reviewPhotoType(data);
    if (contentType) {
      req.reviewPhoto = {contentType,data};
    } else {
      req.reviewPhotoError = 'Geçerli bir JPEG, PNG veya WebP fotoğrafı seç.';
    }
    next();
  }
];

module.exports = {reviewMultipart};
