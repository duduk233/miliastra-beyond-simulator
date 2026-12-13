// Styles for the data forms in logic-data.js. Imported by logic-styles.js.
export const DATA_FORM_CSS = `
/* Dictionary default editor */
.qxsim-dict{display:grid;gap:8px;min-width:0}
.qxsim-dict-row{display:grid;grid-template-columns:minmax(56px,.9fr) auto minmax(0,1.25fr) 28px;gap:6px;align-items:center;min-width:0}
.qxsim-dict-sep{color:var(--muted);text-align:center}
.qxsim-dict-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.qxsim-dict-kind,.qxsim-dict-empty{color:var(--muted);font-size:12px;line-height:1.5;margin:0;overflow-wrap:anywhere}
.qxsim-dict-json{display:grid;gap:4px;margin-top:2px;min-width:0}
.qxsim-dict-json-label{color:var(--muted);font-size:11px}
/* Read-only in-level save variable detail */
.qxsim-save-detail .qxsim-data-meta{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:12px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.qxsim-data-meta-item{display:flex;flex-direction:column;gap:3px;min-width:0}
.qxsim-data-meta-item>span{color:var(--muted);font-size:12px}
.qxsim-data-meta-item>code{color:var(--accent);font-size:13px;overflow-wrap:anywhere}
.qxsim-data-meta>.qxsim-action{margin-left:auto}
.qxsim-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:12px 0 4px}
.qxsim-metric{display:flex;flex-direction:column;gap:2px;min-width:0;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.qxsim-metric>span{color:var(--muted);font-size:12px}
.qxsim-metric>strong{font-size:18px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.qxsim-metric>small{color:var(--muted);font-size:11px}
.qxsim-metric[data-over=true]>strong{color:var(--danger)}
.qxsim-data-grid.qxsim-save-members{--columns:minmax(88px,.9fr) minmax(92px,.9fr) minmax(120px,1.4fr) 88px}
.qxsim-default-value{white-space:normal!important;overflow-wrap:anywhere;line-height:1.5!important;padding:5px 0}
.qxsim-detail-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.qxsim-save-empty{gap:10px;text-align:center;overflow-wrap:anywhere}
/* One element type for the entire save list. */
.qxsim-save-entry{display:grid;grid-template-columns:minmax(86px,1fr) minmax(96px,1fr) minmax(150px,2fr) 88px auto;align-items:end;gap:12px;padding:12px;margin-bottom:12px;background:var(--panel);border-block:1px solid var(--line)}
.qxsim-save-entry .qxsim-field>:is(code,span):last-child{min-height:32px;display:flex;align-items:center;overflow-wrap:anywhere}
.qxsim-save-entry code{color:var(--accent)}
.qxsim-entry-label{display:none}
@container(max-width:820px){
 .qxsim-save-entry{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
 .qxsim-save-entry>.qxsim-field:nth-child(3){grid-column:1/-1}
 .qxsim-save-entry>.qxsim-action{justify-self:start}
 .qxsim-entry-label{display:block;color:var(--muted);font-size:11px;font-weight:400;line-height:1.4}
 .qxsim-data-grid.qxsim-save-members .qxsim-data-head{display:grid}
 .qxsim-data-grid.qxsim-save-members .qxsim-data-row{grid-template-columns:var(--columns);gap:6px 8px}
 .qxsim-data-grid.qxsim-save-members .qxsim-data-row>*{grid-column:auto!important;grid-row:auto!important}
}
@container(max-width:680px){
 .qxsim-data-grid.qxsim-save-members{--columns:minmax(78px,.8fr) minmax(0,1.2fr)}
}
@container(max-width:560px){
 .qxsim-metrics{gap:5px}.qxsim-metric{padding:8px;overflow-wrap:anywhere}
 .qxsim-save-detail .qxsim-data-meta{gap:10px}
 .qxsim-data-meta>.qxsim-action{margin-left:0;justify-content:center}
}
@container(max-width:520px){
 .qxsim-dict-row{grid-template-columns:minmax(0,1fr) 28px;grid-auto-rows:auto}
 .qxsim-dict-row>.qxsim-dict-sep{display:none}
 .qxsim-dict-row>:nth-child(3){grid-column:1;grid-row:2}
 .qxsim-dict-row>.qxsim-iconbtn{grid-column:2;grid-row:1}
}
`
