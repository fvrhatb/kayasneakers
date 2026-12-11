'use strict';

const { escapeHtml:e } = require('./view');

const colors = {
  page: '#f4efeb', paper: '#ffffff', header: '#271e22', text: '#251c20',
  muted: '#645456', accent: '#982d20', line: '#e5d8d1', summary: '#faf5f0'
};

function brandHeader() {
  return `<tr><td style="padding:23px 28px;background:${colors.header};border-bottom:4px solid #ed8b56;color:#ffffff">
    <p style="margin:0;font-size:24px;line-height:1;font-weight:bold;letter-spacing:1px">KAYA <span style="color:#ffb180">SNEAKERS</span></p>
  </td></tr>`;
}

function messageIntro(category,title,description) {
  return `<tr><td style="padding:26px 28px 18px">
    <p style="margin:0 0 8px;color:${colors.accent};font-size:13px;font-weight:bold">${e(category)}</p>
    <h1 style="margin:0 0 12px;color:${colors.text};font-size:27px;line-height:1.2">${e(title)}</h1>
    <p style="margin:0;color:${colors.muted};line-height:1.55">${e(description)}</p>
  </td></tr>`;
}

function detailTable(details) {
  return `<tr><td style="padding:0 28px 20px">
    <table cellpadding="0" cellspacing="0" width="100%" aria-label="Bildirim ayrıntıları"
      style="border-collapse:collapse;table-layout:fixed;background:${colors.summary};border:1px solid ${colors.line};font-size:14px;line-height:1.5">
      ${details.map(([label,value])=>`<tr>
        <th scope="row" width="36%" align="left" style="padding:11px 12px;color:${colors.muted};font-weight:normal;border-bottom:1px solid ${colors.line};overflow-wrap:anywhere">${e(label)}</th>
        <td style="padding:11px 12px;color:${colors.text};font-weight:bold;border-bottom:1px solid ${colors.line};overflow-wrap:anywhere;word-break:break-word">${e(value).replace(/\r\n?|\n/g,'<br>')}</td>
      </tr>`).join('')}
    </table>
  </td></tr>`;
}

function actionButton(label,url) {
  return `<tr><td style="padding:0 28px 26px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td bgcolor="${colors.accent}" style="border-radius:6px">
        <a href="${e(url)}" style="display:inline-block;padding:12px 18px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none">${e(label)}</a>
      </td>
    </tr></table>
  </td></tr>`;
}

function secondaryLink({label,url}) {
  return `<tr><td style="padding:0 28px 26px"><a href="${e(url)}"
    style="color:${colors.accent};font-size:14px;font-weight:bold">${e(label)}</a></td></tr>`;
}

function renderMail({category,title,description,details,action,url,secondaryAction}) {
  const textParts = ['Kaya Sneakers',title,description,details.map(([label,value])=>`${label}: ${value}`).join('\n'),
    `${action}\n${url}`];
  if (secondaryAction) textParts.push(`${secondaryAction.label}\n${secondaryAction.url}`);
  const text = textParts.join('\n\n');
  const html = `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(title)}</title></head>
<body style="margin:0;padding:0;background:${colors.page};color:${colors.text};font-family:Arial,sans-serif;font-size:16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${colors.page}"><tr>
    <td align="center" style="padding:24px 12px">
      <!--[if mso]><table role="presentation" width="580" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${colors.paper}"
        style="max-width:580px;text-align:left;border:1px solid ${colors.line};border-collapse:separate">
        ${brandHeader()}
        ${messageIntro(category,title,description)}
        ${detailTable(details)}
        ${actionButton(action,url)}${secondaryAction ? secondaryLink(secondaryAction) : ''}
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td>
  </tr></table>
</body></html>`;
  return {subject:`${title} · Kaya Sneakers`,text,html,url,action};
}

module.exports = { renderMail };
