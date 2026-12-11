'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const express = require('express');
const { crc32 } = require('node:zlib');
const { reviewMultipart } = require('../src/review-photo-multipart');

const route = '/urun/:slug/yorum';
const fields = {_csrf:'token',rating:'5',fit:'true',body:'Çok rahat.',remove_photo:'1'};
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');

async function reviewForm(t) {
  const app = express();
  app.use(express.urlencoded({extended:false}));
  app.post(route,reviewMultipart);
  app.post(route,(req,res) => res.json({
    fields:req.body,
    photoType:req.reviewPhoto?.contentType,
    photoData:req.reviewPhoto?.data.toString('base64'),
    photoError:req.reviewPhotoError
  }));
  app.use((error,req,res,next) => res.sendStatus(error.status || 500));
  const server = await new Promise((resolve,reject) => {
    const listener = app.listen(0,'127.0.0.1',() => resolve(listener)).once('error',reject);
  });
  t.after(() => new Promise((resolve,reject) => server.close(error => error ? reject(error) : resolve())));
  return (body,headers) => fetch('http://127.0.0.1:'+server.address().port+'/urun/ayakkabi/yorum',{method:'POST',body,headers});
}

function multipart() {
  const form = new FormData();
  for (const [name,value] of Object.entries(fields)) form.append(name,value);
  return form;
}

test('URL-encoded review submissions retain their form fields',async t => {
  const post = await reviewForm(t);
  assert.deepEqual(await (await post(new URLSearchParams(fields))).json(),{fields});
});

test('multipart review submissions retain text and use the detected image type',async t => {
  const post = await reviewForm(t);
  const form = multipart();
  form.append('photo',new Blob([png],{type:'text/plain'}),'misleading.txt');
  const result = await post(form);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{fields,photoType:'image/png',photoData:png.toString('base64')});
});

test('a browser empty file input leaves the photo unset',async t => {
  const post = await reviewForm(t);
  const body = '--ReviewForm\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\ntoken\r\n'+
    '--ReviewForm\r\nContent-Disposition: form-data; name="photo"; filename=""\r\n'+
    'Content-Type: application/octet-stream\r\n\r\n\r\n--ReviewForm--\r\n';
  const result = await post(body,{'Content-Type':'multipart/form-data; boundary=ReviewForm'});
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{fields:{_csrf:'token'}});
});

test('an invalid photo preserves the submitted review text for the error response',async t => {
  const post = await reviewForm(t);
  const form = multipart();
  form.append('photo',new Blob(['invalid'],{type:'image/png'}),'photo.png');
  const result = await post(form);
  assert.equal(result.status,200);
  const parsed = await result.json();
  assert.deepEqual(parsed.fields,fields);
  assert.equal(parsed.photoData,undefined);
  assert.match(parsed.photoError,/JPEG, PNG/);
});

test('photos with only a PNG header or a damaged chunk are rejected',async t => {
  const post = await reviewForm(t);
  const damaged = Buffer.from(png);
  damaged[damaged.length-13] ^= 1;
  for (const data of [png.subarray(0,24),damaged]) {
    const form = multipart();
    form.append('photo',new Blob([data],{type:'image/png'}),'photo.png');
    const parsed = await (await post(form)).json();
    assert.equal(parsed.photoData,undefined);
    assert.match(parsed.photoError,/JPEG, PNG/);
  }
});

test('complete JPEG and WebP photos pass while truncated versions are rejected',async t => {
  const post=await reviewForm(t);
  const jpeg=readFileSync(require.resolve('../public/storefront/kaya-court-editorial.jpg'));
  const webp=Buffer.from('UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=','base64');
  for (const [mime,data] of [['image/jpeg',jpeg],['image/webp',webp]]) {
    const valid=multipart();
    valid.append('photo',new Blob([data]),'photo');
    assert.equal((await (await post(valid)).json()).photoType,mime);
    const truncated=multipart();
    truncated.append('photo',new Blob([data.subarray(0,-2)]),'photo');
    assert.match((await (await post(truncated)).json()).photoError,/JPEG, PNG/);
  }
});

test('a multipart photo at 2 MiB is accepted and one byte over is a field error',async t => {
  const post = await reviewForm(t);
  for (const extraByte of [0,1]) {
    const form = multipart();
    const chunk=Buffer.alloc(2*1024*1024-png.length+extraByte,65);
    chunk.writeUInt32BE(chunk.length-12);
    chunk.write('tEXtComment\0',4);
    chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
    form.append('photo',new Blob([png.subarray(0,-12),chunk,png.subarray(-12)]),'photo.png');
    const result = await post(form);
    assert.equal(result.status,200);
    const parsed = await result.json();
    if (extraByte) {
      assert.equal(parsed.photoData,undefined);
      assert.match(parsed.photoError,/2 MB/);
    } else {
      assert.equal(parsed.photoType,'image/png');
    }
  }
});

test('duplicate and mismatched multipart parts receive HTTP 422',async t => {
  const post = await reviewForm(t);
  const file = new Blob([png]);
  for (const parts of [[['_csrf','again']],[['ignored','value']],[['photo','text']],[
    ['photo',file],['photo',file]
  ],[['rating',file]]]) {
    const form = multipart();
    if (parts[0][0] === 'rating') form.delete('rating');
    for (const [name,value] of parts) form.append(name,value);
    assert.equal((await post(form)).status,422);
  }
});

test('incomplete multipart encoding receives HTTP 422',async t => {
  const post = await reviewForm(t);
  const result = await post('--ReviewForm\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\ntoken',
    {'Content-Type':'multipart/form-data; boundary=ReviewForm'});
  assert.equal(result.status,422);
});

test('a multipart request above the total limit receives HTTP 413',async t => {
  const post = await reviewForm(t);
  const form = multipart();
  form.append('photo',new Blob([Buffer.alloc(3*1024*1024)]),'large.png');
  assert.equal((await post(form)).status,413);
});
