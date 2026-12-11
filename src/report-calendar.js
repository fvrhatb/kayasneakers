'use strict';

const dateFormat = new Intl.DateTimeFormat('en-CA',{
  timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'
});
const DAY_SECONDS = 86400;

function istanbulCalendar(epoch) {
  const date = {};
  for (const {type,value} of dateFormat.formatToParts(epoch*1000)) date[type] = value;
  return date;
}

function civilDate(epoch) {
  const {year,month,day} = istanbulCalendar(epoch);
  return `${year}-${month}-${day}`;
}

function dateEpoch(value) {
  if (typeof value!=='string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10)===value ? +date/1000 : NaN;
}

function istanbulMidnight(civilEpoch) {
  const civil = new Date(civilEpoch*1000);
  const key = civil.getUTCFullYear()*10000+(civil.getUTCMonth()+1)*100+civil.getUTCDate();
  // Find the first instant in the Istanbul calendar day, including historical clock changes.
  let low = civilEpoch-DAY_SECONDS, high = civilEpoch+DAY_SECONDS;
  while (low < high) {
    const mid = Math.floor((low+high)/2);
    const {year,month,day} = istanbulCalendar(mid);
    if (Number(year)*10000+Number(month)*100+Number(day) < key) low = mid+1;
    else high = mid;
  }
  return Math.max(0,low);
}

module.exports = {istanbulCalendar,civilDate,dateEpoch,istanbulMidnight,DAY_SECONDS};
