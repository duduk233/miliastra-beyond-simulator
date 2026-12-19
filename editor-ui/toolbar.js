import { Blocks, ChevronDown, Download, FileCode2, FileDown, FileJson, FolderOpen, Import, PanelsTopLeft, Package, Play, RotateCw, Save, Settings, Type, Workflow } from 'lucide'
import { t, getLanguagePreference, setLanguagePreference, getSystemLanguage } from '../studio/i18n.js'
import { themePreference, setThemePreference, themeOptions } from '../studio/theme.js'
import { createTools, splitPath } from './tools.js'
import { brandIcon } from './brand.js'

const pages = [['ui', PanelsTopLeft, 'UI 编辑'], ['script', FileCode2, 'Lua 脚本'], ['logic', Workflow, '服务端逻辑']]

export function createToolbar(React) {
  const e = React.createElement
  const { icon, Dropdown } = createTools(React)
  function FormatRow({ label, formats }) {
    return e('div', { className: 'qxsim-export-row', role: 'group', 'aria-label': t(label) },
      e('span', { className: 'qxsim-export-label' }, t(label)),
      e('div', { className: 'qxsim-export-formats' }, formats.map(([format, run]) =>
        e('button', { key: format, type: 'button', title: `${t(label)} ${format}`, 'aria-label': `${t(label)} ${format}`, onClick: run }, format))))
  }
  function ExportMenu({ onExport, onPartial }) {
    return e(Dropdown, { name: 'export', target: 'export', label: t('导出'),
      trigger: e(React.Fragment, null, icon(Download), t('导出'), icon(ChevronDown)) },
    e('button', { className: 'qxsim-combined', type: 'button', onClick: () => onExport('gia-combined') },
      icon(Package), e('span', { className: 'qxsim-export-label' }, t('资产包GIA整合包（控件+脚本）'))),
    e('button', { type: 'button', onClick: () => onPartial('gia-partial') }, icon(Blocks), e('span', { className: 'qxsim-export-label' }, t('部分组合导出'))),
    e('button', { type: 'button', onClick: () => onPartial('gia-changes') }, icon(FileDown), e('span', { className: 'qxsim-export-label' }, t('仅已改动项导出'))),
    e(FormatRow, { label: '服务端控件模板', formats: [['GIA', () => onExport('gia', 'server-control-template')], ['JSON', () => onExport('json', 'server-control-template')]] }),
    e(FormatRow, { label: '客户端控件模板', formats: [['GIA', () => onExport('gia', 'client-control-template')], ['JSON', () => onExport('json', 'client-control-template')]] }),
    e(FormatRow, { label: 'Lua 脚本', formats: [['GIA', () => onExport('scripts-gia')], ['JSON', () => onExport('scripts')]] }),
    e(FormatRow, { label: '服务端逻辑', formats: [['GIA', () => onPartial('gia-server')]] }),
    e('button', { type: 'button', className: 'qxsim-export-backup', onClick: () => onExport('save') },
      icon(FileJson), t('下载完整存档 JSON'), icon(Download, 15)))
  }
  function WorkspaceSave({ path, onWorkspace }) {
    const { file, directory } = splitPath(path || '')
    const title = path ? `${t('打开工作区存档')}\n${path}` : t('打开工作区存档')
    return e('button', { className: 'qxsim-action qxsim-workspace-save', 'data-quick-start-target': 'load-archive',
      title, 'aria-label': path ? `${t('工作区存档')} ${file}` : t('工作区存档'), onClick: onWorkspace },
      icon(FolderOpen),
      e('span', { className: 'qxsim-workspace-text' },
        e('strong', { className: 'qxsim-workspace-file' }, file || t('工作区存档')),
        directory ? e('small', { className: 'qxsim-workspace-dir', title: path }, directory.slice(0, -1)) : null))
  }
  return function Toolbar({ readOnly, snap, page, onPage, onWorkspace, onImport, onExport, onPartial, onSave, onPlay, opening, onRefresh, onReloadArchive, reloading, reloadNotice, onFont, onCatalogs, refreshingCatalogs, historyButtons }) {
    const workspace = snap.workspace?.bound ? snap.workspace.name : t('工作区未绑定')
    const name = snap.save?.name || snap.meta?.name || t('未命名存档')
    const path = snap.storage?.path || ''
    return e('header', { className: 'qxsim-toolbar', inert: reloading },
      reloadNotice ? e('div', { className: 'qxsim-reload-notice', role: 'status' }, reloadNotice) : null,
      e('div', { className: 'qxsim-io', 'data-quick-start-target': 'files' },
        e('button', { className: 'qxsim-brand', 'data-quick-start-target': 'project', onClick: onWorkspace,
          title: [name, snap.workspace?.path || workspace, path || snap.meta?.sourceFile].filter(Boolean).join('\n'),
          'aria-label': `${name} · ${workspace}` },
          e('img', { src: brandIcon, width: 31, height: 31, alt: '', draggable: false }),
          e('span', null, e('strong', null, name), e('small', null, e('bdi', null, workspace)))),
        e(WorkspaceSave, { path, onWorkspace }),
        path && snap.workspace?.bound ? e('button', { className: 'qxsim-action qxsim-reload', type: 'button',
          title: `${t('从磁盘重载')}\n${path}`, 'aria-label': t('从磁盘重载'), 'aria-busy': reloading, disabled: reloading, onClick: onReloadArchive },
          !reloading && icon(RotateCw), e('span', null, t('重载'))) : null,
        historyButtons,
        !readOnly && e('button', { className: 'qxsim-action', 'aria-label': t('导入'), title: t('导入存档、单项 UI 资产或 Lua'), onClick: onImport }, icon(Import), e('span', null, t('导入')))),
      e('nav', { className: 'qxsim-editor-nav', 'aria-label': t('编辑页面'), 'data-quick-start-target': 'navigation' },
        readOnly ? e('span', { className: 'qxsim-muted' }, t('只读预览')) : pages.map(([id, glyph, label]) => e('button', { key: id, className: page === id ? 'active' : '', title: t(label), 'aria-label': t(label), 'aria-pressed': page === id, onClick: () => onPage(id) }, icon(glyph), e('span', null, t(label))))),
      e('div', { className: 'qxsim-actions' },
        e(Dropdown, { compact: true, name: 'settings', label: t('设置'), trigger: icon(Settings) },
          e('button', { onClick: onRefresh, title: t('刷新当前会话，不读取磁盘存档') }, icon(RotateCw), t('刷新会话')),
          e('button', { onClick: onCatalogs, disabled: refreshingCatalogs }, icon(Blocks), t('刷新素材目录')),
          e('button', { onClick: onFont, 'aria-label': t('字体设置') }, icon(Type), t('字体设置')),
          e('select', { className: 'qxsim-control qxsim-theme', 'aria-label': t('界面主题'), value: themePreference(), onChange: event => setThemePreference(event.target.value) },
            themeOptions().map(([value, label]) => e('option', { key: value, value }, label))),
          e('select', { className: 'qxsim-control qxsim-language', 'aria-label': t('界面语言'), title: t('界面语言'), value: getLanguagePreference(), onChange: event => setLanguagePreference(event.target.value) },
            e('option', { value: 'auto' }, `${t('自动（系统语言）')} ${getSystemLanguage().language}`), e('option', { value: 'zh' }, '简体中文'), e('option', { value: 'en' }, 'English'))),
        onSave ? e('button', { className: 'qxsim-action', 'data-quick-start-target': 'save', disabled: !snap.workspace?.bound,
          title: snap.workspace?.bound ? t('保存完整存档到工作区') : t('先绑定会话工作区'), 'aria-label': t('保存存档'), onClick: onSave }, icon(Save), e('span', null, t('保存'))) : null,
        !readOnly && e(ExportMenu, { onExport, onPartial }),
        e('button', { className: 'qxsim-action primary qxsim-play', 'data-quick-start-target': 'play', title: t('打开试玩；新窗口不可用时在应用内试玩'),
          disabled: opening || (readOnly && !path), 'aria-busy': opening || undefined, onClick: onPlay }, opening ? t('正在准备…') : e(React.Fragment, null, icon(Play), t('试玩')))))
  }
}
