import { EDITOR_CHECKER } from '../studio/constants.js'

export const UI_WORKBENCH_CSS = `
:is(.qxsim-main,.qxsim-export-preview){--qwb-brand:var(--action-primary);--qwb-tint:color-mix(in srgb,var(--blue) 10%,var(--panel));--qwb-soft:color-mix(in srgb,var(--line) 62%,var(--panel));--qwb-fill:var(--panel2);--qwb-desk:#ebeff5;--qwb-dot:#cfd6e0;--qwb-ring:color-mix(in srgb,var(--blue) 26%,transparent);--qwb-danger:#bc4242;--qwb-shadow:0 8px 24px #1223391f;font-variant-numeric:tabular-nums}
.qxsim[data-theme=dark] :is(.qxsim-main,.qxsim-export-preview){--qwb-brand:#a5c8ff;--qwb-tint:color-mix(in srgb,var(--blue) 17%,var(--panel));--qwb-soft:color-mix(in srgb,var(--line) 66%,var(--panel));--qwb-desk:#0d121b;--qwb-dot:#263042;--qwb-ring:color-mix(in srgb,var(--blue) 34%,transparent);--qwb-danger:#ff9797;--qwb-shadow:0 10px 28px #0006}
.qxsim-main .qxsim-tree>.qxsim-pane-head{height:46px;flex:0 0 46px;justify-content:flex-start;gap:4px;padding:0 10px;border-bottom:0}
.qxsim-main .qxsim-pane-title{font-size:13px;font-weight:650}
.qxsim-main .qxsim-add-toggle{height:28px;background:var(--tint);border:0;color:var(--accent);padding:0 7px;margin-left:auto;gap:3px}
.qxsim-main .qxsim-add button{display:flex;align-items:center;justify-content:center;gap:4px}
.qxsim-main .qxsim-pane-head .qxsim-muted{font-size:11px}
.qxsim-main .qxsim-asset-switch{margin:0 12px 10px;padding:3px;gap:2px;border:0;border-radius:9px;background:var(--qwb-fill)}
.qxsim-main .qxsim-asset-switch button{height:28px;border-radius:6px;background:transparent;color:var(--muted);font-size:12px}
.qxsim-main .qxsim-asset-switch button:hover{background:transparent;color:var(--text)}
.qxsim-main .qxsim-asset-switch button.active{background:var(--panel);color:var(--qwb-brand);box-shadow:0 1px 3px #151f3021,0 0 0 1px #75839714}
.qxsim[data-theme=dark] .qxsim-main .qxsim-asset-switch button.active{background:#2b3544;color:#a8c6ff;box-shadow:none}
.qxsim-main .qxsim-search{height:34px;margin:0 12px 10px;padding:0 10px;gap:8px;border:0;border-radius:8px;background:var(--qwb-fill);color:var(--muted);font-size:14px}
.qxsim-main .qxsim-search:focus-within{box-shadow:0 0 0 2px var(--qwb-ring)}
.qxsim-main .qxsim-search input{color:var(--text);font-size:12px}
.qxsim-main .qxsim-search input::placeholder{color:var(--muted)}
.qxsim-main .qxsim-search button{width:22px;height:22px;border-radius:5px}
.qxsim-main .qxsim-search button:hover{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-tree-scroll{padding:2px 8px 8px}
.qxsim-main .qxsim-row{height:32px;gap:7px;padding-right:6px;border:0;border-radius:6px;color:var(--text);font-size:12px}
.qxsim-main .qxsim-row:hover{background:var(--qwb-fill)}
.qxsim-main .qxsim-row.active{background:var(--qwb-tint);color:var(--qwb-brand);font-weight:600;box-shadow:inset 3px 0 var(--qwb-brand)}
.qxsim-main .qxsim-row:not(.template-root):before{left:14px;border-left-color:var(--qwb-soft)}
.qxsim-main .qxsim-row:first-child:before{display:none}
.qxsim-main .qxsim-row.template-root{height:48px;margin-top:2px;border:0;font-weight:600}
.qxsim-main .qxsim-row-name{min-width:0}.qxsim-main .qxsim-row-label{display:block}
.qxsim-main .qxsim-template-id{display:block;font-size:11px;margin-top:2px}
.qxsim-main .qxsim-row.template-root:not(:hover):not(.active){background:transparent}
.qxsim-main .qxsim-row.template-root:first-child{margin-top:0}
.qxsim-main :is(.qxsim-chevron,.qxsim-tree-toggle-all){display:grid;place-items:center;flex:0 0 24px;width:24px;height:24px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--muted)}
.qxsim-main .qxsim-chevron{margin-inline:-6px}
.qxsim-main :is(button.qxsim-chevron,.qxsim-tree-toggle-all):hover{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main :is(button.qxsim-chevron,.qxsim-tree-toggle-all):focus-visible{outline:2px solid var(--qwb-brand);outline-offset:-2px}
.qxsim-main .qxsim-row .qxsim-kind{width:18px;height:18px;flex:0 0 18px;border:0;border-radius:0;background:transparent;color:var(--muted);font-size:12px}
.qxsim-main .qxsim-row.active :is(.qxsim-chevron,.qxsim-kind){color:inherit}
.qxsim-main .qxsim-eye{width:22px;height:22px;border-radius:5px;color:var(--muted);font-size:13px}
.qxsim-main .qxsim-eye:hover{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-row.active .qxsim-eye{color:var(--qwb-brand)}
.qxsim-main .qxsim-row.active .qxsim-eye:hover{background:color-mix(in srgb,var(--blue) 14%,transparent);color:var(--qwb-brand)}
.qxsim-main .qxsim-template-tag{padding:1px 5px;border-color:color-mix(in srgb,var(--blue) 30%,transparent);border-radius:4px;background:var(--qwb-tint);color:var(--qwb-brand);font-size:9px}
.qxsim-main .qxsim-row.active .qxsim-template-tag{border-color:currentColor;background:transparent;color:inherit}
.qxsim-main .qxsim-tree-foot{padding:8px;border-top:1px solid var(--qwb-soft);background:var(--panel)}
.qxsim-main .qxsim-hierarchy{margin-bottom:8px;padding:7px 8px;border:1px solid var(--qwb-soft);border-radius:8px;background:var(--qwb-fill)}
.qxsim-main .qxsim-hierarchy-head{margin-bottom:4px;font-size:11px}
.qxsim-main .qxsim-hierarchy-note{font-size:10px}
.qxsim-main .qxsim-parent-row{gap:4px}
.qxsim-main .qxsim-parent-row :is(select,button){height:26px;border:0;border-radius:6px;background:var(--panel);color:var(--text);font-size:11px}
.qxsim-main .qxsim-parent-row button:hover{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-palette-head{margin-bottom:6px;font-size:11px}
.qxsim-main .qxsim-add-mode{padding:2px;border:0;border-radius:7px;background:var(--panel)}
.qxsim-main .qxsim-add-mode button{height:20px;border-radius:5px;font-size:10px}
.qxsim-main .qxsim-add-mode button.active{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-add{gap:4px}
.qxsim-main .qxsim-add button{height:24px;padding:0 5px;border:0;border-radius:5px;background:var(--qwb-fill);color:var(--muted);font-size:11px}
.qxsim-main .qxsim-add button:hover{border-color:transparent;background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-workspace{padding:30px 24px 22px;background-color:var(--qwb-desk);background-image:radial-gradient(circle,var(--qwb-dot) 1px,transparent 1px);background-size:16px 16px;background-position:0 0}
.qxsim-main .qxsim-stage-shell{filter:drop-shadow(var(--qwb-shadow))}
.qxsim-main .qxsim-stage-label{top:-26px;gap:8px;font-size:11px}
.qxsim-main .qxsim-stage-label b{padding:0;border:0;border-radius:0;background:none;color:var(--text);font-size:11px;font-weight:600}
.qxsim-main .qxsim-stage-label .qxsim-platform-tag{padding:0;border:0;border-radius:0;background:none;color:var(--muted);font-size:11px}
.qxsim-main .qxsim-stage-label>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage,:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage[data-backdrop=checker]{background:#666c76 repeating-conic-gradient(from 90deg,#7c838f 0 25%,transparent 0 50%) 0 0 / ${EDITOR_CHECKER.size * 2}px ${EDITOR_CHECKER.size * 2}px;border:0;outline:0;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 85%,transparent),var(--qwb-shadow)}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage[data-backdrop=starry]{background:radial-gradient(circle at 50% 42%,#123a6b,#061934 72%,#071426)}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage[data-backdrop=gray]{background:#808080}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage[data-backdrop=dark]{background:#0d1017}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage[data-backdrop=light]{background:#f8fafc}
:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage:before,:is(.qxsim-main,.qxsim-export-preview) .qxsim-stage:after{display:none}
.qxsim-backdrop-pills{display:inline-flex;align-items:center;gap:4px;height:30px;padding:0 6px;border-radius:8px;background:var(--panel2)}
.qxsim-backdrop-pill{position:relative;width:16px;height:16px;padding:0;border:0;border-radius:50%;cursor:pointer;box-shadow:inset 0 0 0 1px #0f172a40;transition:transform .12s ease,box-shadow .12s ease}
.qxsim[data-theme=dark] .qxsim-backdrop-pill{box-shadow:inset 0 0 0 1px #ffffff33}
.qxsim-backdrop-pill:hover{transform:scale(1.1)}
.qxsim-backdrop-pill[aria-pressed=true]{box-shadow:0 0 0 2px var(--panel),0 0 0 3.5px var(--blue)}
.qxsim-backdrop-pill[data-backdrop-swatch=checker]{background:#646a74 repeating-conic-gradient(from 90deg,#88909e 0 25%,transparent 0 50%) 0 0 / 8px 8px}
.qxsim-backdrop-pill[data-backdrop-swatch=starry]{background:radial-gradient(circle at 45% 38%,#1d5394,#061934 78%)}
.qxsim-backdrop-pill[data-backdrop-swatch=gray]{background:#808080}
.qxsim-backdrop-pill[data-backdrop-swatch=dark]{background:#0d1017}
.qxsim-backdrop-pill[data-backdrop-swatch=light]{background:#f8fafc}
.qxsim-toolbar-center .qxsim-clean-preview{display:grid;place-items:center;width:30px;height:30px;padding:0;border-color:transparent;border-radius:8px;background:var(--panel2);color:var(--muted)}
.qxsim-toolbar-center .qxsim-clean-preview:not(:disabled):hover{border-color:transparent;background:var(--hover);color:var(--text)}
.qxsim-toolbar-center .qxsim-clean-preview[aria-pressed=true]{background:var(--tint);color:var(--accent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--blue) 38%,transparent)}
@container canvas (max-width:440px){.qxsim-backdrop-pills{height:26px;padding:0 4px;gap:3px}.qxsim-backdrop-pill{width:14px;height:14px}.qxsim-toolbar-center .qxsim-clean-preview{width:26px;height:26px}}
.qxsim-main .qxsim-center>.qxsim-status{min-height:30px;padding:0 14px;border-top:1px solid var(--qwb-soft);background:var(--panel);font-size:11px}
.qxsim-main .qxsim-inspector-head{padding:12px 14px 4px;border-bottom:0}
.qxsim-main .qxsim-inspector-line{gap:8px}
.qxsim-main .qxsim-inspector-line .qxsim-kind{width:22px;height:22px;flex:0 0 22px;border:0;border-radius:5px;background:var(--qwb-tint);color:var(--qwb-brand);font-size:11px}
.qxsim-main .qxsim-inspector-line strong{font-size:13px;font-weight:650}
.qxsim-selected-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.qxsim-main .qxsim-node-id{margin-top:6px;font-size:10px;line-height:1.5;color:var(--muted)}
.qxsim-main .qxsim-node-id code{color:var(--qwb-brand);font:11px ui-monospace,Consolas,monospace}
.qxsim-main .qxsim-inspector-head form{margin-top:8px}
.qxsim-guid-row{display:flex;align-items:center;gap:5px;color:var(--muted);font-size:11px}
.qxsim-guid-row .qxsim-iconbtn{display:grid;place-items:center;border:0;background:transparent;color:var(--accent)}
.qxsim-main .qxsim-inspector-head form input[type=text]{flex:1;min-width:0;height:30px;padding:0 8px;border:1px solid transparent;border-radius:6px;background:var(--qwb-fill);color:var(--text);font:12px ui-monospace,Consolas,monospace}
.qxsim-main .qxsim-inspector-head form input[type=text]:focus{border-color:var(--blue);box-shadow:0 0 0 2px var(--qwb-ring);outline:0}
.qxsim-main .qxsim-inspector-head form .qxsim-action{height:30px;padding:0 11px;border:0;border-radius:6px;background:var(--qwb-tint);color:var(--qwb-brand);font-size:11px;font-weight:600;box-shadow:none}
.qxsim-main .qxsim-inspector-head form .qxsim-action:not(:disabled):hover{border-color:transparent;background:color-mix(in srgb,var(--blue) 20%,var(--panel));color:var(--qwb-brand)}
.qxsim-main .qxsim-inspector-head form .qxsim-action:disabled{border-color:transparent;background:var(--qwb-fill);color:var(--muted)}
.qxsim-main .qxsim-guid-auto{padding:4px 6px;border-radius:5px;background:transparent;color:var(--muted);font-size:11px;font-weight:500}
.qxsim-main .qxsim-guid-auto:hover{background:var(--qwb-tint);color:var(--qwb-brand)}
.qxsim-main .qxsim-inspector-head .qxsim-guid-link{padding:5px 6px;justify-content:flex-start;border-radius:5px;background:transparent;color:var(--qwb-brand);font-size:11px;font-weight:500}
.qxsim-main .qxsim-inspector-head .qxsim-guid-link:hover{background:var(--qwb-tint)}
.qxsim-main .qxsim-tabs{display:flex;gap:20px;margin:4px 0 0;padding:0 14px;border:0;border-bottom:1px solid var(--qwb-soft);border-radius:0;background:transparent}
.qxsim-main .qxsim-tabs button{height:36px;padding:0 2px;border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--muted);font-size:12px;font-weight:600}
.qxsim-main .qxsim-tabs button:hover{background:transparent;color:var(--text)}
.qxsim-main .qxsim-tabs button.active{border-bottom-color:var(--qwb-brand);background:transparent;color:var(--qwb-brand);box-shadow:none}
.qxsim-main .qxsim-inspector-scroll{padding:2px 14px 12px;scrollbar-color:color-mix(in srgb,var(--muted) 38%,transparent) transparent}
.qxsim-main .qxsim-section{margin:0;border:0;border-bottom:1px solid var(--qwb-soft);border-radius:0;background:transparent;overflow:visible}
.qxsim-main .qxsim-section summary{height:42px;padding:0;gap:6px;font-size:12px;font-weight:600}
.qxsim-main .qxsim-section summary:hover{color:var(--qwb-brand)}
.qxsim-main .qxsim-section summary:before{display:inline-block;color:var(--muted);font-size:15px;line-height:1}
.qxsim-main .qxsim-section summary:after{display:none}
.qxsim-main .qxsim-section[open] summary:before{transform:rotate(90deg)}
.qxsim-main .qxsim-section>.qxsim-section-body{padding:0 0 12px;border-top:0}
.qxsim-anchor-picker{display:grid;align-items:center;grid-template-columns:auto minmax(0,1fr);gap:10px;margin-bottom:8px}
.qxsim-anchor-picker>[role=group]{display:grid;grid-template-columns:repeat(3,24px);padding:2px;border:1px solid var(--line);border-radius:6px}
.qxsim-anchor-picker button{display:grid;place-items:center;height:24px;border:0;border-radius:5px;background:transparent}
.qxsim-anchor-picker button:before{content:'';width:4px;height:4px;border-radius:50%;background:var(--muted)}
.qxsim-anchor-picker button:hover{background:var(--hover)}
.qxsim-anchor-picker button[aria-pressed=true]:before{width:7px;height:7px;background:var(--qwb-brand);box-shadow:0 0 0 4px var(--qwb-tint)}
.qxsim-main .qxsim-field{gap:4px;margin-bottom:8px}
.qxsim-main .qxsim-field-label{gap:5px;color:var(--muted);font-size:11px}
.qxsim-main .qxsim-field :is(input[type=text],input[type=number]){width:100%;min-width:0;height:32px;padding:0 9px;border:1px solid transparent;border-radius:6px;background:var(--qwb-fill);color:var(--text);font-size:12px}
.qxsim-main .qxsim-field select{width:100%;min-width:0;height:32px;padding:0 26px 0 9px;border:1px solid transparent;border-radius:6px;background-color:var(--qwb-fill);color:var(--text);font-size:12px}
.qxsim-main .qxsim-field textarea{width:100%;min-width:0;padding:8px 9px;border:1px solid transparent;border-radius:6px;background:var(--qwb-fill);color:var(--text);font-size:12px;line-height:1.55;resize:vertical}
.qxsim[data-theme=light] .qxsim-main .qxsim-field :is(input[type=text],input[type=number],select,textarea){border-color:var(--lineSoft)}
.qxsim-main .qxsim-field :is(input,select,textarea):hover{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--line) 85%,transparent)}
.qxsim[data-theme=light] .qxsim-main .qxsim-field :is(input[type=text],input[type=number],select,textarea):hover{border-color:var(--line);box-shadow:none}
.qxsim-main .qxsim-field :is(input,select,textarea):focus,.qxsim[data-theme=light] .qxsim-main .qxsim-field :is(input[type=text],input[type=number],select,textarea):focus{border-color:var(--blue);box-shadow:0 0 0 2px var(--qwb-ring);outline:0}
.qxsim-main .qxsim-pair{grid-template-columns:46px minmax(0,1fr) minmax(0,1fr);gap:8px;margin-bottom:8px;align-items:center}
.qxsim-main .qxsim-pair-name{padding:0;color:var(--muted);font-size:11px}
.qxsim-main .qxsim-pair .qxsim-field{position:relative;margin:0}
.qxsim-main .qxsim-pair .qxsim-field-label{position:absolute;left:9px;top:50%;z-index:1;display:flex;align-items:center;gap:0;transform:translateY(-50%);font-size:0;line-height:1;color:var(--muted);pointer-events:none}
.qxsim-main .qxsim-pair .qxsim-axis{display:grid;place-items:center;width:14px;height:14px;border:0;border-radius:0;background:transparent;color:var(--muted);font-size:10px;font-weight:600}
.qxsim-main .qxsim-pair .qxsim-field input{padding-right:8px;padding-left:29px;text-align:left;font-variant-numeric:tabular-nums}
.qxsim-main .qxsim-pair.qxsim-rotation{grid-template-columns:46px repeat(3,minmax(0,1fr));gap:5px}
.qxsim:lang(en) .qxsim-pair{grid-template-columns:55px repeat(2,minmax(0,1fr))}
.qxsim:lang(en) .qxsim-pair.qxsim-rotation{grid-template-columns:55px repeat(3,minmax(0,1fr))}
.qxsim-main .qxsim-rotation .qxsim-field-label{left:4px}.qxsim-main .qxsim-rotation .qxsim-field input{padding-inline:19px 3px}
.qxsim-main .qxsim-pair .qxsim-field input[type=number]{appearance:textfield;-moz-appearance:textfield}
.qxsim-main .qxsim-pair .qxsim-field input::-webkit-inner-spin-button,.qxsim-main .qxsim-pair .qxsim-field input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.qxsim-main .qxsim-switch-row{min-height:32px;margin:2px 0 6px;font-size:12px}
.qxsim-main .qxsim-switch{width:34px;height:20px;flex:0 0 34px}
.qxsim-main .qxsim-switch-track{border:0;border-radius:10px;background:color-mix(in srgb,var(--muted) 30%,var(--panel2))}
.qxsim-main .qxsim-switch-track:after{left:2px;top:2px;width:14px;height:14px;background:#fff}
.qxsim-main .qxsim-switch input:checked+.qxsim-switch-track{background:var(--blue)}
.qxsim-main .qxsim-switch input:checked+.qxsim-switch-track:after{left:18px}
.qxsim-main .qxsim-switch input:focus-visible+.qxsim-switch-track{outline:2px solid var(--action-focus);outline-offset:2px}
.qxsim-main .qxsim-note{border-radius:6px;line-height:1.55}
.qxsim-main .qxsim-percent output{height:32px;border:0;border-radius:6px;background:var(--qwb-fill);font-size:12px}
.qxsim-main .qxsim-color-swatch{height:32px;border-color:transparent;border-radius:6px}
.qxsim-main .qxsim-unsupported{min-height:32px;border-color:var(--qwb-soft);border-radius:6px;background:var(--qwb-fill)}
.qxsim-main .qxsim-empty{color:var(--muted)}
.qxsim-main .qxsim-export-single{flex:1;height:32px;border:0;border-radius:6px;background:var(--qwb-tint);color:var(--qwb-brand);font-size:12px;font-weight:600}
.qxsim-main .qxsim-export-single:not(:disabled):hover{border-color:transparent;background:color-mix(in srgb,var(--blue) 18%,var(--panel));color:var(--qwb-brand)}
.qxsim-main .qxsim-inspector>.qxsim-tree-foot{display:flex;justify-content:flex-end;gap:8px;padding:8px 14px;border-top:1px solid var(--qwb-soft);background:var(--panel)}
.qxsim-main .qxsim-inspector .qxsim-action.danger{width:32px;height:32px;padding:0;border:0;background:transparent;color:var(--qwb-danger)}
.qxsim-main .qxsim-inspector .qxsim-action.danger:not(:disabled):hover{background:color-mix(in srgb,var(--qwb-danger) 8%,transparent);color:var(--qwb-danger)}
.qxsim-main .qxsim-tree-scroll,.qxsim-main .qxsim-inspector-scroll{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--muted) 38%,transparent) transparent}
.qxsim-main .qxsim-tree-scroll::-webkit-scrollbar,.qxsim-main .qxsim-inspector-scroll::-webkit-scrollbar{width:8px;height:8px}
.qxsim-main .qxsim-tree-scroll::-webkit-scrollbar-thumb,.qxsim-main .qxsim-inspector-scroll::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:8px;background:color-mix(in srgb,var(--muted) 42%,transparent);background-clip:padding-box}
@container (max-width:680px){
.qxsim-main .qxsim-pair{grid-template-columns:40px minmax(0,1fr) minmax(0,1fr);gap:6px}
.qxsim-main .qxsim-inspector-head{padding:10px 12px 4px}
.qxsim-main .qxsim-tabs{padding:0 12px;gap:16px}
.qxsim-main .qxsim-inspector-scroll{padding-right:12px;padding-left:12px}
.qxsim-main .qxsim-asset-switch,.qxsim-main .qxsim-search{margin-right:10px;margin-left:10px}
.qxsim-main .qxsim-workspace{padding:28px 16px 20px}
}
@container (max-width:560px){
.qxsim-main .qxsim-workspace{padding:24px 6px 2px}
}
`
