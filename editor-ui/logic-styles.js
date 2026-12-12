import { DATA_FORM_CSS } from './logic-data-styles.js'

export const LOGIC_PAGE_CSS = `
.qxsim-server-logic{flex:1;min-height:0;min-width:0;display:grid;grid-template-columns:clamp(224px,21cqi,284px) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);background:var(--panel2);font-size:13px}
.qxsim-logic-scope,.qxsim-logic-tabs{display:flex;align-items:stretch;background:var(--panel);border-bottom:1px solid var(--line);gap:6px;padding:0 12px;flex:none;min-width:0;overflow:auto}
.qxsim-logic-scope{grid-column:1/-1;justify-content:center}
.qxsim-logic-scope button,.qxsim-logic-tabs button{color:var(--muted);display:flex;align-items:center;justify-content:center;gap:7px;min-height:42px;white-space:nowrap;border:0;border-bottom:2px solid transparent;padding:0 16px;background:none;font-weight:600;font-size:13px}
.qxsim-logic-tabs{gap:3px;padding:0 6px}.qxsim-logic-tabs button{padding:0 7px;font-size:12px;flex:1 0 auto}
.qxsim-logic-tabs[data-catalog=true]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0;padding:5px 6px}
.qxsim-logic-tabs[data-catalog=true] button{min-height:34px;white-space:normal;line-height:1.3;padding:3px 2px;border:0;border-radius:5px}
.qxsim-logic-tabs[data-catalog=true] button[aria-selected=true]{background:var(--tint)}
.qxsim-logic-scope button:hover,.qxsim-logic-tabs button:hover,.qxsim-logic-nav button:hover{background:var(--hover);color:var(--text)}
.qxsim-server-logic button[aria-selected=true]{color:var(--accent);border-bottom-color:var(--accent)}
.qxsim-logic-sidebar,.qxsim-logic-content{display:flex;flex-direction:column;min-width:0;min-height:0}
.qxsim-logic-sidebar{background:var(--panel);border-right:1px solid var(--line)}
.qxsim-graph-options>.qxsim-switch-row,.qxsim-sidebar-heading,.qxsim-logic-breadcrumb,.qxsim-logic-title,.qxsim-logic-add{display:flex;align-items:center;gap:10px;justify-content:space-between;background:var(--panel);border-bottom:1px solid var(--line);min-height:46px;padding:7px 14px;flex:none}
.qxsim-graph-options>.qxsim-switch-row,.qxsim-sidebar-heading{font-weight:600;margin:0}
.qxsim-graph-options .qxsim-player-count select{flex:0 0 76px}
@container(max-width:870px){.qxsim-logic-scope button{padding-inline:8px}.qxsim-logic-scope svg{display:none}}
.qxsim-logic-breadcrumb>span,.qxsim-logic-title span{color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.qxsim-logic-breadcrumb strong,.qxsim-logic-nav span,.qxsim-logic-nav strong,.qxsim-logic-nav small{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.qxsim-logic-breadcrumb strong{flex:1}.qxsim-logic-content>.qxsim-logic-tabs button{flex:none;padding:0 16px}
.qxsim-logic-title,.qxsim-logic-add{border:0;border-top:1px solid var(--line);min-height:50px;flex-wrap:wrap}
.qxsim-logic-add{padding:10px;gap:6px}.qxsim-logic-add .qxsim-action{flex:1 1 100%;justify-content:center}
.qxsim-logic-nav,.qxsim-logic-wrap{flex:1;min-height:0;overflow:auto;padding:10px 8px}
.qxsim-logic-nav>strong{display:block;color:var(--muted);padding:10px;font-size:12px}
.qxsim-logic-nav button{display:flex;gap:10px;width:100%;border:0;border-radius:6px;padding:12px;align-items:center;background:transparent;text-align:left}
.qxsim-logic-nav span{flex:1}.qxsim-logic-nav strong,.qxsim-logic-nav small{display:block}.qxsim-logic-nav small{color:var(--muted);margin-top:4px;font-size:11px}
.qxsim-logic-nav button[aria-current=true]{background:var(--tint);color:var(--accent)}
.qxsim-logic-nav i{border-radius:50%;width:7px;height:7px;background:#148977;flex:none}
.qxsim-rule-folder+.qxsim-rule-folder{margin-top:3px}
.qxsim-rule-folder .qxsim-folder-toggle{gap:7px;padding:9px 8px;font-weight:600}
.qxsim-folder-toggle svg:first-child{color:var(--muted)}.qxsim-folder-toggle[aria-expanded=true] svg+svg{color:var(--accent)}
.qxsim-folder-toggle small{margin:0 3px 0 0;font-size:12px;font-weight:500;font-variant-numeric:tabular-nums}
.qxsim-folder-rules{margin:1px 0 5px 15px;padding-left:8px;border-left:1px solid var(--line)}
.qxsim-folder-rules button{padding:8px 9px;gap:8px}.qxsim-folder-rules small{margin-top:2px}
.qxsim-folder-rules .qxsim-rule-number{margin:0;flex:none;font-variant-numeric:tabular-nums}
.qxsim-folder-rules button[aria-current=true] small{color:inherit}
.qxsim-logic-wrap{padding:24px 28px}.qxsim-logic-empty{display:grid;gap:12px;justify-items:center;color:var(--muted);padding:48px 12px}
.qxsim-logic-error{padding:8px 14px;color:var(--danger);background:var(--panel);font-size:12px;overflow-wrap:anywhere;max-height:100px;overflow:auto}
.qxsim-server-logic .qxsim-iconbtn{display:grid;place-items:center;flex:none;width:28px;height:28px;border:0;background:transparent;color:inherit}
.qxsim-server-logic .qxsim-iconbtn:disabled{opacity:.36}.qxsim-server-logic .qxsim-iconbtn:hover:not(:disabled){background:var(--hover);border-radius:5px}
.qxsim-server-logic .qxsim-field{margin:0;min-width:0;display:flex;flex-direction:column;gap:5px}
.qxsim-server-logic .qxsim-field-label{color:var(--muted);font-size:12px}
.qxsim-server-logic :is(input[type=text],input[type=number],select,textarea),.qxsim-logic-target{width:100%;min-width:0;height:32px;padding:0 8px;border:1px solid var(--line);border-radius:5px;background-color:var(--input);color:var(--text);font-size:13px}
.qxsim-server-logic input[aria-invalid=true]{border-color:var(--danger)}.qxsim-logic-target{display:flex;align-items:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.qxsim-logic-fields,.qxsim-input-port,.qxsim-logic-rowfield{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:12px}
.qxsim-logic-fields .wide,.qxsim-query-chain{grid-column:1/-1}.qxsim-logic-fields>.qxsim-switch-row{align-self:end;min-height:32px;margin:0;font-size:12px;gap:6px}
.qxsim-vector3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}.qxsim-type-fields{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.qxsim-var-card{max-width:960px;margin:0 auto}.qxsim-var-card>.qxsim-logic-fields{margin-bottom:16px}
.qxsim-section-heading,.qxsim-data-foot,.qxsim-save-run{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.qxsim-section-heading{margin:24px 0 10px}.qxsim-section-heading span{color:var(--muted);font-size:12px}
.qxsim-save-run{align-items:end}.qxsim-save-run>.qxsim-field:first-child{flex:1 1 190px}.qxsim-save-run>.qxsim-field:nth-child(2){width:110px}.qxsim-save-run .qxsim-switch-row{margin:0;gap:12px;height:32px}
.qxsim-schema-use{margin-top:10px;color:var(--muted);font-size:12px;overflow-wrap:anywhere}
.qxsim-template-compare{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-top:20px}.qxsim-template-compare .qxsim-field{min-width:160px}.qxsim-template-compare output{line-height:32px;color:#148977;overflow-wrap:anywhere}.qxsim-template-compare output[data-conflict=true],.qxsim-save-entry[data-conflict=true]{color:var(--danger)}
.qxsim-data-grid{--columns:minmax(90px,1fr) minmax(152px,1fr) minmax(104px,1fr) 28px;border-block:1px solid var(--line);margin-bottom:12px;background:var(--panel)}
.qxsim-members.save{--columns:minmax(90px,1fr) minmax(146px,1fr) minmax(94px,1fr) 88px 28px}
.qxsim-catalog-grid{--columns:38px minmax(0,1fr) minmax(100px,1fr) 84px}
.qxsim-catalog-tools{display:flex;align-items:center;min-height:32px;justify-content:flex-end}
.qxsim-catalog-grid .qxsim-data-row>div{min-width:0}.qxsim-output-pin,.qxsim-input-port .qxsim-field-label{overflow-wrap:anywhere}
.qxsim-data-head,.qxsim-data-row{display:grid;align-items:start;grid-template-columns:var(--columns);gap:10px;padding:10px 12px}
.qxsim-data-head{font-size:12px;color:var(--muted);background:color-mix(in srgb,var(--panel) 65%,var(--line))}
.qxsim-data-row+.qxsim-data-row{border-top:1px solid var(--lineSoft)}.qxsim-data-row>span,.qxsim-data-row>code{line-height:32px;font-variant-numeric:tabular-nums}
.qxsim-data-row code{font-size:12px;color:var(--accent)}
.qxsim-save-size{margin-right:auto;color:var(--muted);font-size:12px;min-width:180px;font-variant-numeric:tabular-nums}
.qxsim-save-size progress{display:block;width:100%;height:6px;accent-color:var(--accent);margin-top:4px}.qxsim-save-size[data-over=true]{color:var(--danger)}
.qxsim-logic-wrap[data-graph=true]{background-image:radial-gradient(circle,var(--line) 1px,transparent 1px);background-size:18px 18px;padding:32px}
.qxsim-logic-rule:not([hidden]){max-width:950px;margin:0 auto;display:grid;grid-template-columns:minmax(218px,.82fr) minmax(375px,1.5fr);align-items:start;gap:56px;--wire:color-mix(in srgb,var(--accent) 55%,var(--muted))}
.qxsim-event-node,.qxsim-logic-action{position:relative;min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:0 3px 10px #1020420b}
.qxsim-node-bar{display:flex;align-items:center;gap:7px;min-height:42px;padding:6px 12px;font-weight:600;background:color-mix(in srgb,var(--accent) 12%,var(--panel));color:var(--accent);border-radius:7px 7px 0 0}
.qxsim-event-node .qxsim-node-bar{color:var(--text);background:color-mix(in srgb,#df8834 20%,var(--panel))}.qxsim-event-node .qxsim-node-bar>svg{color:#d17a21}
.qxsim-node-bar .qxsim-switch-row{display:flex;gap:6px;margin:0 0 0 auto;align-items:center;font-size:11px;font-weight:400}
.qxsim-node-bar select{flex:1;background:transparent;color:inherit;border:0;height:30px;font-weight:600}.qxsim-node-bar option{background:var(--panel);color:var(--text)}
.qxsim-node-body{padding:14px}.qxsim-event-node .qxsim-node-body{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
.qxsim-event-node:after,.qxsim-logic-action:before{content:'';position:absolute;background:var(--wire);height:10px;width:10px;border:2px solid var(--panel);border-radius:50%;top:15px;z-index:1}
.qxsim-event-node:after{right:-7px}.qxsim-logic-action:before{left:-7px}
.qxsim-action-flow{position:relative;min-width:0}.qxsim-action-flow:before,.qxsim-logic-action:after{content:'';position:absolute;top:21px;left:-29px;width:30px;border-top:2px solid var(--wire)}
.qxsim-action-flow:before{left:-56px}.qxsim-logic-action:not(:nth-last-child(2)):after{height:calc(100% + 33px);border-left:2px solid var(--wire)}
.qxsim-logic-action+.qxsim-logic-action{margin-top:30px}.qxsim-logic-actions-foot{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
.qxsim-server-logic .qxsim-logic-json{align-self:end;min-height:52px;resize:vertical;padding:7px;font:12px/1.5 ui-monospace,Consolas,monospace}
.qxsim-output-pin,.qxsim-pin-title{display:flex;align-items:center;gap:6px;color:#148977;font-weight:600;font-size:12px}.qxsim-output-pin{justify-content:flex-end;color:var(--muted)}
.qxsim-query-route{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.qxsim-query-route>.qxsim-pin-title+.qxsim-pin-title:before{content:'';border-top:1px solid currentColor;width:18px}
.qxsim-assemble{border-color:#9466bb;grid-template-columns:minmax(0,1fr)}.qxsim-assemble .qxsim-logic-target{align-self:end}.qxsim-assemble :is(.qxsim-field-label,.qxsim-pin-title){overflow-wrap:anywhere}
.qxsim-pin-title[data-kind=compute]{color:#9466bb}.qxsim-query-chain{display:grid;gap:9px;border-left:2px solid #148977;padding-left:12px}.qxsim-query-step{display:flex;align-items:center;gap:8px}.qxsim-query-step>*{flex:1;min-width:0}.qxsim-param-row{display:flex;gap:8px;align-items:center}.qxsim-param-row>.qxsim-input-port{flex:1;min-width:0}
@container(max-width:970px){
 .qxsim-logic-wrap,.qxsim-logic-wrap[data-graph=true]{padding:16px}.qxsim-logic-rule:not([hidden]){grid-template-columns:minmax(0,1fr);gap:24px;padding-left:22px}
 .qxsim-action-flow:before{display:none}.qxsim-event-node:after{left:-7px;right:auto}.qxsim-event-node:before{content:'';position:absolute;left:-18px;top:21px;height:calc(100% + 26px);width:18px;border:solid var(--wire);border-width:2px 0 0 2px}
 .qxsim-logic-action:after{left:-18px;width:18px}.qxsim-data-head,.qxsim-data-row{gap:6px;padding:8px}
}
@container(max-width:820px){
 .qxsim-data-grid .qxsim-data-head{display:none}.qxsim-data-row{grid-template-columns:repeat(2,minmax(0,1fr)) 28px;gap:8px}
 .qxsim-data-row>.qxsim-iconbtn{grid-column:3;grid-row:1}
}
@container(max-width:680px){
 .qxsim-server-logic{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr)}.qxsim-logic-scope{justify-content:start;padding:0 5px;gap:2px}.qxsim-logic-scope button{flex:1 0 0;white-space:normal;font-size:12px;gap:4px;padding:4px;min-width:0;overflow-wrap:anywhere}.qxsim-logic-scope svg{display:none}
  .qxsim-logic-sidebar{border-right:0;border-bottom:1px solid var(--line)}.qxsim-logic-nav{flex:auto;display:flex;gap:5px;overflow:auto;padding:4px;max-height:62px}.qxsim-logic-nav:empty{display:none}.qxsim-logic-nav button{flex:0 0 150px;padding:6px}
 .qxsim-logic-nav[data-graph=true]:not(:empty){display:block;max-height:clamp(84px,20vh,160px)}
 .qxsim-logic-nav[data-player=true]{display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);max-height:124px;align-items:center}
 .qxsim-logic-nav[data-player=true]>strong{max-width:104px;white-space:normal;padding:4px 8px}
 .qxsim-logic-nav[data-player=true]>div{display:flex;gap:4px;overflow-x:auto}
 .qxsim-logic-nav[data-player=true] button{width:auto;flex-basis:auto;min-width:100px;max-width:100%}
 .qxsim-folder-rules button>span{display:flex;align-items:baseline;gap:8px}.qxsim-folder-rules small{margin:0;flex-shrink:2}
 .qxsim-logic-scope button span{text-wrap:balance}
 .qxsim-graph-options{display:grid;grid-template-columns:1fr 1fr}.qxsim-graph-options>label{min-width:0;gap:6px;font-size:12px}.qxsim-graph-options .qxsim-player-count select{flex-basis:58px}
 .qxsim-logic-add .qxsim-action{flex:1 1 0;min-width:0;height:auto;min-height:32px;align-self:stretch;white-space:normal;line-height:1.3;font-size:12px;padding:4px;overflow-wrap:anywhere}.qxsim-logic-breadcrumb,.qxsim-graph-options>label,.qxsim-logic-add{min-height:38px;padding:4px 8px}
 .qxsim-logic-wrap,.qxsim-logic-wrap[data-graph=true]{padding:12px}.qxsim-logic-fields,.qxsim-input-port,.qxsim-logic-rowfield{grid-template-columns:minmax(0,1fr)}.qxsim-logic-title{padding:5px 8px;min-height:44px}
 .qxsim-node-bar{padding-inline:8px;gap:3px}.qxsim-node-body{padding:10px}.qxsim-data-row{grid-template-columns:minmax(0,1fr) 28px}.qxsim-data-row>.qxsim-iconbtn{grid-column:2}.qxsim-data-row>:not(.qxsim-iconbtn){grid-column:1;grid-row:auto}
}
@container(max-width:820px){
 .qxsim-catalog-grid .qxsim-data-row{grid-template-columns:24px minmax(0,1fr) minmax(0,1fr) 84px;align-items:center}
 .qxsim-catalog-grid .qxsim-catalog-tools{grid-column:4;grid-row:1}
}
@container(max-width:680px){
 .qxsim-logic-nav>strong{flex:none;align-self:center}.qxsim-catalog-grid .qxsim-data-row{grid-template-columns:24px minmax(0,1fr) 84px}
 .qxsim-catalog-grid .qxsim-data-row>div:nth-child(2){grid-column:2}.qxsim-catalog-grid .qxsim-data-row>.qxsim-catalog-tools{grid-column:3;grid-row:1}
 .qxsim-catalog-grid .qxsim-data-row>input,.qxsim-catalog-grid .qxsim-data-row>select,.qxsim-catalog-grid.signal .qxsim-data-row>select:last-of-type{grid-column:2/-1}
}
${DATA_FORM_CSS}
`
