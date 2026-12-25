export const EDITOR_LAYOUT_CSS = `
.qxsim{--accent:var(--action-primary-hover);--tint:#eaf1ff;--tint-hover:#dce8ff}
.qxsim[data-theme=dark]{--accent:#9ec0ff;--tint:#1b3052;--tint-hover:#25406b}
.qxsim-editor-nav,.qxsim-brand,.qxsim-actions,.qxsim-io,.qxsim-toolbar-center,.qxsim-picker-query{display:flex;align-items:center;gap:7px;min-width:0}
.qxsim-toolbar{display:grid;grid-template-columns:minmax(0,1fr) max-content minmax(max-content,1fr);align-items:center;gap:12px;position:relative;z-index:12;flex:none;padding:7px 14px;border-bottom:1px solid var(--line);background:var(--panel)}
.qxsim-brand{gap:8px;padding:0 4px 0 0;border:0;background:transparent;text-align:left}
.qxsim-brand:hover strong{color:var(--accent)}
.qxsim-brand>img,.qxsim-toolbar button svg{flex:none}
.qxsim-brand>span{min-width:0}
.qxsim-brand strong,.qxsim-brand small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qxsim-brand strong{font-size:14px}.qxsim-brand small{color:var(--muted);font-size:11px}
.qxsim-io>.qxsim-action{flex:none}
.qxsim-io:has(.qxsim-reload) .qxsim-brand{flex-shrink:2;min-width:35px}
.qxsim-io:has(.qxsim-reload) .qxsim-workspace-save{flex-shrink:1}
.qxsim-reload-notice{position:absolute;top:calc(100% + 6px);left:10px;max-width:calc(100% - 20px);padding:7px 12px;border:1px solid var(--line);border-left:3px solid var(--blue);border-radius:6px;background:var(--panel);box-shadow:0 3px 12px #0002;overflow-wrap:anywhere;pointer-events:none}
.qxsim-io .qxsim-action.qxsim-workspace-save{height:auto;min-height:32px;min-width:0;max-width:min(280px,calc(100% - 122px));justify-content:flex-start;gap:7px;padding:3px 8px;text-align:left;background:var(--panel2);border-color:var(--line)}
.qxsim-workspace-text{display:flex;flex-direction:column;min-width:0;line-height:1.3;font-weight:400}
.qxsim-workspace-file,.qxsim-workspace-dir{display:block;min-width:0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.qxsim-workspace-file{font-size:12px;font-weight:650;color:var(--text)}
.qxsim-workspace-dir{font-size:10px;color:var(--muted);direction:rtl;text-align:left}
.qxsim .qxsim-workspace-save:hover .qxsim-workspace-file{color:var(--accent)}
.qxsim-io .qxsim-workspace-save:not(:disabled):hover{background:var(--hover);border-color:var(--blue)}
.qxsim-io .qxsim-workspace-save:not(:disabled):active{background:color-mix(in srgb,var(--blue) 16%,var(--input))}
.qxsim-actions{justify-content:flex-end}.qxsim-io{gap:3px}.qxsim-io .qxsim-action,.qxsim-actions .qxsim-iconbtn{border-color:transparent;background:transparent;padding-inline:7px}
.qxsim .qxsim-guid-link,.qxsim .qxsim-combined,.qxsim [data-quick-start-target=export]{color:var(--accent)}
.qxsim [data-quick-start-target=export]{background:var(--tint);border-color:color-mix(in srgb,var(--blue) 40%,var(--line))}
.qxsim .qxsim-quick-controls>.qxsim-action{min-height:38px}
.qxsim-export-warnings{flex:none;max-height:25%;overflow:auto;padding:7px 14px;border-bottom:1px solid var(--line);background:var(--panel2);font-size:12px}
.qxsim-export-warnings summary{cursor:pointer}.qxsim-export-warnings li{overflow-wrap:anywhere}
.qxsim-play svg{fill:currentColor}
.qxsim-editor-nav{padding:3px;gap:2px;background:var(--panel2);border-radius:8px}
.qxsim-editor-nav>button,.qxsim-pane-switch button{display:flex;align-items:center;justify-content:center;gap:7px;height:31px;padding:0 16px;border:0;border-radius:6px;background:transparent;color:var(--text);white-space:nowrap}
.qxsim-editor-nav>button:hover,.qxsim-pane-switch button:hover{color:var(--text);background:var(--hover)}
.qxsim-editor-nav>button.active,.qxsim-pane-switch button[aria-pressed=true]{color:var(--accent);background:var(--tint);font-weight:600}
.qxsim-center{container:canvas / inline-size}
.qxsim-toolbar-center{flex:none;flex-wrap:wrap;gap:6px;padding:7px 12px;background:var(--panel);border-bottom:1px solid var(--line)}
.qxsim-toolbar-center select.qxsim-control{width:auto;min-width:0;max-width:32%;padding-inline:5px;font-size:12px;border-color:transparent;background:var(--panel2);text-overflow:ellipsis}
.qxsim-toolbar-center .qxsim-stage-tools{display:flex;align-items:center;gap:6px;margin-left:auto;flex:0 0 auto}
.qxsim-toolbar-center select.zoom{margin-left:0;max-width:82px}
.qxsim-toolbar-center .qxsim-device-switch{border:0;background:var(--panel2)}
.qxsim-device-switch button{display:flex;align-items:center;gap:5px}
.qxsim-toolbar-center .qxsim-device-switch button.active{background:var(--panel);box-shadow:0 1px 4px var(--shadow);color:var(--accent)}
@container canvas (max-width:620px){
 .qxsim-toolbar-center{padding:6px;gap:4px;font-size:12px}
 .qxsim-toolbar-center select.qxsim-control{font-size:11px;padding-inline:2px;max-width:90px}
 .qxsim-toolbar-center select.ratio{width:120px;max-width:30%}.qxsim-toolbar-center select.zoom{width:64px}
 .qxsim-toolbar-center .qxsim-device-switch button{padding:0 7px}.qxsim-device-switch button svg{display:none}
 .qxsim-toolbar-center .qxsim-stage-tools{gap:4px}
}
@container canvas (max-width:440px){
 .qxsim-toolbar-center{display:grid;grid-template-columns:auto minmax(0,1fr) auto;padding:4px 6px}
 .qxsim-toolbar-center .qxsim-device-switch{grid-area:1/1;justify-self:start}
 .qxsim-toolbar-center select.ratio{grid-area:1/2;width:100%;max-width:134px}
 .qxsim-toolbar-center select.zoom{grid-area:1/3;justify-self:end}
 .qxsim-toolbar-center select.qxsim-control:not(.zoom):not(.ratio){grid-area:2/1/3/3;width:100%;max-width:100%}
 .qxsim-toolbar-center .qxsim-stage-tools{grid-area:2/3/3/4;margin-left:0;justify-self:end}
}
.qxsim-dropdown{position:relative}.qxsim-dropdown .qxsim-iconbtn{display:grid;place-items:center}
.qxsim-popover{position:absolute;top:calc(100% + 6px);right:0;background:var(--panel);padding:6px;border-radius:8px;border:1px solid var(--line);box-shadow:0 8px 30px #0e244424;max-height:calc(100vh - 130px);overflow-y:auto}
.qxsim-popover>button,.qxsim-archives button{border:0;display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:7px 10px;text-align:left;border-radius:5px;background:transparent}
.qxsim-popover>button:hover,.qxsim-archives button:hover,.qxsim-archives button[aria-current=true]{background:var(--hover)}
.qxsim-popover .qxsim-combined{font-weight:650;background:color-mix(in srgb,var(--blue) 8%,var(--panel))}
.qxsim-settings-menu{width:228px}.qxsim-language,.qxsim-theme{width:100%;margin-top:5px}
.qxsim-export-menu{width:min(328px,96cqi)}
.qxsim-export-menu>.qxsim-export-backup{margin-top:6px;background:var(--panel2);font-weight:550}
.qxsim-export-backup svg:last-child{margin-left:auto;color:var(--muted)}
.qxsim-export-menu>.qxsim-export-backup:hover{background:var(--tint);color:var(--accent)}
.qxsim-export-label{min-width:0;line-height:1.35;text-align:left;white-space:normal;overflow-wrap:anywhere}
.qxsim-export-menu .qxsim-export-row{display:flex;align-items:center;gap:8px;min-height:36px;margin-top:4px;padding:8px 4px 4px 10px;border-top:1px solid var(--line);border-radius:5px}
.qxsim-export-row:hover{background:var(--hover)}
.qxsim-export-row>.qxsim-export-label{flex:1}
.qxsim-export-formats{display:flex;flex:0 0 auto;gap:4px}
.qxsim-export-formats button{min-height:26px;padding:0 7px;border:1px solid var(--line);border-radius:5px;background:var(--input);font-size:11px;font-weight:600}
.qxsim-export-formats button:hover{border-color:var(--blue);background:var(--hover)}
.qxsim-picker-query input{min-width:0;flex:1}
.qxsim-picker .qxsim-archives{margin-top:12px;max-height:50vh;overflow:auto}
.qxsim-archives button{flex-direction:column;gap:2px;align-items:flex-start;overflow-wrap:anywhere}
.qxsim-archives small{color:var(--muted)}.qxsim-picker footer{gap:8px}.qxsim-picker [role=alert]{color:var(--danger)}
.qxsim-pane-switch{display:none}.qxsim-inspector,.qxsim-tree{min-width:0;overflow:auto}
.qxsim-inspector-scroll,.qxsim-tree-scroll{min-height:100px}
.qxsim-node-id{overflow-wrap:anywhere;font-size:12px}.qxsim-node-id code{color:var(--text);font-weight:600}
.qxsim .qxsim-guid-link,.qxsim-guid-auto{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:7px 8px;border:0;border-radius:5px;font-weight:550;background:color-mix(in srgb,var(--blue) 9%,var(--panel));width:100%;cursor:pointer}
.qxsim-guid-auto input{accent-color:var(--action-primary);margin:0;width:15px;height:15px}.qxsim-guid-auto small{font-weight:400;color:var(--muted)}
.qxsim .qxsim-guid-link:hover,.qxsim-guid-auto:hover{background:color-mix(in srgb,var(--blue) 15%,var(--panel))}
.qxsim-inspector-head .qxsim-note{margin-top:6px;overflow-wrap:anywhere}
.qxsim-status{overflow-wrap:anywhere}.qxsim-stage-label{white-space:nowrap;overflow:hidden}
.qxsim .qxsim-asset-switch,.qxsim .qxsim-tabs{border-radius:8px}
.qxsim .qxsim-asset-switch button,.qxsim .qxsim-tabs button{border-radius:5px}
@container(max-width:1420px){
 .qxsim:lang(en) .qxsim-io .qxsim-action:not(.qxsim-workspace-save) span{display:none}
 .qxsim:lang(en) .qxsim-tree .qxsim-add-toggle svg{display:none}
}
@container(max-width:1180px){
 .qxsim-main{grid-template-columns:218px minmax(0,1fr) 295px}.qxsim-action{padding-inline:8px}
 .qxsim-toolbar{padding-inline:10px;gap:6px}.qxsim-editor-nav>button{padding:0 10px}
 .qxsim-io .qxsim-action:not(.qxsim-workspace-save) span,.qxsim-actions [data-quick-start-target=save] span{display:none}
 .qxsim-io .qxsim-action.qxsim-workspace-save{max-width:min(240px,calc(100% - 82px))}
 .qxsim-device-switch button{padding:0 7px}.qxsim-workspace{padding-inline:12px}.qxsim-asset-switch button{font-size:11px}
}
@container(max-width:1040px){
 .qxsim:lang(en) .qxsim-editor-nav>button svg{display:none}
 .qxsim:lang(en) .qxsim-editor-nav>button{padding-inline:6px}
}
@container(max-width:925px){
 .qxsim-main{grid-template-columns:minmax(0,1fr) 285px;grid-template-rows:auto minmax(0,1fr)}
 .qxsim-center{grid-area:1/1/3/2}.qxsim-tree,.qxsim-inspector{grid-area:2/2/3/3;border:0;border-left:1px solid var(--line)}
 .qxsim-pane-switch{grid-area:1/2/2/3;display:flex;background:var(--panel);border-bottom:1px solid var(--line);border-left:1px solid var(--line)}
 .qxsim-pane-switch button{flex:1;height:35px}
 .qxsim-main[data-pane=tree] .qxsim-inspector,.qxsim-main[data-pane=properties] .qxsim-tree{display:none}
 .qxsim-status .spacer+span,.qxsim-editor-nav>button svg,.qxsim-actions [data-quick-start-target=export] svg:first-child{display:none}
 .qxsim-toolbar-center{gap:4px;padding-inline:6px}.qxsim-toolbar-center select.qxsim-control{padding-inline:2px}
 .qxsim-toolbar .qxsim-action{padding-inline:6px;gap:4px}.qxsim-actions,.qxsim-io{gap:4px}
 .qxsim-brand{padding-right:6px;gap:5px}.qxsim-editor-nav>button{padding-inline:8px}
 .qxsim-io .qxsim-action.qxsim-workspace-save{max-width:min(220px,calc(100% - 78px));gap:6px;padding-inline:7px}
}
@container(max-width:800px){
 .qxsim-toolbar{grid-template-columns:minmax(0,1fr) auto;gap:5px;padding-inline:8px}
 .qxsim-actions .qxsim-dropdown{position:static}.qxsim-actions .qxsim-popover{right:8px;top:100%}
 .qxsim-toolbar .qxsim-action,.qxsim-editor-nav,.qxsim-brand strong{font-size:12px}.qxsim-editor-nav>button{padding-inline:5px}
 .qxsim-io{grid-column:1/-1}.qxsim-brand{margin-right:0;border:0}.qxsim-editor-nav{justify-self:start}
 .qxsim-io .qxsim-action:not(.qxsim-workspace-save){padding-inline:4px}
 .qxsim-io .qxsim-action.qxsim-workspace-save{max-width:min(300px,calc(100% - 118px));gap:7px;padding-inline:8px}
 .qxsim-io>.qxsim-action:last-child{margin-left:auto}
}
@container(max-width:705px){
 .qxsim-toolbar{grid-template-columns:minmax(0,1fr) auto;gap:5px;padding:5px 8px}
 .qxsim-io{grid-column:1/-1}.qxsim-brand{margin-right:0;border:0}.qxsim-io .qxsim-action:not(.qxsim-workspace-save) span{display:inline}
 .qxsim-editor-nav{justify-self:start}.qxsim-toolbar-center{padding-block:4px}
 .qxsim-footer{gap:5px;font-size:10px;padding-inline:5px}.qxsim-footer button{padding-inline:2px}
}
@container(max-width:560px){
 .qxsim-main{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(80px,36%) auto minmax(0,1fr)}
 .qxsim-center{grid-area:1/1}.qxsim-pane-switch{grid-area:2/1}.qxsim-tree,.qxsim-inspector{grid-area:3/1}
 .qxsim-workspace{padding:24px 6px 2px}.qxsim-status:not(.error){display:none}
 .qxsim-toolbar-center{font-size:12px}.qxsim-editor-nav>button{padding-inline:4px}
 .qxsim-actions [data-quick-start-target=export] svg{display:none}.qxsim-toolbar .qxsim-action{padding-inline:5px}
 .qxsim-modal.qxsim-picker{padding:14px}.qxsim-footer .qxsim-quick-button{padding-inline:6px}
}
@container(max-width:440px){
 .qxsim-workspace-dir{display:none}
 .qxsim-io .qxsim-action.qxsim-reload span{display:none}
}
@container(max-width:490px){
 .qxsim-brand small{display:none}
 .qxsim:lang(en) .qxsim-editor-nav>button span{display:none}
 .qxsim:lang(en) .qxsim-editor-nav>button svg{display:block}
 .qxsim:lang(en) .qxsim-editor-nav>button{width:34px}
}
@container(max-width:370px){.qxsim-io .qxsim-action:not(.qxsim-workspace-save) span,.qxsim-actions .qxsim-play svg{display:none}.qxsim-editor-nav>button{padding-inline:3px}.qxsim-actions{gap:1px}.qxsim-io .qxsim-action.qxsim-workspace-save{max-width:calc(100% - 80px)}}
`
