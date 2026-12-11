/**
 * Browser half of the handwriting notebook.
 *
 * One main panel owns the whole workspace: note library, freehand canvas, and
 * a DSH-session-backed conversation. All edits are plain JSON over the host
 * API; AI image submissions reuse the Session Controller's upload receipts.
 */
window.__ModuleLoader__.load({
  id: '@local/handwriting-notebook',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } = React

    const NS = 'handwriting-notebook'
    const CLIENT_VERSION = '0.2.26'
    const PANEL_ID = 'handwriting-notebook'
    const API = {
      index: '/api/handwriting-notebook/index',
      note: '/api/handwriting-notebook/note',
      save: '/api/handwriting-notebook/save',
      op: '/api/handwriting-notebook/op',
      export: '/api/handwriting-notebook/export',
      backup: '/api/handwriting-notebook/backup',
      backupUrl: '/api/handwriting-notebook/backup/url',
      import: '/api/handwriting-notebook/import',
      activity: '/api/handwriting-notebook/activity',
      aiOrganize: '/api/handwriting-notebook/ai/organize',
      aiStatus: '/api/handwriting-notebook/ai/status',
      aiConfig: '/api/handwriting-notebook/ai/config',
    }
    const PAPER = ['blank', 'lined', 'grid']
    const PAPER_LABEL = { blank: '空白', lined: '横线', grid: '方格' }
    const TOOLS = [
      { id: 'pen', label: '钢笔', icon: 'pen' },
      { id: 'ballpoint', label: '圆珠笔', icon: 'ballpoint' },
      { id: 'highlighter', label: '荧光笔', icon: 'highlighter' },
      { id: 'eraser', label: '橡皮', icon: 'eraser' },
      { id: 'lasso', label: '套索', icon: 'lasso' },
      { id: 'text', label: '文字', icon: 'text' },
      { id: 'pan', label: '平移', icon: 'pan' },
    ]
    const COLORS = ['#262626', '#1f5eff', '#e5484d', '#1a9e6d', '#e08a00', '#8b5cf6']
    const AUTO_SAVE_MS = 2000
    const SAVE_THROTTLE_MS = 15000
    const PALM_GUARD_MS = 400
    const MAX_CONTEXT_IMAGES = 4
    const MAX_CONTEXT_RECORDINGS = 4
    const PROACTIVE_IDLE_MS = 18000
    const FONT = 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
    const LOCAL_INDEX = 'dsh.hw.index.v1'
    const LOCAL_NOTE = 'dsh.hw.note.v1.'

    function uid(prefix) {
      return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    }
    function clamp(value, min, max) { return Math.min(max, Math.max(min, value)) }
    function fmtTime(value) {
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      const now = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      if (date.toDateString() === now.toDateString()) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
      if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`
      return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
    }
    function autoTitle() {
      const date = new Date()
      const pad = (n) => String(n).padStart(2, '0')
      return `随手写 · ${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }
    function emptyCanvas() {
      return { strokes: [], texts: [], images: [], view: { x: 0, y: 0, scale: 1 } }
    }
    function newNote(folderId, paper) {
      const at = new Date().toISOString()
      return {
        version: 1, id: uid('n'), title: autoTitle(), titleEdited: false,
        folderId: folderId || '', createdAt: at, updatedAt: at, openedAt: at,
        paper: paper || 'blank', canvas: emptyCanvas(),
        ai: { sessionId: '', messages: [] },
        audio: [],
        ocr: { text: '', updatedAt: null },
      }
    }

    async function api(path, options = {}) {
      const response = await fetch(path, {
        credentials: 'include',
        cache: 'no-store',
        ...options,
        headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      })
      let body
      try { body = await response.json() } catch { body = null }
      if (!response.ok || !body || body.ok === false) {
        throw new Error((body && body.error) || `HTTP ${response.status}`)
      }
      return body
    }

    function readLocalIndex() {
      try { return JSON.parse(localStorage.getItem(LOCAL_INDEX) || 'null') } catch { return null }
    }
    function writeLocalIndex(index) {
      try { localStorage.setItem(LOCAL_INDEX, JSON.stringify(index)) } catch {}
    }
    function cacheNote(note) {
      try { localStorage.setItem(LOCAL_NOTE + note.id, JSON.stringify(note)) } catch {}
    }
    function cachedNote(id) {
      try { return JSON.parse(localStorage.getItem(LOCAL_NOTE + id) || 'null') } catch { return null }
    }

    function Icon(props) {
      const size = props.size || 18
      const paths = {
        pen: 'M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18zM2 2l7.586 7.586M11 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
        ballpoint: 'M12 19l7-7 3 3-7 7-3-3zM18 13l-1.5-7.5L2 2l3.5 14.5L13 18zM2 2l7.586 7.586',
        highlighter: 'M9 11l-6 6v3h3l6-6M15 7l2-2 4 4-2 2zM13 5l6 6M9 11l4 4',
        eraser: 'M3 16l8-8 6 6-5 5H6l-3-3zM8.5 10.5l6 6M14 21h7',
        lasso: 'M12 3c5 0 9 3 9 7 0 2.5-2 4.7-5 5.8M7 21c1-1.5 1.5-3.5 1-5M4 13.5C3.4 12.8 3 11.9 3 11c0-4 4-8 9-8',
        text: 'M4 5h16M12 5v15M8 20h8',
        image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
        pan: 'M8 12V6a2 2 0 1 1 4 0v5M12 11V4a2 2 0 1 1 4 0v7M16 11V6a2 2 0 1 1 4 0v8c0 4-3 7-7 7h-2c-2 0-4-1-5-3l-2-4a2 2 0 0 1 3-2l2 2',
        undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-2',
        redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h2',
        plus: 'M12 5v14M5 12h14',
        minus: 'M5 12h14',
        fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
        folder: 'M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
        note: 'M6 2h9l5 5v15H6zM15 2v5h5M9 12h8M9 16h6',
        search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
        close: 'M6 6l12 12M18 6L6 18',
        more: 'M12 6h.01M12 12h.01M12 18h.01',
        gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM12 2.4v2.6M12 19v2.6M4.6 4.6l1.9 1.9M17.5 17.5l1.9 1.9M2.4 12H5M19 12h2.6M4.6 19.4l1.9-1.9M17.5 6.5l1.9-1.9',
        trash: 'M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 11v6M14 11v6',
        edit: 'M4 20h4l11-11-4-4L4 16zM14 5l4 4',
        download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
        upload: 'M12 21V9M7 14l5-5 5 5M4 3h16',
        chevron: 'M9 6l6 6-6 6',
        chevronLeft: 'M15 6l-6 6 6 6',
        sidebar: 'M4 4h16v16H4zM9 4v16',
        chat: 'M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z',
        expand: 'M4 4h6M4 4v6M20 20h-6M20 20v-6',
        shrink: 'M9 4v5H4M15 20v-5h5',
        send: 'M4 12l17-8-7 17-2-7z',
        spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
        penline: 'M3 21l3-3M6 18l10-10 3 3L9 21z',
        mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM19 11v1a7 7 0 0 1-14 0v-1M12 19v3M8 22h8',
        play: 'M8 5l11 7-11 7z',
        pause: 'M8 5v14M16 5v14',
      }
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: props.weight || 1.7,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      }, h('path', { d: paths[props.name] || paths.note }))
    }

    const CSS = `
.hw-root{--hw-paper:#fbfaf4;--hw-ink:#262626;position:relative;display:flex;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:${FONT};}
.hw-rail{position:relative;z-index:5;display:flex;flex-direction:column;min-height:0;background:var(--dsw-alias-bg-layer-1);flex:none;transition:width .18s ease,opacity .18s ease;}
.hw-left{width:252px;border-right:.5px solid var(--dsw-alias-border-l1);}
.hw-right{width:356px;border-left:.5px solid var(--dsw-alias-border-l1);}
.hw-rail.hw-collapsed{width:0;opacity:0;pointer-events:none;overflow:hidden;}
.hw-left-head{display:flex;align-items:center;gap:6px;padding:14px 12px 8px;}
.hw-app-title{font-size:15px;font-weight:650;letter-spacing:.02em;flex:1;white-space:nowrap;}
.hw-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0;}
.hw-iconbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.hw-iconbtn:disabled{opacity:.35;cursor:default;}
.hw-iconbtn.hw-on{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary);}
.hw-search{display:flex;align-items:center;gap:6px;margin:0 12px 8px;padding:0 8px;height:30px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;color:var(--dsw-alias-label-secondary);}
.hw-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;}
.hw-lib-actions{display:flex;gap:6px;padding:0 12px 8px;}
.hw-mini{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11.5px;cursor:pointer;}
.hw-mini:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.hw-mini.hw-danger{color:var(--dsw-alias-state-error-primary);}
.hw-tree{flex:1;min-height:0;overflow:auto;padding:2px 8px 12px;overscroll-behavior:contain;}
.hw-folder-row,.hw-note-row{display:flex;align-items:center;gap:6px;border-radius:8px;cursor:pointer;user-select:none;}
.hw-folder-row{height:30px;padding:0 6px;color:var(--dsw-alias-label-secondary);font-size:12px;}
.hw-folder-row:hover{background:var(--dsw-alias-bg-layer-2);}
.hw-folder-row .hw-chev{transition:transform .15s;display:flex;flex:none;}
.hw-folder-row.hw-open .hw-chev{transform:rotate(90deg);}
.hw-folder-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hw-folder-count{flex:none;min-width:14px;text-align:right;font-size:10px;color:var(--dsw-alias-label-secondary);}
.hw-folder-row.hw-current{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.hw-system-row{height:32px;font-weight:600;}
.hw-section-row{margin-top:2px;font-weight:600;}
.hw-context{display:flex;align-items:center;gap:5px;padding:2px 8px 6px;font-size:10.5px;color:var(--dsw-alias-label-secondary);}
.hw-linkbtn{border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:10.5px;cursor:pointer;padding:0;}
.hw-note-row{align-items:flex-start;flex-direction:column;padding:7px 8px;margin:1px 0;}
.hw-note-row:hover{background:var(--dsw-alias-bg-layer-2);}
.hw-note-row.hw-active{background:var(--dsw-alias-bg-layer-2);}
.hw-note-title{width:100%;font-size:12.5px;line-height:17px;font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hw-note-meta{width:100%;display:flex;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--dsw-alias-label-secondary);line-height:15px;}
.hw-note-excerpt{width:100%;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hw-inline-edit{width:100%;height:26px;border:1px solid var(--dsw-alias-brand-primary);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:0 6px;outline:none;}
.hw-row-tools{display:flex;gap:4px;align-items:center;width:100%;margin-top:4px;flex-wrap:wrap;}
.hw-row-tools select{height:24px;max-width:120px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;}
.hw-empty{padding:18px 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7;}
.hw-stage{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;background:var(--dsw-alias-bg-base);}
.hw-topbar{display:flex;align-items:center;gap:8px;height:50px;padding:0 10px;border-bottom:.5px solid var(--dsw-alias-border-l1);flex:none;background:var(--dsw-alias-bg-base);}
.hw-title{flex:1;min-width:0;height:30px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13.5px;font-weight:600;padding:0 6px;outline:none;}
.hw-title:hover,.hw-title:focus{background:var(--dsw-alias-bg-layer-1);}
.hw-save{font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;flex:none;}
.hw-rec-top{display:inline-flex;align-items:center;gap:4px;flex:none;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer;white-space:nowrap;}
.hw-rec-top.hw-on{color:var(--dsw-alias-state-warn-primary);border-color:currentColor;}
.hw-save.hw-ok{color:var(--dsw-alias-state-success-primary);}
.hw-save.hw-warn{color:var(--dsw-alias-state-warn-primary);}
.hw-iconbtn.hw-warn{color:var(--dsw-alias-state-warn-primary);}
.hw-paperbar{display:flex;align-items:center;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);flex:none;}
.hw-paperbar button{height:24px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;padding:0 7px;cursor:pointer;}
.hw-paperbar button.hw-on{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.08);}
.hw-canvas-wrap{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:none;overscroll-behavior:contain;background:#fbfaf4;}
.hw-canvas-wrap canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;transform-origin:0 0;}
.hw-bg-canvas{pointer-events:none;}
.hw-ink-canvas{cursor:crosshair;}
.hw-ink-canvas[data-tool=pan]{cursor:grab;}
.hw-ink-canvas[data-tool=text]{cursor:text;}
.hw-ink-canvas[data-tool=lasso]{cursor:crosshair;}
.hw-toolbar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:4;display:flex;align-items:center;justify-content:flex-start;flex-wrap:nowrap;gap:4px;box-sizing:border-box;height:44px;max-height:44px;padding:5px;max-width:calc(100% - 16px);overflow-x:auto;overflow-y:hidden;scrollbar-width:none;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:color-mix(in srgb, var(--dsw-alias-bg-base) 94%, transparent);box-shadow:0 8px 28px rgba(0,0,0,.13);backdrop-filter:blur(12px);}
.hw-toolbar::-webkit-scrollbar{display:none;}
.hw-tool{width:32px;height:32px;border:0;border-radius:9px;background:transparent;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none;}
.hw-tool:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.hw-tool.hw-on{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent);color:var(--dsw-alias-brand-primary);}
.hw-tool.hw-labeled{width:auto;min-width:32px;padding:0 5px;gap:3px;}
.hw-tool-text{font-size:10.5px;white-space:nowrap;}
.hw-tool.hw-rec,.hw-tool.hw-rec.hw-on{color:#d92d20;}
.hw-rec-time{font-size:10px;font-variant-numeric:tabular-nums;}
.hw-sep{width:1px;height:22px;background:var(--dsw-alias-border-l1);margin:0 3px;flex:none;}
.hw-color{width:18px;height:18px;border-radius:50%;border:2px solid var(--dsw-alias-bg-base);box-shadow:0 0 0 1px var(--dsw-alias-border-l2);cursor:pointer;flex:none;padding:0;}
.hw-color.hw-on{box-shadow:0 0 0 2px var(--dsw-alias-brand-primary);}
.hw-width{width:66px;accent-color:var(--dsw-alias-brand-primary);flex:none;}
.hw-zoom{font-size:10.5px;color:var(--dsw-alias-label-secondary);min-width:32px;text-align:center;}
.hw-selection-bar{position:absolute;z-index:5;left:50%;bottom:62px;transform:translateX(-50%);display:flex;gap:4px;padding:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-base);box-shadow:0 6px 20px rgba(0,0,0,.14);white-space:nowrap;}
.hw-zen-exit{position:absolute;top:10px;right:12px;z-index:7;display:flex;gap:4px;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);box-shadow:0 4px 16px rgba(0,0,0,.1);}
.hw-edge-toggle{position:absolute;top:50%;z-index:6;transform:translateY(-50%);width:20px;height:54px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;}
.hw-edge-toggle.hw-right{right:0;border-radius:8px 0 0 8px;border-right:0;}
.hw-chat-head{display:flex;align-items:center;gap:6px;padding:13px 12px 8px;flex:none;}
.hw-chat-title{font-size:13px;font-weight:650;flex:1;}
.hw-chat-body{flex:1;min-height:0;overflow:auto;padding:4px 12px 12px;overscroll-behavior:contain;}
.hw-audio-list{flex:none;max-height:220px;overflow:auto;margin:0 10px 6px;padding:8px 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);}
.hw-audio-label{font-size:11px;color:var(--dsw-alias-label-secondary);margin-bottom:4px;}
.hw-audio-item{padding:4px 0;}
.hw-audio-item + .hw-audio-item{border-top:.5px solid var(--dsw-alias-border-l1);}
.hw-audio-player{display:flex;align-items:center;gap:7px;min-height:38px;}
.hw-audio-transcript{margin:0 0 2px 35px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-primary);cursor:text;white-space:pre-wrap;word-break:break-word;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}
.hw-audio-transcript.hw-empty-transcript{color:var(--dsw-alias-label-secondary);font-style:italic;}
.hw-audio-transcript-input{display:block;width:calc(100% - 35px);margin:0 0 2px 35px;min-height:44px;resize:vertical;font:inherit;font-size:11px;line-height:1.5;padding:4px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);}
.hw-audio-transcript-row{display:flex;align-items:flex-start;gap:6px;margin:0 0 2px 35px;}
.hw-audio-transcript-row .hw-audio-transcript{margin:0;flex:1;min-width:0;}
.hw-audio-transcript-row .hw-audio-transcript-input{width:auto;flex:1;min-width:0;margin:0;}
.hw-audio-transcribe{flex:none;font:inherit;font-size:11px;line-height:1.4;padding:2px 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;}
.hw-audio-transcribe:hover:not(:disabled){color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2);}
.hw-audio-transcribe:disabled,.hw-audio-transcribe-muted{opacity:.45;cursor:default;}
.hw-audio-play{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex:none;border:1px solid var(--dsw-alias-border-l1);border-radius:50%;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;padding:0;}
.hw-audio-play:hover,.hw-audio-play.hw-on{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}
.hw-audio-info{flex:1;min-width:0;}
.hw-audio-name{display:flex;align-items:center;gap:3px;max-width:100%;padding:0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:600;line-height:15px;text-align:left;cursor:text;}
.hw-audio-name:hover{color:var(--dsw-alias-brand-primary);}
.hw-audio-name-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hw-audio-name-input{display:block;width:100%;height:20px;padding:0 4px;border:1px solid var(--dsw-alias-brand-primary);border-radius:4px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:600;outline:none;}
.hw-audio-sub{font-size:9.5px;line-height:13px;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums;}
.hw-audio-item .hw-iconbtn{flex:none;}
.hw-chat-empty{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.8;padding:8px 2px;}
.hw-msg{display:flex;flex-direction:column;gap:3px;margin:9px 0;}
.hw-msg-user{align-items:flex-end;}
.hw-msg-ai{align-items:flex-start;}
.hw-bubble{max-width:94%;border-radius:11px;padding:8px 10px;font-size:12.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word;}
.hw-msg-user .hw-bubble{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);border:1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent);border-bottom-right-radius:4px;}
.hw-msg-ai .hw-bubble{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-bottom-left-radius:4px;}
.hw-msg-meta{font-size:10px;color:var(--dsw-alias-label-secondary);padding:0 4px;}
.hw-stream{cursor:default;}
.hw-chat-actions{display:flex;gap:3px;padding:6px 10px;flex:none;border-top:.5px solid var(--dsw-alias-border-l1);}
.hw-context-bar{position:relative;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;box-sizing:border-box;height:29px;flex:none;padding:4px 10px 0;overflow:visible;}
.hw-context-add{display:inline-flex;align-items:center;gap:3px;height:23px;padding:0 7px;border:1px dashed var(--dsw-alias-border-l2);border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:10.5px;cursor:pointer;flex:none;}
.hw-context-add:hover,.hw-context-add.hw-on{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);}
.hw-context-add:disabled{opacity:.5;cursor:default;}
.hw-context-chip{display:inline-flex;align-items:center;gap:3px;min-width:0;max-width:150px;height:23px;padding:0 4px 0 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:7px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font-size:10.5px;flex:0 1 auto;}
.hw-context-thumb{width:16px;height:16px;object-fit:cover;border-radius:3px;flex:none;}
.hw-context-label{min-width:24px;max-width:112px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.hw-context-remove{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;}
.hw-context-remove:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.hw-context-menu{position:absolute;z-index:20;left:8px;bottom:calc(100% + 4px);width:calc(100% - 16px);max-height:330px;overflow:auto;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);box-shadow:0 10px 30px rgba(0,0,0,.16);}
.hw-context-menu-title{padding:5px 7px 3px;color:var(--dsw-alias-label-secondary);font-size:9.5px;font-weight:600;letter-spacing:.04em;}
.hw-context-option{display:flex;align-items:flex-start;gap:7px;width:100%;padding:6px 7px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer;}
.hw-context-option:hover:not(:disabled){background:var(--dsw-alias-bg-layer-1);}
.hw-context-option:disabled{opacity:.45;cursor:default;}
.hw-context-option > .hw-icon{flex:none;margin-top:1px;color:var(--dsw-alias-label-secondary);}
.hw-context-option-body{min-width:0;flex:1;}
.hw-context-option-name{font-size:11.5px;line-height:1.4;}
.hw-context-option-sub{margin-top:1px;font-size:10px;line-height:1.45;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;}
.hw-context-empty{padding:5px 7px 8px;font-size:10.5px;color:var(--dsw-alias-label-secondary);}
.hw-msg-contexts{display:flex;flex-wrap:wrap;gap:3px;margin-bottom:4px;}
.hw-msg-context{font-size:9.5px;line-height:1.5;padding:0 4px;border-radius:4px;background:color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);color:var(--dsw-alias-label-secondary);}
.hw-chat-compose{flex:none;display:flex;align-items:flex-end;gap:6px;padding:8px 10px 10px;}
.hw-chat-compose textarea{flex:1;min-height:38px;max-height:120px;resize:none;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5;padding:8px 9px;outline:none;}
.hw-chat-compose textarea:focus{border-color:var(--dsw-alias-brand-primary);}
.hw-send{width:34px;height:34px;border-radius:10px;border:0;background:var(--dsw-alias-brand-primary);color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:none;}
.hw-send:disabled{opacity:.4;cursor:default;}
.hw-chat-error{font-size:11px;color:var(--dsw-alias-state-error-primary);padding:2px 12px 6px;line-height:1.5;}
.hw-foot{display:flex;gap:4px;padding:6px 10px 9px;border-top:.5px solid var(--dsw-alias-border-l1);flex:none;}
.hw-toggle{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:11px;cursor:pointer;}
.hw-toggle.hw-on{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent);background:color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent);}
.hw-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-warn-primary);}
.hw-dot.hw-live{background:var(--dsw-alias-state-success-primary);}
.hw-editor{position:absolute;z-index:8;border:1px solid var(--dsw-alias-brand-primary);border-radius:5px;background:color-mix(in srgb, #fbfaf4 94%, transparent);color:#262626;padding:2px 4px;outline:none;resize:none;line-height:1.45;overflow:hidden;box-shadow:0 4px 14px rgba(0,0,0,.12);}
.hw-zen .hw-rail{display:none!important;}
.hw-zen .hw-topbar{height:42px;}
.hw-root.hw-fs-fallback{position:fixed;inset:0;z-index:1000;width:100vw;height:100vh!important;background:var(--dsw-alias-bg-base);}
.hw-root:fullscreen{width:100%!important;height:100%!important;background:#fbfaf6;}
.hw-hidden{display:none!important;}
.hw-loading{display:flex;align-items:center;justify-content:center;height:100%;color:var(--dsw-alias-label-secondary);font-size:13px;}
/* 触屏/手写笔：工具目标放大到 40px，避免误触；双击缩放已在画布上禁用 */
@media (pointer:coarse){
  .hw-tool{width:40px;height:40px;border-radius:11px;}
  .hw-tool.hw-labeled{min-width:40px;padding:0 8px;}
  .hw-topbar{height:54px;}
  .hw-paperbar{display:none;}
}
.hw-toast{position:absolute;left:50%;bottom:70px;transform:translateX(-50%);z-index:9;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);font-size:11px;box-shadow:0 4px 18px rgba(0,0,0,.14);}
@media (max-width:1100px){
 .hw-left,.hw-right{position:absolute;top:0;bottom:0;box-shadow:0 0 32px rgba(0,0,0,.18);}
 .hw-left{left:0;}.hw-right{right:0;}
 .hw-left.hw-collapsed,.hw-right.hw-collapsed{width:0;}
}
@media (max-width:720px){.hw-right{width:min(86vw,356px);}.hw-left{width:min(84vw,252px);}.hw-topbar{height:46px;}.hw-paperbar{display:none;}}
@media (max-width:1100px){.hw-root.hw-chat-open .hw-toolbar{left:calc((100% - 356px)/2);max-width:calc(100% - 372px);}}
@media (max-width:720px){.hw-root.hw-chat-open .hw-toolbar{left:calc((100% - min(86vw,356px))/2);max-width:calc(100% - min(86vw,356px) - 16px);}}
.hw-host{flex:none;max-width:132px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:22px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;cursor:pointer;}
.hw-host:hover{background:var(--dsw-alias-bg-layer-1);}
.hw-host.hw-host-warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 45%, transparent);}
.hw-home-warn{flex:none;font-size:10px;color:var(--dsw-alias-state-error-primary);}
.hw-import-confirm{position:absolute;top:46px;left:50%;transform:translateX(-50%);z-index:12;display:flex;align-items:center;gap:8px;max-width:min(94%,620px);padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-overlay);box-shadow:0 8px 24px rgba(0,0,0,.16);font-size:11px;color:var(--dsw-alias-label-primary);}
.hw-import-confirm span{min-width:0;flex:1;line-height:1.5;}
.hw-import-confirm button{flex:none;height:24px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer;}
.hw-import-confirm button.hw-import-danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, transparent);}
/* 插件内设置面板：端侧（DSHM）没有文件系统入口，只能在这里填 Key */
.hw-modal-mask{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.28);}
.hw-modal{width:min(94%,420px);max-height:86%;overflow:auto;display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:14px;background:var(--dsw-alias-bg-overlay);box-shadow:0 18px 48px rgba(0,0,0,.24);}
.hw-modal h3{margin:0;font-size:14px;font-weight:600;}
.hw-modal p{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary);}
.hw-field{display:flex;flex-direction:column;gap:4px;}
.hw-field span{font-size:11px;color:var(--dsw-alias-label-secondary);}
.hw-field input{height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;}
.hw-modal-actions{display:flex;justify-content:flex-end;gap:8px;}
.hw-modal-actions button{height:32px;min-width:64px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;}
.hw-modal-actions button.hw-primary{background:var(--dsw-alias-brand-primary);border-color:transparent;color:#fff;}
.hw-modal-actions button:disabled{opacity:.5;cursor:default;}
.hw-heatmap{margin:2px 10px 8px;padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:color-mix(in srgb, var(--dsw-alias-bg-layer-1) 55%, transparent);}
.hw-heatmap-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;}
.hw-heatmap-title{font-size:11px;font-weight:600;color:var(--dsw-alias-label-primary);}
.hw-heatmap-total{font-size:9px;color:var(--dsw-alias-label-secondary);white-space:nowrap;}
.hw-heatmap-grid{display:grid;grid-auto-flow:column;grid-template-rows:repeat(7,8px);gap:2px;margin-top:7px;justify-content:start;overflow:hidden;}
.hw-heat-cell{width:8px;height:8px;padding:0;border:0;border-radius:2px;background:color-mix(in srgb,var(--dsw-alias-label-secondary) 12%,transparent);cursor:pointer;}
.hw-heat-cell:hover{outline:1px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.hw-heat-1{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, var(--dsw-alias-bg-layer-2));}
.hw-heat-2{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, var(--dsw-alias-bg-layer-2));}
.hw-heat-3{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 62%, var(--dsw-alias-bg-layer-2));}
.hw-heat-4{background:color-mix(in srgb, var(--dsw-alias-brand-primary) 82%, var(--dsw-alias-bg-layer-2));}
.hw-heatmap-empty{margin-top:7px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-secondary);}
.hw-heatmap-legend{display:flex;align-items:center;gap:3px;margin-top:7px;font-size:9px;color:var(--dsw-alias-label-secondary);}
.hw-heatmap-legend i{width:8px;height:8px;border-radius:2px;display:inline-block;background:var(--dsw-alias-bg-layer-2);}



/* preset status and isolation warnings */
.hw-preset{font-size:11px;line-height:1.45;color:var(--dsw-alias-text-tertiary);padding:4px 10px 6px;flex-shrink:0}
.hw-preset-warn{color:var(--dsw-alias-state-warn-primary,#b45309);font-weight:600}
.hw-isolation-warn{font-size:11px;color:var(--dsw-alias-state-warn-primary,#b45309);margin:2px 0 0 8px}
`

    function strokeWidth(stroke, point) {
      const p = point && typeof point.p === 'number' ? point.p : 0.5
      if (stroke.tool === 'pen') return stroke.width * (0.42 + p * 1.05)
      if (stroke.tool === 'ballpoint') return stroke.width * (0.82 + p * 0.28)
      if (stroke.tool === 'eraser') return stroke.width * 2.2
      return stroke.width
    }

    function applyStrokeStyle(ctx, stroke) {
      ctx.lineCap = stroke.tool === 'highlighter' ? 'butt' : 'round'
      ctx.lineJoin = 'round'
      ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.3 : 1
      ctx.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over'
      ctx.strokeStyle = stroke.color
      ctx.fillStyle = stroke.color
    }

    function drawStroke(ctx, stroke) {
      const pts = stroke.points
      if (!pts || pts.length === 0) return
      applyStrokeStyle(ctx, stroke)
      if (pts.length === 1) {
        ctx.beginPath()
        ctx.arc(pts[0].x, pts[0].y, Math.max(0.6, strokeWidth(stroke, pts[0]) / 2), 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.globalCompositeOperation = 'source-over'
        return
      }
      for (let i = 1; i < pts.length; i += 1) {
        const prev = pts[i - 1]
        const point = pts[i]
        ctx.beginPath()
        ctx.lineWidth = strokeWidth(stroke, point)
        if (i === 1) {
          ctx.moveTo(prev.x, prev.y)
        } else {
          const before = pts[i - 2]
          ctx.moveTo((before.x + prev.x) / 2, (before.y + prev.y) / 2)
        }
        const next = pts[i + 1]
        if (next) {
          const mx = (point.x + next.x) / 2
          const my = (point.y + next.y) / 2
          ctx.quadraticCurveTo(point.x, point.y, mx, my)
        } else {
          ctx.lineTo(point.x, point.y)
        }
        ctx.stroke()
      }
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    }

    function contentBounds(canvas, padding = 32) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      const add = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
      for (const stroke of canvas.strokes) {
        for (const point of stroke.points) {
          const r = stroke.width + 4
          add(point.x - r, point.y - r); add(point.x + r, point.y + r)
        }
      }
      for (const item of canvas.texts) {
        const lines = String(item.text).split('\n')
        add(item.x, item.y); add(item.x + item.width, item.y + lines.length * item.size * 1.45 + 8)
      }
      for (const image of canvas.images) { add(image.x, image.y); add(image.x + image.w, image.y + image.h) }
      if (!Number.isFinite(minX)) return null
      return { x: minX - padding, y: minY - padding, w: maxX - minX + padding * 2, h: maxY - minY + padding * 2 }
    }

    // 一组文本块：现有内容 bounds 下方 40px、左对齐、块间距 8px；返回一次 undo 要写入的项
    function layoutTextBlocks(canvas, viewport, view, blocks, width = 600) {
      const bounds = contentBounds(canvas, 0)
      const x = bounds ? bounds.x : (viewport.w / 2 - view.x) / view.scale - width / 2
      const top = bounds ? bounds.y + bounds.h + 40 : (viewport.h / 2 - view.y) / view.scale - 60
      let y = top
      const items = []
      for (const block of blocks) {
        const text = String((block && block.text) || '').trim()
        if (!text) continue
        const size = Number(block && block.size) || 16
        items.push({ x, y, text, size, color: '#262626', width })
        const rows = Math.max(1, Math.ceil(text.length * size / width))
        y += rows * size * 1.45 + 8
      }
      return { items, bottom: y }
    }

    function boundsOfItems(canvas, ids) {
      const set = new Set(ids)
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      const add = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y) }
      for (const stroke of canvas.strokes) {
        if (!set.has(stroke.id)) continue
        for (const point of stroke.points) { add(point.x - stroke.width, point.y - stroke.width); add(point.x + stroke.width, point.y + stroke.width) }
      }
      for (const item of canvas.texts) {
        if (!set.has(item.id)) continue
        const lines = String(item.text).split('\n')
        add(item.x, item.y); add(item.x + item.width, item.y + lines.length * item.size * 1.45 + 8)
      }
      for (const image of canvas.images) {
        if (!set.has(image.id)) continue
        add(image.x, image.y); add(image.x + image.w, image.y + image.h)
      }
      if (!Number.isFinite(minX)) return null
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
    }

    function pointInPolygon(x, y, polygon) {
      let inside = false
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
        const xi = polygon[i].x, yi = polygon[i].y
        const xj = polygon[j].x, yj = polygon[j].y
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
      }
      return inside
    }

    function rectInPolygon(rect, polygon) {
      const points = [
        { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
        { x: rect.x, y: rect.y + rect.h }, { x: rect.x + rect.w, y: rect.y + rect.h },
        { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
      ]
      return points.some((point) => pointInPolygon(point.x, point.y, polygon))
    }

    function wrapText(ctx, text, width) {
      const lines = []
      for (const paragraph of String(text).split('\n')) {
        let line = ''
        for (const char of paragraph) {
          const test = line + char
          if (line && ctx.measureText(test).width > width) { lines.push(line); line = char } else line = test
        }
        lines.push(line)
      }
      return lines
    }

    function drawTextItem(ctx, item) {
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.fillStyle = item.color
      ctx.font = `${item.size}px ${FONT}`
      ctx.textBaseline = 'top'
      const lines = wrapText(ctx, item.text, item.width)
      const lineHeight = item.size * 1.45
      lines.forEach((line, index) => ctx.fillText(line, item.x, item.y + index * lineHeight))
      ctx.restore()
    }

    function drawPaper(ctx, width, height, view, paper, exportMode = false) {
      ctx.save()
      ctx.fillStyle = exportMode ? '#ffffff' : '#fbfaf4'
      ctx.fillRect(0, 0, width, height)
      if (paper !== 'blank' && !exportMode) {
        const scale = view.scale
        const step = 30 * scale
        if (step > 8) {
          ctx.strokeStyle = 'rgba(72,92,120,.14)'
          ctx.lineWidth = 1
          const startX = ((view.x % step) + step) % step
          const startY = ((view.y % step) + step) % step
          ctx.beginPath()
          for (let x = startX; x < width; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, height) }
          if (paper === 'grid') for (let y = startY; y < height; y += step) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
          if (paper === 'lined') {
            const lineStep = 36 * scale
            const offset = ((view.y % lineStep) + lineStep) % lineStep
            for (let y = offset; y < height; y += lineStep) { ctx.moveTo(0, y); ctx.lineTo(width, y) }
          }
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    function drawCanvasItems(ctx, canvas, imageCache, offset, onlyIds) {
      const set = onlyIds ? new Set(onlyIds) : null
      const dx = offset ? offset.x : 0
      const dy = offset ? offset.y : 0
      const visible = (id) => !set || set.has(id)
      for (const image of canvas.images) {
        if (!visible(image.id)) continue
        const img = imageCache.get(image.src)
        if (img && img.complete && img.naturalWidth > 0) {
          try { ctx.drawImage(img, image.x + dx, image.y + dy, image.w, image.h) } catch {}
        }
      }
      const strokes = canvas.strokes.filter((stroke) => visible(stroke.id))
      const highlighter = strokes.filter((stroke) => stroke.tool === 'highlighter')
      const rest = strokes.filter((stroke) => stroke.tool !== 'highlighter')
      for (const stroke of [...highlighter, ...rest]) {
        ctx.save(); ctx.translate(dx, dy); drawStroke(ctx, stroke); ctx.restore()
      }
      for (const item of canvas.texts) {
        if (!visible(item.id)) continue
        ctx.save(); ctx.translate(dx, dy); drawTextItem(ctx, item); ctx.restore()
      }
    }

    function blobFromCanvas(source, type = 'image/png', quality) {
      return new Promise((resolve, reject) => {
        source.toBlob((blob) => blob ? resolve(blob) : reject(new Error('画布导出失败')), type, quality)
      })
    }

    const Board = React.forwardRef(function Board(props, ref) {
      const { canvas, paper, tool, color, width, fingerDraw = false } = props
      const wrapRef = useRef(null)
      const bgRef = useRef(null)
      const inkRef = useRef(null)
      const dataRef = useRef(null)
      const undoRef = useRef([])
      const redoRef = useRef([])
      const viewRef = useRef({ x: 0, y: 0, scale: 1 })
      const cacheRef = useRef(null)
      const cacheDirtyRef = useRef(true)
      const measureRef = useRef(null)
      const frameRef = useRef(0)
      const dragRef = useRef(null)
      const selectionRef = useRef([])
      const marqueeRef = useRef(null)
      const lastPenRef = useRef(0)
      const touchesRef = useRef(new Map())
      const previewRef = useRef(null)
      const tapRef = useRef({ active: 0, max: 0, moved: false, started: 0, x: 0, y: 0, lastAt: 0, lastCount: 0 })
      // 单指连击：双击撤销、三击重做（平板/手机没有 Ctrl+Z，这是主要入口）
      const singleTapRef = useRef({ at: 0, x: 0, y: 0, count: 0 })
      // 笔尖轻点：连点两下＝撤销（用笔记的人不会为了撤销去换手指）
      const penTapRef = useRef({ at: 0, x: 0, y: 0, dot: null })
      const imageCacheRef = useRef(new Map())
      const sizeRef = useRef({ w: 1, h: 1, dpr: 1 })
      const [zoomLabel, setZoomLabel] = useState(100)
      const [selCount, setSelCount] = useState(0)
      const [editor, setEditor] = useState(null)
      const editorRef = useRef(null)

      if (!dataRef.current || dataRef.current.__source !== canvas) {
        dataRef.current = canvas
        dataRef.current.__source = canvas
        viewRef.current = canvas.view && typeof canvas.view.scale === 'number' ? { ...canvas.view } : { x: 0, y: 0, scale: 1 }
        undoRef.current = []
        redoRef.current = []
        selectionRef.current = []
        marqueeRef.current = null
        cacheDirtyRef.current = true
      }

      const imageFor = useCallback((src) => {
        const cache = imageCacheRef.current
        let img = cache.get(src)
        if (!img) {
          img = new Image()
          img.onload = () => { cacheDirtyRef.current = true; schedule() }
          img.src = src
          cache.set(src, img)
        }
        return img
      }, [])

      const emitHistory = useCallback(() => {
        if (props.onHistory) props.onHistory({ canUndo: undoRef.current.length > 0, canRedo: redoRef.current.length > 0 })
      }, [props.onHistory])

      const pushUndo = useCallback(() => {
        const data = dataRef.current
        undoRef.current.push(JSON.stringify({ strokes: data.strokes, texts: data.texts, images: data.images }))
        if (undoRef.current.length > 60) undoRef.current.shift()
        redoRef.current = []
        emitHistory()
      }, [emitHistory])

      const worldPoint = useCallback((event) => {
        const rect = wrapRef.current.getBoundingClientRect()
        const view = viewRef.current
        return {
          x: (event.clientX - rect.left - view.x) / view.scale,
          y: (event.clientY - rect.top - view.y) / view.scale,
          p: event.pointerType === 'pen' ? (event.pressure || 0.5) : 0.5,
        }
      }, [])

      const screenPoint = useCallback((event) => {
        const rect = wrapRef.current.getBoundingClientRect()
        return { x: event.clientX - rect.left, y: event.clientY - rect.top }
      }, [])

      const drawOverlay = useCallback((ctx) => {
        const view = viewRef.current
        const drag = dragRef.current
        ctx.setTransform(sizeRef.current.dpr, 0, 0, sizeRef.current.dpr, 0, 0)
        if (drag && drag.kind === 'draw' && drag.stroke) {
          ctx.save()
          ctx.translate(view.x, view.y)
          ctx.scale(view.scale, view.scale)
          drawStroke(ctx, drag.stroke)
          ctx.restore()
        }
        const polygon = marqueeRef.current
        if (polygon && polygon.length > 1) {
          ctx.beginPath()
          ctx.moveTo(polygon[0].x * view.scale + view.x, polygon[0].y * view.scale + view.y)
          for (const p of polygon.slice(1)) ctx.lineTo(p.x * view.scale + view.x, p.y * view.scale + view.y)
          ctx.closePath()
          ctx.strokeStyle = 'rgba(31,94,255,.9)'
          ctx.lineWidth = 1.5
          ctx.setLineDash([5, 4])
          ctx.stroke()
          ctx.fillStyle = 'rgba(31,94,255,.06)'
          ctx.fill()
          ctx.setLineDash([])
        }
        if (selectionRef.current.length > 0) {
          const bounds = boundsOfItems(dataRef.current, selectionRef.current)
          if (bounds) {
            ctx.strokeStyle = 'rgba(31,94,255,.9)'
            ctx.lineWidth = 1.2
            ctx.setLineDash([4, 3])
            ctx.strokeRect(bounds.x * view.scale + view.x - 4, bounds.y * view.scale + view.y - 4, bounds.w * view.scale + 8, bounds.h * view.scale + 8)
            ctx.setLineDash([])
          }
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }, [])

      const drawScene = useCallback(() => {
        const ink = inkRef.current
        const bg = bgRef.current
        if (!ink || !bg) return
        const { w, h, dpr } = sizeRef.current
        const ctx = ink.getContext('2d')
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, ink.width, ink.height)
        if (!cacheRef.current) cacheRef.current = document.createElement('canvas')
        const cache = cacheRef.current
        if (cache.width !== Math.floor(w * dpr) || cache.height !== Math.floor(h * dpr)) {
          cache.width = Math.floor(w * dpr)
          cache.height = Math.floor(h * dpr)
          cacheDirtyRef.current = true
        }
        if (cacheDirtyRef.current) {
          cacheDirtyRef.current = false
          const cctx = cache.getContext('2d')
          cctx.setTransform(1, 0, 0, 1, 0, 0)
          cctx.clearRect(0, 0, cache.width, cache.height)
          const view = viewRef.current
          cctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y)
          drawCanvasItems(cctx, dataRef.current, imageCacheRef.current)
        }
        ctx.drawImage(cache, 0, 0)
        drawOverlay(ctx)
      }, [drawOverlay])

      const schedule = useCallback(() => {
        if (frameRef.current) return
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = 0
          drawScene()
        })
      }, [drawScene])

      const drawBackground = useCallback(() => {
        const bg = bgRef.current
        if (!bg) return
        const { w, h, dpr } = sizeRef.current
        const ctx = bg.getContext('2d')
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawPaper(ctx, w, h, viewRef.current, paper, false)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }, [paper])

      const resize = useCallback(() => {
        const wrap = wrapRef.current
        const bg = bgRef.current
        const ink = inkRef.current
        if (!wrap || !bg || !ink) return
        const rect = wrap.getBoundingClientRect()
        const w = Math.max(1, Math.round(rect.width))
        const h = Math.max(1, Math.round(rect.height))
        const dpr = Math.min(2, window.devicePixelRatio || 1)
        sizeRef.current = { w, h, dpr }
        for (const node of [bg, ink]) {
          node.width = Math.floor(w * dpr)
          node.height = Math.floor(h * dpr)
          node.style.width = `${w}px`
          node.style.height = `${h}px`
        }
        cacheDirtyRef.current = true
        drawBackground()
        drawScene()
      }, [drawBackground, drawScene])

      useEffect(() => {
        resize()
        const wrap = wrapRef.current
        if (!wrap || typeof ResizeObserver === 'undefined') return undefined
        const observer = new ResizeObserver(() => resize())
        observer.observe(wrap)
        return () => observer.disconnect()
      }, [resize])

      useEffect(() => { cacheDirtyRef.current = true; drawBackground(); drawScene() }, [paper, drawBackground, drawScene])
      useEffect(() => { setZoomLabel(Math.round(viewRef.current.scale * 100)) }, [])
      useEffect(() => {
        if (editor && editorRef.current) {
          editorRef.current.focus()
          editorRef.current.setSelectionRange(editor.value.length, editor.value.length)
        }
      }, [editor && editor.key])

      useEffect(() => {
        const onKey = (event) => {
          if (event.target && /INPUT|TEXTAREA/.test(event.target.tagName)) return
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
            event.preventDefault()
            if (event.shiftKey) redo(); else undo()
          } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
            event.preventDefault(); redo()
          } else if (event.key === 'Delete' || event.key === 'Backspace') {
            if (selectionRef.current.length) { event.preventDefault(); deleteSelection() }
          } else if (event.key === 'Escape') {
            clearSelection()
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      })

      const setSelection = useCallback((ids) => {
        selectionRef.current = ids
        setSelCount(ids.length)
        if (props.onSelection) props.onSelection(ids)
        schedule()
      }, [props.onSelection, schedule])

      const clearSelection = useCallback(() => setSelection([]), [setSelection])

      const applyView = useCallback(() => {
        cacheDirtyRef.current = true
        drawBackground()
        schedule()
        const zoom = Math.round(viewRef.current.scale * 100)
        setZoomLabel(zoom)
        if (props.onZoom) props.onZoom(zoom)
      }, [drawBackground, props.onZoom, schedule])

      const beginPreview = useCallback(() => {
        previewRef.current = { ...viewRef.current }
        for (const canvas of [bgRef.current, inkRef.current]) {
          if (canvas) canvas.style.willChange = 'transform'
        }
      }, [])

      // During pan/pinch, move the already-rendered bitmap with a CSS transform.
      // Full stroke replay only runs once, when the gesture ends.
      const previewView = useCallback(() => {
        const start = previewRef.current
        if (!start) return
        const view = viewRef.current
        const scale = view.scale / start.scale
        const x = view.x - start.x * scale
        const y = view.y - start.y * scale
        const transform = `translate(${x}px, ${y}px) scale(${scale})`
        if (bgRef.current) bgRef.current.style.transform = transform
        if (inkRef.current) inkRef.current.style.transform = transform
      }, [])

      const endPreview = useCallback(() => {
        if (!previewRef.current) return
        previewRef.current = null
        for (const canvas of [bgRef.current, inkRef.current]) {
          if (canvas) {
            canvas.style.transform = ''
            canvas.style.willChange = ''
          }
        }
        applyView()
      }, [applyView])

      const undo = useCallback(() => {
        if (!undoRef.current.length) return
        const current = JSON.stringify({ strokes: dataRef.current.strokes, texts: dataRef.current.texts, images: dataRef.current.images })
        redoRef.current.push(current)
        const snapshot = JSON.parse(undoRef.current.pop())
        dataRef.current.strokes = snapshot.strokes
        dataRef.current.texts = snapshot.texts
        dataRef.current.images = snapshot.images
        selectionRef.current = []
        setSelCount(0)
        cacheDirtyRef.current = true
        emitHistory()
        schedule()
        if (props.onDirty) props.onDirty()
      }, [emitHistory, props.onDirty, schedule])

      const redo = useCallback(() => {
        if (!redoRef.current.length) return
        const current = JSON.stringify({ strokes: dataRef.current.strokes, texts: dataRef.current.texts, images: dataRef.current.images })
        undoRef.current.push(current)
        const snapshot = JSON.parse(redoRef.current.pop())
        dataRef.current.strokes = snapshot.strokes
        dataRef.current.texts = snapshot.texts
        dataRef.current.images = snapshot.images
        selectionRef.current = []
        setSelCount(0)
        cacheDirtyRef.current = true
        emitHistory()
        schedule()
        if (props.onDirty) props.onDirty()
      }, [emitHistory, props.onDirty, schedule])

      const deleteSelection = useCallback(() => {
        if (!selectionRef.current.length) return
        pushUndo()
        const set = new Set(selectionRef.current)
        dataRef.current.strokes = dataRef.current.strokes.filter((item) => !set.has(item.id))
        dataRef.current.texts = dataRef.current.texts.filter((item) => !set.has(item.id))
        dataRef.current.images = dataRef.current.images.filter((item) => !set.has(item.id))
        selectionRef.current = []
        setSelCount(0)
        cacheDirtyRef.current = true
        if (props.onSelection) props.onSelection([])
        if (props.onDirty) props.onDirty()
        schedule()
      }, [pushUndo, props.onDirty, props.onSelection, schedule])

      const zoomBy = useCallback((factor, anchor) => {
        const view = viewRef.current
        const { w, h } = sizeRef.current
        const ax = anchor ? anchor.x : w / 2
        const ay = anchor ? anchor.y : h / 2
        const nextScale = clamp(view.scale * factor, 0.15, 5)
        const wx = (ax - view.x) / view.scale
        const wy = (ay - view.y) / view.scale
        view.scale = nextScale
        view.x = ax - wx * nextScale
        view.y = ay - wy * nextScale
        applyView()
        if (props.onDirty) props.onDirty()
      }, [applyView, props.onDirty])

      const fit = useCallback(() => {
        const bounds = contentBounds(dataRef.current, 20)
        const { w, h } = sizeRef.current
        if (!bounds) {
          viewRef.current = { x: 0, y: 0, scale: 1 }
        } else {
          const scale = clamp(Math.min((w - 40) / bounds.w, (h - 40) / bounds.h), 0.15, 2)
          viewRef.current = { scale, x: (w - bounds.w * scale) / 2 - bounds.x * scale, y: (h - bounds.h * scale) / 2 - bounds.y * scale }
        }
        applyView()
        if (props.onDirty) props.onDirty()
      }, [applyView, props.onDirty])

      const openEditor = useCallback((world, existing) => {
        const view = viewRef.current
        const item = existing || { id: uid('t'), x: world.x, y: world.y, text: '', size: 17, color: '#262626', width: 320 }
        setEditor({
          key: uid('edit'), id: item.id, existing: !!existing,
          x: item.x, y: item.y, width: item.width, size: item.size, color: item.color,
          left: item.x * view.scale + view.x, top: item.y * view.scale + view.y,
          value: item.text || '',
        })
      }, [])

      const commitEditor = useCallback((value) => {
        const current = editor
        setEditor(null)
        if (!current) return
        const text = String(value || '').replace(/\s+$/g, '')
        if (!text.trim()) return
        pushUndo()
        const data = dataRef.current
        const existing = current.existing ? data.texts.find((item) => item.id === current.id) : null
        if (existing) existing.text = text
        else data.texts.push({ id: current.id, x: current.x, y: current.y, text, size: current.size, color: current.color, width: current.width })
        cacheDirtyRef.current = true
        if (props.onDirty) props.onDirty()
        schedule()
      }, [editor, pushUndo, props.onDirty, schedule])

      const addImage = useCallback((src, naturalWidth, naturalHeight) => {
        const img = new Image()
        img.onload = () => {
          const maxSide = Math.min(520, Math.max(sizeRef.current.w, sizeRef.current.h) * 0.5)
          const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth || naturalWidth, img.naturalHeight || naturalHeight))
          const w = Math.max(24, (img.naturalWidth || naturalWidth) * ratio)
          const h = Math.max(24, (img.naturalHeight || naturalHeight) * ratio)
          const { w: vw, h: vh } = sizeRef.current
          const view = viewRef.current
          const cx = (vw / 2 - view.x) / view.scale
          const cy = (vh / 2 - view.y) / view.scale
          pushUndo()
          dataRef.current.images.push({ id: uid('i'), x: cx - w / 2, y: cy - h / 2, w, h, src })
          imageCacheRef.current.set(src, img)
          cacheDirtyRef.current = true
          if (props.onDirty) props.onDirty()
          schedule()
        }
        img.src = src
      }, [pushUndo, props.onDirty, schedule])

      const insertText = useCallback((text, x, y) => {
        const view = viewRef.current
        const { w, h } = sizeRef.current
        const wx = x == null ? (w / 2 - view.x) / view.scale - 180 : x
        const wy = y == null ? (h / 2 - view.y) / view.scale - 60 : y
        pushUndo()
        dataRef.current.texts.push({ id: uid('t'), x: wx, y: wy, text: String(text), size: 16, color: '#262626', width: 360 })
        cacheDirtyRef.current = true
        if (props.onDirty) props.onDirty()
        schedule()
      }, [pushUndo, props.onDirty, schedule])

      // 把一组文本块放到现有内容 bounds 下方 40px、左对齐、块间距 8px；整组只压一次 undo
      const insertTextBlocks = useCallback((blocks) => {
        const list = (Array.isArray(blocks) ? blocks : [])
          .map((block) => ({ text: String((block && block.text) || '').trim(), size: Number(block && block.size) || 16 }))
          .filter((block) => block.text)
        if (!list.length) return
        const { w, h } = sizeRef.current
        const view = viewRef.current
        const layout = layoutTextBlocks(dataRef.current, { w, h }, view, list)
        if (!layout.items.length) return
        pushUndo()
        for (const item of layout.items) dataRef.current.texts.push({ ...item, id: uid('t') })
        // 画布自由延伸：内容超出可视区就下移视图，让新文字落在可见范围内
        if (layout.bottom > (h - view.y) / view.scale) {
          view.y = h - layout.bottom * view.scale
          viewRef.current = view
          applyView()
        }
        cacheDirtyRef.current = true
        if (props.onDirty) props.onDirty()
        schedule()
      }, [pushUndo, props.onDirty, schedule, applyView])

      const eraseAt = useCallback((point) => {
        const data = dataRef.current
        const radius = width * 1.6 + 6
        const near = (x1, y1, x2, y2, w, h) => {
          const dx = Math.max(x1 - point.x, 0, point.x - (x1 + w))
          const dy = Math.max(y1 - point.y, 0, point.y - (y1 + h))
          return Math.hypot(dx, dy) <= radius
        }
        let changed = false
        const keepStrokes = []
        for (const stroke of data.strokes) {
          let hit = false
          for (const p of stroke.points) {
            if (Math.hypot(p.x - point.x, p.y - point.y) <= radius + stroke.width) { hit = true; break }
          }
          if (hit) changed = true; else keepStrokes.push(stroke)
        }
        if (changed) data.strokes = keepStrokes
        const keepTexts = []
        for (const item of data.texts) {
          const lines = String(item.text).split('\n')
          const blockHeight = lines.length * item.size * 1.45 + 8
          const lineIndex = Math.floor((point.y - item.y) / (item.size * 1.45))
          let glyphHit = false
          if (point.x >= item.x && point.x <= item.x + item.width && lineIndex >= 0 && lineIndex < lines.length) {
            const context = measureRef.current || (measureRef.current = document.createElement('canvas').getContext('2d'))
            if (context) {
              context.font = `${item.size}px ${FONT}`
              let start = item.x
              for (let index = 0; index < lineIndex; index += 1) start += context.measureText(lines[index]).width
              const end = start + context.measureText(lines[lineIndex]).width
              glyphHit = point.x >= start - radius && point.x <= end + radius
            }
          }
          if (glyphHit || near(item.x, item.y, item.x, item.y, item.width, blockHeight)) changed = true
          else keepTexts.push(item)
        }
        if (keepTexts.length !== data.texts.length) data.texts = keepTexts
        const keepImages = []
        for (const image of data.images) {
          if (near(image.x, image.y, image.x, image.y, image.w, image.h)) changed = true
          else keepImages.push(image)
        }
        if (keepImages.length !== data.images.length) data.images = keepImages
        if (changed) {
          cacheDirtyRef.current = true
          if (props.onDirty) props.onDirty()
        }
      }, [width, props.onDirty])

      const touchTapDown = useCallback((event) => {
        const tap = tapRef.current
        if (tap.active === 0) {
          tap.max = 0
          tap.moved = false
          tap.started = Date.now()
          tap.x = event.clientX
          tap.y = event.clientY
        }
        tap.active += 1
        tap.max = Math.max(tap.max, tap.active)
      }, [])

      const touchTapMove = useCallback((event) => {
        const tap = tapRef.current
        if (!tap.active) return
        if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 18) tap.moved = true
      }, [])

      const touchTapEnd = useCallback((event) => {
        const tap = tapRef.current
        if (!tap.active) return
        tap.active = Math.max(0, tap.active - 1)
        if (tap.active) return
        const quick = !tap.moved && Date.now() - tap.started <= 450
        const now = Date.now()
        // 单指连击（「手指不书写」时）：双击撤销、三击重做；连击按落点聚集判断
        if (quick && tap.max === 1 && !fingerDraw) {
          const seq = singleTapRef.current
          const near = seq.count > 0 && Math.hypot(event.clientX - seq.x, event.clientY - seq.y) < 36
          if (near && now - seq.at < 380) seq.count += 1
          else { seq.count = 1; seq.x = event.clientX; seq.y = event.clientY }
          seq.at = now
          if (seq.count === 2) {
            undo()
            if (props.onGesture) props.onGesture(1, 'undo')
          } else if (seq.count >= 3) {
            redo()
            if (props.onGesture) props.onGesture(1, 'redo')
            seq.count = 0
          }
          return
        }
        if (!quick || (tap.max !== 2 && tap.max !== 3)) return
        if (tap.lastCount === tap.max && now - tap.lastAt < 700) {
          tap.lastAt = 0
          tap.lastCount = 0
          if (tap.max === 2) undo()
          else redo()
          if (props.onGesture) props.onGesture(tap.max, tap.max === 2 ? 'undo' : 'redo')
        } else {
          tap.lastAt = now
          tap.lastCount = tap.max
        }
      }, [fingerDraw, props.onGesture, redo, undo])

      const onPointerDown = useCallback((event) => {
        if (event.button != null && event.button > 0) return
        const active = dragRef.current
        if (active && active.pointerId != null && active.pointerId !== event.pointerId) {
          if (event.pointerType === 'pen' && (active.kind === 'pan' || active.kind === 'pinch')) {
            endPreview()
            touchesRef.current.clear()
            tapRef.current = { active: 0, max: 0, moved: false, started: 0, x: 0, y: 0, lastAt: 0, lastCount: 0 }
            dragRef.current = null
          } else if (active.kind !== 'pan' && active.kind !== 'pinch') {
            return
          }
        }
        const isTouch = event.pointerType === 'touch'
        if (event.pointerType === 'pen') lastPenRef.current = Date.now()
        if (isTouch) {
          // 笔落笔后的手掌误触：只拦「拖动/缩放」，短促轻点放行给双击撤销判定
          const palmGuard = !fingerDraw && Date.now() - lastPenRef.current < PALM_GUARD_MS
          touchTapDown(event)
          touchesRef.current.set(event.pointerId, screenPoint(event))
          if (palmGuard) return
          if (touchesRef.current.size >= 2) {
            dragRef.current = null
            marqueeRef.current = null
            const pts = [...touchesRef.current.values()]
            const cx = (pts[0].x + pts[1].x) / 2
            const cy = (pts[0].y + pts[1].y) / 2
            dragRef.current = {
              kind: 'pinch',
              dist: Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)),
              cx, cy, startView: { ...viewRef.current },
            }
            beginPreview()
            return
          }
        }
        const point = worldPoint(event)
        const activeTool = isTouch && !fingerDraw ? 'pan' : tool
        if (activeTool === 'pan') {
          dragRef.current = { kind: 'pan', pointerId: event.pointerId, start: screenPoint(event), startView: { ...viewRef.current } }
          beginPreview()
          inkRef.current.setPointerCapture(event.pointerId)
          return
        }
        inkRef.current.setPointerCapture(event.pointerId)
        if (activeTool === 'text') {
          const hit = [...dataRef.current.texts].reverse().find((item) => {
            const lines = String(item.text).split('\n')
            return point.x >= item.x - 12 && point.x <= item.x + item.width + 12 && point.y >= item.y - 10 && point.y <= item.y + lines.length * item.size * 1.45 + 12
          })
          openEditor(point, hit)
          return
        }
        if (activeTool === 'lasso') {
          const selection = selectionRef.current
          if (selection.length) {
            const bounds = boundsOfItems(dataRef.current, selection)
            if (bounds && point.x >= bounds.x - 12 && point.x <= bounds.x + bounds.w + 12 && point.y >= bounds.y - 12 && point.y <= bounds.y + bounds.h + 12) {
              pushUndo()
              dragRef.current = { kind: 'move', pointerId: event.pointerId, start: point, ids: [...selection], original: {
                strokes: dataRef.current.strokes.filter((s) => selection.includes(s.id)).map((s) => ({ id: s.id, points: s.points.map((p) => ({ ...p })) })),
                texts: dataRef.current.texts.filter((s) => selection.includes(s.id)).map((s) => ({ id: s.id, x: s.x, y: s.y })),
                images: dataRef.current.images.filter((s) => selection.includes(s.id)).map((s) => ({ id: s.id, x: s.x, y: s.y })),
              } }
              return
            }
          }
          marqueeRef.current = [point]
          dragRef.current = { kind: 'lasso', pointerId: event.pointerId }
          return
        }
        if (activeTool === 'eraser') {
          pushUndo()
          dragRef.current = { kind: 'erase', pointerId: event.pointerId }
          eraseAt(point)
          schedule()
          return
        }
        if (activeTool === 'pen' || activeTool === 'ballpoint' || activeTool === 'highlighter') {
          pushUndo()
          const stroke = { id: uid('s'), tool: activeTool, color, width, points: [point] }
          dragRef.current = { kind: 'draw', pointerId: event.pointerId, stroke, started: Date.now() }
          schedule()
        }
      }, [beginPreview, color, eraseAt, fingerDraw, openEditor, pushUndo, schedule, screenPoint, tool, touchTapDown, width, worldPoint])

      const onPointerMove = useCallback((event) => {
        if (event.pointerType === 'pen') lastPenRef.current = Date.now()
        const drag = dragRef.current
        if (drag && drag.pointerId != null && drag.pointerId !== event.pointerId) return
        const isTouch = event.pointerType === 'touch'
        if (isTouch) touchTapMove(event)
        if (isTouch && touchesRef.current.has(event.pointerId)) touchesRef.current.set(event.pointerId, screenPoint(event))
        if (!drag) return
        if (drag.kind === 'pinch' && touchesRef.current.size >= 2) {
          const pts = [...touchesRef.current.values()]
          const cx = (pts[0].x + pts[1].x) / 2
          const cy = (pts[0].y + pts[1].y) / 2
          const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y))
          const scale = clamp(drag.startView.scale * (dist / drag.dist), 0.15, 5)
          const wx = (drag.cx - drag.startView.x) / drag.startView.scale
          const wy = (drag.cy - drag.startView.y) / drag.startView.scale
          viewRef.current = { scale, x: cx - wx * scale, y: cy - wy * scale }
          previewView()
          return
        }
        if (drag.kind === 'pan') {
          const current = screenPoint(event)
          viewRef.current = { ...drag.startView, x: drag.startView.x + current.x - drag.start.x, y: drag.startView.y + current.y - drag.start.y }
          previewView()
          return
        }
        const point = worldPoint(event)
        if (drag.kind === 'draw') {
          const last = drag.stroke.points[drag.stroke.points.length - 1]
          if (Math.hypot(point.x - last.x, point.y - last.y) * viewRef.current.scale < 1.2) return
          drag.stroke.points.push(point)
          schedule()
        } else if (drag.kind === 'erase') {
          eraseAt(point)
          schedule()
        } else if (drag.kind === 'lasso') {
          marqueeRef.current.push(point)
          schedule()
        } else if (drag.kind === 'move') {
          const dx = point.x - drag.start.x
          const dy = point.y - drag.start.y
          const data = dataRef.current
          const idSet = new Set(drag.ids)
          for (const original of drag.original.strokes) {
            const stroke = data.strokes.find((s) => s.id === original.id)
            if (!stroke) continue
            stroke.points = original.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))
          }
          for (const original of drag.original.texts) {
            const item = data.texts.find((s) => s.id === original.id)
            if (item) { item.x = original.x + dx; item.y = original.y + dy }
          }
          for (const original of drag.original.images) {
            const item = data.images.find((s) => s.id === original.id)
            if (item) { item.x = original.x + dx; item.y = original.y + dy }
          }
          cacheDirtyRef.current = true
          schedule()
          if (props.onDirty) props.onDirty()
          void idSet
        }
      }, [eraseAt, previewView, props.onDirty, schedule, screenPoint, touchTapMove, worldPoint])

      const onPointerUp = useCallback((event) => {
        const drag = dragRef.current
        if (event.pointerType === 'touch') touchTapEnd(event)
        if (event.type === 'pointercancel') {
          touchesRef.current.clear()
          tapRef.current.active = 0
          dragRef.current = null
          endPreview()
          schedule()
          return
        }
        if (touchesRef.current.has(event.pointerId)) touchesRef.current.delete(event.pointerId)
        if (drag && drag.kind === 'pinch') {
          if (touchesRef.current.size < 2) {
            dragRef.current = null
            endPreview()
          }
          if (props.onDirty) props.onDirty()
          return
        }
        if (!drag) {
          if (marqueeRef.current && marqueeRef.current.length > 2) {
            const polygon = marqueeRef.current
            const data = dataRef.current
            const ids = []
            for (const stroke of data.strokes) {
              if (stroke.points.some((p) => pointInPolygon(p.x, p.y, polygon))) ids.push(stroke.id)
            }
            for (const item of data.texts) {
              if (rectInPolygon({ x: item.x, y: item.y, w: item.width, h: item.size * 2 }, polygon)) ids.push(item.id)
            }
            for (const image of data.images) {
              if (rectInPolygon({ x: image.x, y: image.y, w: image.w, h: image.h }, polygon)) ids.push(image.id)
            }
            setSelection(ids)
          }
          marqueeRef.current = null
          schedule()
          return
        }
        // 笔尖快速轻点两下＝撤销：两下留下的墨点都清掉，再撤销一笔真实笔画
        if (event.pointerType === 'pen' && drag.kind === 'draw' && drag.stroke) {
          const now = Date.now()
          const tapLike = drag.stroke.points.length <= 2 && now - (drag.started || now) < 320
          if (tapLike) {
            const penTap = penTapRef.current
            const near = penTap.at > 0 && now - penTap.at < 380
              && Math.hypot(event.clientX - penTap.x, event.clientY - penTap.y) < 36
            if (near && penTap.dot) {
              undoRef.current.pop()
              undoRef.current.pop()
              const dots = new Set([penTap.dot.id, drag.stroke.id])
              dataRef.current.strokes = dataRef.current.strokes.filter((s) => !dots.has(s.id))
              penTapRef.current = { at: 0, x: 0, y: 0, dot: null }
              cacheDirtyRef.current = true
              if (undoRef.current.length) {
                redoRef.current = []
                undo()
              } else {
                schedule()
              }
              emitHistory()
              if (props.onDirty) props.onDirty()
              dragRef.current = null
              if (props.onGesture) props.onGesture(1, 'undo')
              return
            }
            penTapRef.current = { at: now, x: event.clientX, y: event.clientY, dot: drag.stroke }
          } else {
            penTapRef.current = { at: 0, x: 0, y: 0, dot: null }
          }
        }
        if (drag.kind === 'draw' && drag.stroke && drag.stroke.points.length) {
          dataRef.current.strokes.push(drag.stroke)
          cacheDirtyRef.current = true
          if (props.onDirty) props.onDirty()
        }
        if (drag.kind === 'lasso') {
          const polygon = marqueeRef.current
          if (polygon && polygon.length > 2) {
            const data = dataRef.current
            const ids = []
            for (const stroke of data.strokes) if (stroke.points.some((p) => pointInPolygon(p.x, p.y, polygon))) ids.push(stroke.id)
            for (const item of data.texts) if (rectInPolygon({ x: item.x, y: item.y, w: item.width, h: item.size * 2 }, polygon)) ids.push(item.id)
            for (const image of data.images) if (rectInPolygon({ x: image.x, y: image.y, w: image.w, h: image.h }, polygon)) ids.push(image.id)
            setSelection(ids)
          } else if (!(event.pointerType === 'touch' && !fingerDraw)) {
            setSelection([])
          }
          marqueeRef.current = null
        }
        if (drag.kind === 'move' || drag.kind === 'pan') {
          if (drag.kind === 'pan') endPreview()
          cacheDirtyRef.current = true
          if (props.onDirty) props.onDirty()
        }
        dragRef.current = null
        schedule()
        emitHistory()
      }, [emitHistory, endPreview, fingerDraw, props.onDirty, props.onGesture, schedule, setSelection, touchTapEnd, undo])

      const onWheel = useCallback((event) => {
        event.preventDefault()
        const rect = inkRef.current.getBoundingClientRect()
        if (event.ctrlKey || event.metaKey || event.altKey) {
          zoomBy(event.deltaY > 0 ? 0.92 : 1.08, { x: event.clientX - rect.left, y: event.clientY - rect.top })
        } else {
          const view = viewRef.current
          view.x -= event.deltaX
          view.y -= event.deltaY
          applyView()
          if (props.onDirty) props.onDirty()
        }
      }, [applyView, props.onDirty, zoomBy])

      useImperativeHandle(ref, () => ({
        getCanvas() {
          return {
            strokes: dataRef.current.strokes,
            texts: dataRef.current.texts,
            images: dataRef.current.images,
            view: { ...viewRef.current },
          }
        },
        undo, redo, deleteSelection, clearSelection, fit, zoomBy,
        addImage, insertText, insertTextBlocks,
        getSelection() { return [...selectionRef.current] },
        selectionSnapshot() {
          const ids = selectionRef.current
          if (!ids.length) return null
          const set = new Set(ids)
          return {
            ids: [...ids],
            strokes: JSON.parse(JSON.stringify(dataRef.current.strokes.filter((s) => set.has(s.id)))),
            texts: JSON.parse(JSON.stringify(dataRef.current.texts.filter((s) => set.has(s.id)))),
            images: JSON.parse(JSON.stringify(dataRef.current.images.filter((s) => set.has(s.id)))),
          }
        },
        async captureBlob(options = {}) {
          const data = dataRef.current
          const ids = options.selection ? selectionRef.current : null
          const set = ids ? new Set(ids) : null
          const include = (id) => !set || set.has(id)
          const strokes = data.strokes.filter((s) => include(s.id))
          const texts = data.texts.filter((s) => include(s.id))
          const images = data.images.filter((s) => include(s.id))
          const bounds = ids && ids.length ? boundsOfItems(data, ids) : contentBounds({ strokes, texts, images }, 24)
          const { w, h } = sizeRef.current
          const box = bounds || { x: (-viewRef.current.x) / viewRef.current.scale, y: (-viewRef.current.y) / viewRef.current.scale, w: w / viewRef.current.scale, h: h / viewRef.current.scale }
          const maxEdge = Math.min(2048, Math.max(256, Number(options.maxEdge) || 1024))
          const type = options.format === 'image/png' ? 'image/png' : 'image/jpeg'
          const quality = type === 'image/jpeg' ? Math.min(0.95, Math.max(0.5, Number(options.quality) || 0.82)) : undefined
          // AI 默认只收长边 1024 的图；屏幕像素放大没有信息增量，只会多付图像 token。
          const scale = Math.min(maxEdge / Math.max(box.w, 1), maxEdge / Math.max(box.h, 1), 1)
          const out = document.createElement('canvas')
          out.width = Math.max(1, Math.round(box.w * scale))
          out.height = Math.max(1, Math.round(box.h * scale))
          const ctx = out.getContext('2d')
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, out.width, out.height)
          ctx.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale)
          for (const image of images) {
            const img = imageFor(image.src)
            if (img.complete && img.naturalWidth) { try { ctx.drawImage(img, image.x, image.y, image.w, image.h) } catch {} }
          }
          for (const stroke of [...strokes.filter((s) => s.tool === 'highlighter'), ...strokes.filter((s) => s.tool !== 'highlighter')]) drawStroke(ctx, stroke)
          for (const item of texts) drawTextItem(ctx, item)
          return blobFromCanvas(out, type, quality)
        },
      }), [addImage, deleteSelection, fit, imageFor, insertText, insertTextBlocks, redo, setSelection, undo, zoomBy])

      const editorStyle = editor ? {
        left: `${editor.left}px`, top: `${editor.top}px`,
        width: `${Math.max(80, editor.width * viewRef.current.scale)}px`,
        fontSize: `${Math.max(12, editor.size * viewRef.current.scale)}px`,
        minHeight: `${Math.max(24, editor.size * 1.6 * viewRef.current.scale)}px`,
        color: editor.color,
      } : undefined

      return h('div', { className: 'hw-canvas-wrap', ref: wrapRef },
        h('canvas', { className: 'hw-bg-canvas', ref: bgRef }),
        h('canvas', {
          className: 'hw-ink-canvas', ref: inkRef, 'data-tool': tool,
          onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp, onWheel,
          style: { touchAction: 'none' },
        }),
        editor ? h('textarea', {
          className: 'hw-editor', ref: editorRef, style: editorStyle, value: editor.value,
          onChange: (event) => setEditor({ ...editor, value: event.target.value }),
          onBlur: (event) => commitEditor(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Escape') { event.preventDefault(); setEditor(null) }
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commitEditor(event.target.value) }
            event.stopPropagation()
          },
        }) : null,
        selCount > 0 ? h('div', { className: 'hw-selection-bar' },
          h('button', { className: 'hw-mini', onClick: () => props.onDiscussSelection && props.onDiscussSelection() }, h(Icon, { name: 'spark', size: 13 }), '与 AI 讨论'),
          h('button', { className: 'hw-mini', onClick: () => props.onInsertToChat && props.onInsertToChat() }, h(Icon, { name: 'chat', size: 13 }), '咨询'),
          h('button', { className: 'hw-mini hw-danger', onClick: deleteSelection }, h(Icon, { name: 'trash', size: 13 }), '删除'),
        ) : null,
        h('div', { className: 'hw-hidden' }, `${zoomLabel}`),
      )
    })

    function metaFrom(n) {
      const texts = (n.canvas?.texts || []).map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim()
      const chat = (n.ai?.messages || []).map((message) => message.text).join(' ').replace(/\s+/g, ' ').trim()
      return {
        id: n.id, title: n.title, titleEdited: n.titleEdited === true, folderId: n.folderId || '',
        createdAt: n.createdAt, updatedAt: n.updatedAt, openedAt: n.openedAt || n.updatedAt,
        paper: n.paper, strokes: (n.canvas?.strokes || []).length, texts: (n.canvas?.texts || []).length,
        images: (n.canvas?.images || []).length, messages: (n.ai?.messages || []).length,
        excerpt: (texts || n.ocr?.text || chat || '').slice(0, 280),
      }
    }
    function upsertNoteMeta(index, meta) {
      const notes = [...index.notes]
      const at = notes.findIndex((item) => item.id === meta.id)
      if (at >= 0) notes[at] = meta; else notes.unshift(meta)
      return { ...index, notes }
    }
    function folderOptions(folders, parentId = '', depth = 0, out = []) {
      for (const folder of folders.filter((item) => (item.parentId || '') === parentId)) {
        out.push({ id: folder.id, label: `${'　'.repeat(depth)}${depth ? '└ ' : ''}${folder.name}` })
        folderOptions(folders, folder.id, depth + 1, out)
      }
      return out
    }
    function maxSeq(source) {
      let max = 0
      try {
        for (const entry of source.getSnapshot().entries) {
          const event = entry.event
          if (event && typeof event.seq === 'number' && event.seq > max) max = event.seq
        }
      } catch {}
      return max
    }
    function messageText(message) {
      if (!message || typeof message !== 'object') return ''
      if (typeof message.text === 'string') return message.text
      const content = message.content || (message.message && message.message.content)
      if (!Array.isArray(content)) return ''
      return content.filter((block) => block && block.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('')
    }
    function blobDataUrl(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取画布失败'))
        reader.readAsDataURL(blob)
      })
    }
    function aiPresetName() {
      try {
        const saved = String(localStorage.getItem('dsh.hw.agentPreset') || '').trim()
        return saved || 'notebook'
      } catch { return 'notebook' }
    }
    function aiTimeoutMs() {
      try {
        const saved = Number(localStorage.getItem('dsh.hw.aiTimeoutMs'))
        if (Number.isFinite(saved) && saved >= 60000) return Math.min(1800000, saved)
      } catch {}
      return 300000
    }
    function estimateImageTokens(width, height) {
      // DeepSeek 的视觉编码按 28px patch 计，单图封顶约 1024 token。
      return Math.min(1024, Math.max(1, Math.ceil(width / 28) * Math.ceil(height / 28)))
    }
    function usageOf(event) {
      const data = event && event.data
      const usage = data && (data.usage || (data.message && data.message.usage))
      if (!usage || typeof usage !== 'object') return null
      return {
        input: Number(usage.inputTokens ?? usage.input ?? 0) || 0,
        output: Number(usage.outputTokens ?? usage.output ?? 0) || 0,
        cacheRead: Number(usage.cacheReadTokens ?? usage.cacheRead ?? 0) || 0,
      }
    }
    function historyDigest(messages, limit = 3) {
      const recent = (messages || []).filter((message) => message.text).slice(-limit)
      if (!recent.length) return ''
      return recent.map((message) => {
        const role = message.role === 'user' ? '我' : '你'
        const text = String(message.text).replace(/\s+/g, ' ').trim().slice(0, 120)
        return `${role}：${text}`
      }).join('\n')
    }
    async function imageMetrics(blob) {
      try {
        const bitmap = await createImageBitmap(blob)
        const metrics = { width: bitmap.width, height: bitmap.height }
        bitmap.close()
        return metrics
      } catch { return { width: 0, height: 0 } }
    }
    function formatUsage(meta) {
      const usage = meta && meta.usage
      if (!usage) return ''
      const k = (value) => value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value || 0)
      return ` · 入${k(usage.input)} 出${k(usage.output)} 缓${k(usage.cacheRead)}`
    }

    function dataUrlToBlob(dataUrl) {
      const comma = dataUrl.indexOf(',')
      if (comma < 0) throw new Error('音频数据无效')
      const head = dataUrl.slice(0, comma)
      const mime = (/^data:([^;]+)/.exec(head) || [])[1] || 'audio/webm'
      const binary = atob(dataUrl.slice(comma + 1))
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      return new Blob([bytes], { type: mime })
    }

    const ASR_ENDPOINT = (() => {
      try {
        const saved = (localStorage.getItem('dsh.hw.asr') || '').trim().replace(/\/+$/, '')
        if (!saved) return '/api/handwriting-notebook/asr'
        return /\/asr$/.test(saved) ? saved : `${saved}/asr`
      } catch { return '/api/handwriting-notebook/asr' }
    })()

    async function blobToWav16k(blob) {
      const context = new AudioContext()
      let buffer
      try {
        buffer = await context.decodeAudioData(await blob.arrayBuffer())
      } finally {
        await context.close().catch(() => {})
      }
      const rate = 16000
      const length = Math.max(1, Math.ceil(buffer.duration * rate))
      const offline = new OfflineAudioContext(1, length, rate)
      const source = offline.createBufferSource()
      source.buffer = buffer
      source.connect(offline.destination)
      source.start()
      const rendered = await offline.startRendering()
      const samples = rendered.getChannelData(0)
      const wav = new ArrayBuffer(44 + samples.length * 2)
      const view = new DataView(wav)
      const write = (offset, text) => { for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index)) }
      write(0, 'RIFF')
      view.setUint32(4, 36 + samples.length * 2, true)
      write(8, 'WAVEfmt ')
      view.setUint32(16, 16, true)
      view.setUint16(20, 1, true)
      view.setUint16(22, 1, true)
      view.setUint32(24, rate, true)
      view.setUint32(28, rate * 2, true)
      view.setUint16(32, 2, true)
      view.setUint16(34, 16, true)
      write(36, 'data')
      view.setUint32(40, samples.length * 2, true)
      for (let index = 0; index < samples.length; index += 1) {
        const value = Math.max(-1, Math.min(1, samples[index]))
        view.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true)
      }
      return new Blob([wav], { type: 'audio/wav' })
    }

    // rawWav=true 时调用方已转好 16k WAV；false 时发原始压缩音频交给宿主转码，宿主不支持转码则本机兜底转码再发一次
    async function transcribeLocally(blob, rawWav = true, fallback = null) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 120000)
      try {
        const response = await fetch(ASR_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: blob, signal: controller.signal })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || body.ok === false) {
          if (!rawWav && body.code === 'ASR_TRANSCODE_UNAVAILABLE') {
            const wav = await blobToWav16k(fallback || blob)
            const retry = await fetch(ASR_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: wav, signal: controller.signal })
            const retryBody = await retry.json().catch(() => ({}))
            if (!retry.ok || retryBody.ok === false) throw new Error(retryBody.error || `转写失败 ${retry.status}`)
            return String(retryBody.text || '').trim().slice(0, 2000)
          }
          throw new Error(body.error || `转写失败 ${response.status}`)
        }
        return String(body.text || '').trim().slice(0, 2000)
      } finally {
        clearTimeout(timer)
      }
    }

    // 首行标题、其余每行一块；去掉 Markdown 符号与编号。少于两行算整理失败。
    function parseOrganized(text) {
      const lines = String(text || '')
        .replace(/```[a-zA-Z0-9]*/g, '')
        .split(/\r?\n/)
        .map((line) => line
          .replace(/^\s*#{1,6}\s*/, '')
          .replace(/^\s*(?:[-*+•·]|\d+[.)、])\s*/, '')
          .replace(/[*`_~]/g, '')
          .trim())
        .filter(Boolean)
      if (lines.length < 2) return null
      return { title: lines[0], lines: lines.slice(1, 7) }
    }

    // AI 不可用时：按句子切块，保留原话，不加标题
    function splitFallback(text) {
      return String(text || '')
        .split(/(?<=[。！？!?；;])|\n+/)
        .map((sentence) => sentence.trim())
        .filter(Boolean)
        .slice(0, 6)
    }

    function aiFailureText(body) {
      const map = {
        NO_KEY: '未配置 GLM Key：先在 config.json 填 ai.apiKey',
        BAD_KEY: 'GLM Key 无效或没有权限',
        RATE_LIMIT: 'GLM 免费档限流（已自动重试一次），等 10 秒再点',
        NETWORK: 'GLM 网络请求失败',
        EMPTY: 'GLM 返回空内容',
        TRUNCATED: '模型思考占满 token 预算，没写出正文：把 ai.organizeModel 换成 glm-4.5-flash',
        FORMAT: '模型没按「标题 + 短句」输出，换 ai.organizeModel 再试',
      }
      if (body && typeof body.code === 'string' && body.code.indexOf('HTTP_') === 0) {
        return `GLM 请求失败（HTTP ${body.code.slice(5)}）`
      }
      return (body && (map[body.code] || body.error)) || 'AI 整理失败'
    }

    // 只发转写文字，不带画布图、不带图片；失败原样返回给 UI，不兜底写入
    async function postAiOrganize(text) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 45000)
      try {
        const response = await fetch(API.aiOrganize, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text }),
          signal: controller.signal,
        })
        try { return await response.json() } catch { return null }
      } finally {
        clearTimeout(timer)
      }
    }

    function audioTitle(item) {
      const title = String((item && item.title) || '').trim()
      return title || `录音 · ${fmtTime(item && item.createdAt)}`
    }

    function AudioPlayer(props) {
      const item = props.item
      const audioRef = useRef(null)
      const [url, setUrl] = useState('')
      const [playing, setPlaying] = useState(false)
      const [now, setNow] = useState(0)
      const [duration, setDuration] = useState(item.duration || 0)
      const [error, setError] = useState('')
      const [editing, setEditing] = useState(false)
      const [draft, setDraft] = useState(item.transcript || '')
      const [titleEditing, setTitleEditing] = useState(false)
      const [titleDraft, setTitleDraft] = useState(item.title || '')

      useEffect(() => {
        setDraft(item.transcript || '')
      }, [item.transcript])

      useEffect(() => {
        setTitleDraft(item.title || '')
      }, [item.title])

      useEffect(() => {
        let objectUrl = ''
        setError('')
        setNow(0)
        setPlaying(false)
        if (!item.src) return undefined
        try {
          objectUrl = URL.createObjectURL(dataUrlToBlob(item.src))
          setUrl(objectUrl)
        } catch {
          setUrl(item.src)
        }
        return () => {
          if (objectUrl) URL.revokeObjectURL(objectUrl)
        }
      }, [item.src])

      useEffect(() => {
        const el = audioRef.current
        if (!el) return undefined
        const onTime = () => setNow(el.currentTime || 0)
        const onMeta = () => { if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration) }
        const onEnd = () => { setPlaying(false); setNow(0) }
        const onError = () => setError('无法播放这段录音')
        el.addEventListener('timeupdate', onTime)
        el.addEventListener('loadedmetadata', onMeta)
        el.addEventListener('ended', onEnd)
        el.addEventListener('error', onError)
        return () => {
          el.removeEventListener('timeupdate', onTime)
          el.removeEventListener('loadedmetadata', onMeta)
          el.removeEventListener('ended', onEnd)
          el.removeEventListener('error', onError)
        }
      }, [url])

      const toggle = async () => {
        const el = audioRef.current
        if (!el) return
        if (!el.paused) { el.pause(); setPlaying(false); return }
        try {
          await el.play()
          setPlaying(true)
          setError('')
        } catch (error) {
          setError(error && error.name === 'NotAllowedError' ? '浏览器拦截了播放，请再点一次' : '点按无法播放，可能格式不受支持')
        }
      }

      const clock = (ms) => {
        const total = Math.max(0, Math.floor(ms / 1000))
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
      }

      const commitTranscript = () => {
        const text = draft.trim().slice(0, 2000)
        setEditing(false)
        if (text !== (item.transcript || '')) props.onTranscript(item.id, text)
      }

      const commitTitle = () => {
        const text = titleDraft.trim().slice(0, 80)
        setTitleEditing(false)
        setTitleDraft(text)
        if (text !== (item.title || '')) props.onRename(item.id, text)
      }

      return h('div', { className: 'hw-audio-item' },
        h('div', { className: 'hw-audio-player' },
          h('button', {
            className: `hw-audio-play${playing ? ' hw-on' : ''}`,
            title: playing ? '暂停录音' : '播放录音',
            'aria-label': playing ? '暂停录音' : '播放录音',
            onClick: toggle,
          }, h(Icon, { name: playing ? 'pause' : 'play', size: 14 })),
          h('div', { className: 'hw-audio-info' },
            titleEditing
              ? h('input', {
                  className: 'hw-audio-name-input',
                  value: titleDraft,
                  maxLength: 80,
                  autoFocus: true,
                  placeholder: '录音名称',
                  onChange: (event) => setTitleDraft(event.target.value),
                  onBlur: commitTitle,
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                    if (event.key === 'Escape') {
                      setTitleDraft(item.title || '')
                      setTitleEditing(false)
                    }
                  },
                })
              : h('button', {
                  className: 'hw-audio-name',
                  title: '重命名录音',
                  onClick: () => setTitleEditing(true),
                },
                  h('span', { className: 'hw-audio-name-text' }, audioTitle(item)),
                  h(Icon, { name: 'edit', size: 10 }),
                ),
            h('div', { className: 'hw-audio-sub' }, error || `${clock(now * 1000)} / ${clock(duration * 1000)}`),
          ),
          h('button', { className: 'hw-iconbtn', title: '删除录音', onClick: () => props.onDelete(item.id) }, h(Icon, { name: 'trash', size: 14 })),
          h('audio', { ref: audioRef, src: url || undefined, preload: 'metadata', style: { display: 'none' } }),
        ),
        h('div', { className: 'hw-audio-transcript-row' },
          editing
            ? h('textarea', {
                className: 'hw-audio-transcript-input', value: draft, rows: 2, autoFocus: true,
                placeholder: '输入或修改转写…',
                onChange: (event) => setDraft(event.target.value),
                onBlur: commitTranscript,
              })
            : h('div', {
                className: `hw-audio-transcript${item.transcript ? '' : ' hw-empty-transcript'}`,
                title: '点击修改转写',
                onClick: () => setEditing(true),
              }, item.transcript || '无转写，点此补写'),
          h('button', {
            className: 'hw-audio-transcribe',
            disabled: props.transcribing,
            title: item.transcript ? '重新转写这段录音' : '转写这段录音',
            onClick: () => props.onTranscribe(item),
          }, props.transcribing ? '转写中…' : (item.transcript ? '重新转写' : '转写')),
        ),
        h('div', { className: 'hw-audio-transcript-row' },
          h('button', {
            className: `hw-audio-transcribe${item.transcript ? '' : ' hw-audio-transcribe-muted'}`,
            disabled: props.organizing,
            title: item.transcript ? '按原话分句写入画布末尾' : '先转写这段录音',
            onClick: () => props.onVerbatim(item),
          }, '原话写入'),
          h('button', {
            className: `hw-audio-transcribe${props.aiConfigured && item.transcript ? '' : ' hw-audio-transcribe-muted'}`,
            disabled: props.organizing,
            title: !item.transcript ? '先转写这段录音' : (props.aiConfigured ? '用 GLM 整理成要点，写入画布末尾' : '先在 config.json 填 GLM Key'),
            onClick: () => props.onAiOrganize(item),
          }, props.organizing ? 'AI 整理中…' : 'AI 整理'),
        ),
      )
    }

    function NotebookPage(props) {
      const appCtx = props.appCtx
      const boardRef = useRef(null)
      const noteRef = useRef(null)
      const activeIdRef = useRef('')
      const indexRef = useRef({ folders: [], notes: [] })
      const saveTimerRef = useRef(0)
      const saveChainRef = useRef(Promise.resolve())
      const lastPersistAtRef = useRef(Date.now())
      const homeWarnedRef = useRef(false)
      const chatBodyRef = useRef(null)
      const composeRef = useRef(null)
      const imageInputRef = useRef(null)
      const importInputRef = useRef(null)
      const sessionRef = useRef(null)
      const sessionSourceRef = useRef(null)
      const sendingRef = useRef(false)
      const proactiveRef = useRef(false)
      const proactiveTimerRef = useRef(0)
      const lastProactiveRef = useRef(0)
      const streamRef = useRef('')
      const mountedRef = useRef(true)
      const bootedRef = useRef(false)
      const sendRef = useRef(null)
      const deletedRef = useRef(new Set())
      const recorderRef = useRef(null)
      const recordChunksRef = useRef([])
      const recordTimerRef = useRef(0)
      const recordStartedRef = useRef(0)
      const lastSendRef = useRef(null)
      const turnUsageRef = useRef({ input: 0, output: 0, cacheRead: 0 })
      const turnStepsRef = useRef(0)
      const turnToolsRef = useRef(0)
      const startedAtRef = useRef(0)

      const [index, setIndex] = useState({ folders: [], notes: [] })
      const [loading, setLoading] = useState(true)
      const [offline, setOffline] = useState(false)
      const [activeId, setActiveId] = useState('')
      const [note, setNote] = useState(null)
      const [search, setSearch] = useState('')
      const [searchResults, setSearchResults] = useState(null)
      const [searching, setSearching] = useState(false)
      const [leftOpen, setLeftOpen] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth >= 900))
      const [rightOpen, setRightOpen] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth >= 1180))
      const [zen, setZen] = useState(false)
      const rootRef = useRef(null)
      const [tool, setTool] = useState('pen')
      const [color, setColor] = useState(COLORS[0])
      const [width, setWidth] = useState(2.4)
      const [fingerDraw, setFingerDraw] = useState(false)
      const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false })
      const [zoom, setZoom] = useState(100)
      const [saveState, setSaveState] = useState('saved')
      const [hostInfo, setHostInfo] = useState(null)
      const [homeError, setHomeError] = useState('')
      const [activity, setActivity] = useState({ daily: [], total: { created: 0, edited: 0 } })
      const [quickRecordId, setQuickRecordId] = useState('')
      const [recordForContext, setRecordForContext] = useState(false)
      const [importConflict, setImportConflict] = useState(null)
      const [chat, setChat] = useState([])
      const [stream, setStream] = useState('')
      const [sending, setSending] = useState(false)
      const [elapsedSec, setElapsedSec] = useState(0)
      const [presetInfo, setPresetInfo] = useState(null)
      const [chatError, setChatError] = useState('')
      const [selectionCount, setSelectionCount] = useState(0)
      const [textDraft, setTextDraft] = useState('')
      const [proactive, setProactive] = useState(() => {
        try { return localStorage.getItem('dsh.hw.proactive') === '1' } catch { return false }
      })
      const [toast, setToast] = useState('')
      const [openFolders, setOpenFolders] = useState(() => {
        try { return JSON.parse(localStorage.getItem('dsh.hw.folders') || '{}') } catch { return {} }
      })
      const [selectedFolder, setSelectedFolder] = useState('')
      const [newFolder, setNewFolder] = useState(null)
      const [renamingFolder, setRenamingFolder] = useState('')
      const [folderDraft, setFolderDraft] = useState('')
      const [renamingNote, setRenamingNote] = useState('')
      const [renamingLoc, setRenamingLoc] = useState('')
      const [noteDraft, setNoteDraft] = useState('')
      const [rowTools, setRowTools] = useState('')
      const [pendingDelete, setPendingDelete] = useState('')
      const [pendingFolderDelete, setPendingFolderDelete] = useState('')
      const [recording, setRecording] = useState(false)
      const [recordMs, setRecordMs] = useState(0)
      const [transcribingAudio, setTranscribingAudio] = useState('')
      const [organizingAudio, setOrganizingAudio] = useState('')
      const [aiConfigured, setAiConfigured] = useState(false)
      const [aiSettingsOpen, setAiSettingsOpen] = useState(false)
      const [aiSaving, setAiSaving] = useState(false)
      const [aiForm, setAiForm] = useState({ apiKey: '', model: '', organizeModel: '', baseUrl: '' })
      const [aiKeyHint, setAiKeyHint] = useState('')
      const [contexts, setContexts] = useState([])
      const [contextMenu, setContextMenu] = useState(false)
      const [fallbackFull, setFallbackFull] = useState(false)
      const nativeFsRef = useRef(false)

      const contextSeqRef = useRef(0)
      const contextMenuRef = useRef(null)
      const toastTimerRef = useRef(0)
      const showToast = useCallback((message, ms = 2600) => {
        setToast(message)
        clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setToast(''), ms)
      }, [])

      useEffect(() => { indexRef.current = index }, [index])
      useEffect(() => { noteRef.current = note }, [note])
      useEffect(() => {
        const ai = note && note.ai
        if (!ai || !ai.agentPreset) { setPresetInfo(null); return }
        setPresetInfo({ preset: ai.agentPreset, requested: ai.presetRequested || 'notebook', fallback: ai.presetFallback === true, reason: ai.presetReason || '' })
      }, [note && note.id, note && note.ai && note.ai.agentPreset, note && note.ai && note.ai.presetFallback])
      useEffect(() => { activeIdRef.current = activeId }, [activeId])
      useEffect(() => { proactiveRef.current = proactive }, [proactive])
      useEffect(() => () => {
        mountedRef.current = false
        clearTimeout(saveTimerRef.current)
        clearTimeout(proactiveTimerRef.current)
        clearTimeout(toastTimerRef.current)
        clearInterval(recordTimerRef.current)
        if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
        if (recorderRef.current) recorderRef.current.stream.getTracks().forEach((track) => track.stop())
        if (sessionRef.current && sessionRef.current.release) sessionRef.current.release()
      }, [])
      useEffect(() => {
        try { localStorage.setItem('dsh.hw.folders', JSON.stringify(openFolders)) } catch {}
      }, [openFolders])
      useEffect(() => {
        if (note && note.ai) setChat(note.ai.messages || [])
      }, [note && note.id])
      useEffect(() => {
        const body = chatBodyRef.current
        if (body) body.scrollTop = body.scrollHeight
      }, [chat, stream, rightOpen])
      useEffect(() => {
        const sync = () => {
          if (document.fullscreenElement) {
            nativeFsRef.current = true
            setFallbackFull(false)
            return
          }
          if (nativeFsRef.current) {
            nativeFsRef.current = false
            setZen(false)
          }
        }
        document.addEventListener('fullscreenchange', sync)
        return () => document.removeEventListener('fullscreenchange', sync)
      }, [])

      const toggleZen = useCallback(() => {
        if (zen) {
          if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {})
          nativeFsRef.current = false
          setFallbackFull(false)
          setZen(false)
          return
        }
        setZen(true)
        setRightOpen(false)
        const el = rootRef.current
        const fallback = () => {
          nativeFsRef.current = false
          setFallbackFull(true)
          showToast('系统全屏不可用，已切换为铺满模式')
        }
        try {
          const result = el && el.requestFullscreen ? el.requestFullscreen() : null
          if (!result || typeof result.catch !== 'function') fallback()
          else result.catch(fallback)
        } catch {
          fallback()
        }
      }, [showToast, zen])

      const patchNote = useCallback((updater) => {
        const current = noteRef.current
        if (!current) return null
        const next = typeof updater === 'function' ? updater(current) : { ...current, ...updater }
        noteRef.current = next
        setNote(next)
        return next
      }, [])

      const persist = useCallback(() => {
        const run = async () => {
          const current = noteRef.current
          if (!current) return
          if (deletedRef.current.has(current.id)) return
          const board = boardRef.current
          const canvas = board ? board.getCanvas() : current.canvas
          let title = current.title
          if (!current.titleEdited) {
            const typed = (canvas.texts || []).map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim()
            if (typed) title = typed.slice(0, 30)
          }
          const payload = { ...current, title, canvas, updatedAt: new Date().toISOString() }
          const meta = metaFrom(payload)
          cacheNote(payload)
          noteRef.current = { ...current, title, updatedAt: payload.updatedAt }
          setNote((previous) => previous ? { ...previous, title, updatedAt: payload.updatedAt } : previous)
          setIndex((previous) => {
            const next = upsertNoteMeta(previous, meta)
            writeLocalIndex(next)
            return next
          })
          if (activeIdRef.current !== payload.id) return
          lastPersistAtRef.current = Date.now()
          setSaveState('saving')
          try {
            const body = await api(API.save, { method: 'POST', body: JSON.stringify({ note: payload }) })
            if (!mountedRef.current) return
            if (body && body.meta) {
              setIndex((previous) => {
                const next = upsertNoteMeta(previous, body.meta)
                writeLocalIndex(next)
                return next
              })
            }
            setSaveState('saved')
            setOffline(false)
          } catch (error) {
            if (!mountedRef.current) return
            setSaveState('offline')
            setOffline(true)
            writeLocalIndex(indexRef.current)
          }
        }
        saveChainRef.current = saveChainRef.current.then(run, run)
        return saveChainRef.current
      }, [])

      const scheduleSave = useCallback(() => {
        setSaveState((previous) => (previous === 'saving' ? previous : 'dirty'))
        clearTimeout(saveTimerRef.current)
        if (Date.now() - lastPersistAtRef.current >= SAVE_THROTTLE_MS) {
          persist()
          return
        }
        saveTimerRef.current = setTimeout(() => persist(), AUTO_SAVE_MS)
      }, [persist])

      const stopRecording = useCallback(() => {
        const recorder = recorderRef.current
        if (!recorder || recorder.state === 'inactive') return
        recorder.stop()
      }, [])

      const startRecording = useCallback(async (options = {}) => {
        const forContext = options && options.forContext === true
        setRecordForContext(forContext)
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
          showToast('当前浏览器不支持录音')
          setRecordForContext(false)
          return
        }
        const current = noteRef.current
        if (!current) return
        let stream
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          })
        } catch (error) {
          showToast(`无法使用麦克风：${error.message}`)
          setRecordForContext(false)
          return
        }
        const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
        const mimeType = types.find((type) => {
          try { return MediaRecorder.isTypeSupported(type) } catch { return false }
        })
        let recorder
        try {
          recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
        } catch (error) {
          stream.getTracks().forEach((track) => track.stop())
          showToast(`无法开始录音：${error.message}`)
          return
        }
        const noteId = current.id
        recorderRef.current = recorder
        recordChunksRef.current = []
        recordStartedRef.current = Date.now()
        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size) recordChunksRef.current.push(event.data)
        }
        recorder.onstop = async () => {
          clearInterval(recordTimerRef.current)
          const elapsed = Date.now() - recordStartedRef.current
          const chunks = recordChunksRef.current.splice(0)
          stream.getTracks().forEach((track) => track.stop())
          recorderRef.current = null
          setRecording(false)
          setRecordMs(0)
          if (!chunks.length) return
          const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
          if (blob.size > 8 * 1024 * 1024) {
            showToast('录音太长，已丢弃（上限 8MB）')
            return
          }
          if (activeIdRef.current !== noteId) return
          let storedBlob = blob
          let storedMime = blob.type || 'audio/webm'
          if (/mp4|m4a|aac/i.test(storedMime)) {
            try {
              const wav = await blobToWav16k(blob)
              if (wav.size > 8 * 1024 * 1024) {
                showToast('转成 WAV 后超过 8MB，已丢弃；请缩短录音')
                return
              }
              storedBlob = wav
              storedMime = 'audio/wav'
            } catch {
              showToast('当前浏览器无法把 MP4 录音转为 WAV，已保留原录音')
            }
          }
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result || ''))
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(storedBlob)
          }).catch(() => '')
          if (!dataUrl || !mountedRef.current) return
          const entry = {
            id: `a-${Date.now().toString(36)}`,
            mime: storedMime.split(';')[0].trim().toLowerCase(),
            src: dataUrl,
            duration: Math.round(elapsed / 100) / 10,
            createdAt: new Date().toISOString(),
            transcript: '',
            title: '',
          }
          patchNote((previous) => ({ ...previous, audio: [...(previous.audio || []), entry].slice(-60) }))
          await persist()
          if (!mountedRef.current) return
          if (forContext) {
            setQuickRecordId(entry.id)
            showToast('录音已保存；正在转写并加入对话')
          } else {
            showToast('录音已保存；点录音条目里的「转写」')
          }
        }
        recorder.start(1000)
        setRecording(true)
        setRecordMs(0)
        clearInterval(recordTimerRef.current)
        recordTimerRef.current = setInterval(() => {
          const elapsed = Date.now() - recordStartedRef.current
          setRecordMs(elapsed)
          if (elapsed >= 10 * 60 * 1000) {
            showToast('录音已达 10 分钟，自动停止')
            stopRecording()
          }
        }, 250)
        showToast('录音中…停后点录音条目里的「转写」')
      }, [patchNote, persist, showToast, stopRecording])

      const deleteAudio = useCallback((id) => {
        patchNote((previous) => ({ ...previous, audio: (previous.audio || []).filter((item) => item.id !== id) }))
        persist()
      }, [patchNote, persist])

      const updateAudioTranscript = useCallback((id, transcript) => {
        patchNote((previous) => ({
          ...previous,
          audio: (previous.audio || []).map((item) => (item.id === id ? { ...item, transcript } : item)),
        }))
        persist()
      }, [patchNote, persist])

      const renameAudio = useCallback((id, title) => {
        patchNote((previous) => ({
          ...previous,
          audio: (previous.audio || []).map((item) => (item.id === id ? { ...item, title } : item)),
        }))
        persist()
      }, [patchNote, persist])

      const transcribeAudio = useCallback(async (entry) => {
        if (!entry || !entry.src || transcribingAudio) return
        const noteId = activeIdRef.current
        setTranscribingAudio(entry.id)
        showToast('正在转写录音…', 6000)
        try {
          const text = await transcribeLocally(dataUrlToBlob(entry.src), false, dataUrlToBlob(entry.src))
          if (!text) throw new Error('没有听清')
          if (activeIdRef.current !== noteId || !mountedRef.current) return
          patchNote((previous) => ({
            ...previous,
            audio: (previous.audio || []).map((item) => (item.id === entry.id ? { ...item, transcript: text } : item)),
          }))
          await persist()
          if (mountedRef.current) showToast('转写完成，可点击文字修改')
        } catch (error) {
          if (mountedRef.current) showToast(`转写失败：${error && error.name === 'AbortError' ? '超时' : (error.message || '未知错误')}`, 4200)
        } finally {
          if (mountedRef.current) setTranscribingAudio('')
        }
      }, [patchNote, persist, showToast, transcribingAudio])

      const clock = (ms) => {
        const total = Math.max(0, Math.floor(ms / 1000))
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
      }

      const loadIndexRemote = useCallback(async (query = '') => {
        const body = await api(API.index + (query ? `?q=${encodeURIComponent(query)}` : ''))
        if (query) setSearchResults(body.index.notes || [])
        else {
          setIndex(body.index)
          writeLocalIndex(body.index)
          setOffline(false)
          if (body.mode) setHostInfo({
            mode: body.mode, label: body.hostLabel || '', dataHome: body.dataHome || null,
            version: body.version || '', mismatch: body.version !== CLIENT_VERSION,
          })
          if (body.dataHome && body.dataHome.writable === false && !homeWarnedRef.current) {
            homeWarnedRef.current = true
            setHomeError(`数据目录不可写：${body.dataHome.path}${body.dataHome.error ? `（${body.dataHome.error}）` : ''}`)
            setTimeout(() => { if (mountedRef.current) setHomeError('') }, 12000)
          }
        }
        return body.index
      }, [])

      const loadActivity = useCallback(async () => {
        try {
          const body = await api(API.activity + '?days=140')
          if (mountedRef.current && body && Array.isArray(body.daily)) setActivity(body)
        } catch {}
      }, [])

      useEffect(() => {
        loadActivity()
        const timer = setInterval(loadActivity, 60000)
        return () => clearInterval(timer)
      }, [loadActivity])

      useEffect(() => {
        let alive = true
        api(API.aiStatus)
          .then((body) => {
            if (!alive) return
            setAiConfigured(body && body.configured === true)
            setAiKeyHint(body && body.keyHint ? body.keyHint : '')
            setAiForm((form) => ({
              ...form,
              model: (body && body.model) || form.model,
              organizeModel: (body && body.organizeModel) || form.organizeModel,
              baseUrl: (body && body.baseUrl) || form.baseUrl,
            }))
          })
          .catch(() => { if (alive) setAiConfigured(false) })
        return () => { alive = false }
      }, [])

      const openAiSettings = useCallback(() => {
        setAiSettingsOpen(true)
        api(API.aiStatus)
          .then((body) => {
            setAiConfigured(body && body.configured === true)
            setAiKeyHint(body && body.keyHint ? body.keyHint : '')
            setAiForm((form) => ({
              apiKey: '',
              model: (body && body.model) || form.model,
              organizeModel: (body && body.organizeModel) || form.organizeModel,
              baseUrl: (body && body.baseUrl) || form.baseUrl,
            }))
          })
          .catch(() => {})
      }, [])

      const saveAiSettings = useCallback(async () => {
        if (aiSaving) return
        setAiSaving(true)
        try {
          const response = await fetch(API.aiConfig, {
            method: 'POST',
            credentials: 'include',
            cache: 'no-store',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              apiKey: aiForm.apiKey,
              model: aiForm.model,
              organizeModel: aiForm.organizeModel,
              baseUrl: aiForm.baseUrl,
            }),
          })
          const body = await response.json().catch(() => null)
          if (!body || body.ok !== true) {
            showToast(`保存失败：${(body && body.error) || `HTTP ${response.status}`}`, 4200)
            return
          }
          setAiConfigured(body.configured === true)
          setAiKeyHint(body.keyHint || '')
          setAiForm((form) => ({ ...form, apiKey: '' }))
          setAiSettingsOpen(false)
          showToast(body.configured ? '已保存，可以直接「AI 整理」了' : '已保存（还没有 Key，AI 按钮仍置灰）', 3600)
        } catch (error) {
          showToast(`保存失败：${error && error.message ? error.message : '网络错误'}`, 4200)
        } finally {
          setAiSaving(false)
        }
      }, [aiForm, aiSaving, showToast])

      const ensureSession = useCallback(async (current, options = {}) => {
        const sessions = appCtx.sessions || (typeof appCtx.get === 'function' ? appCtx.get('sessions') : null)
        if (!sessions) throw new Error('DSH 会话服务未就绪')
        const preset = aiPresetName()
        const turnCount = Number(current.ai && current.ai.turnCount) || 0
        // 会话内每轮都会重发之前的画布截图，2 轮后重建会话最省 token
        const fresh = options.fresh === true || !(current.ai && current.ai.sessionId)
          || current.ai.agentPreset !== preset || turnCount >= 2
        if (!fresh) {
          try {
            if (sessionRef.current && sessionRef.current.release) sessionRef.current.release()
            const ref = sessions.retain(current.ai.sessionId, { source: 'handwriting-notebook' })
            await ref.ready
            sessionRef.current = ref
            return { ref, fresh: false, preset: current.ai.agentPreset, digest: '' }
          } catch {}
        }
        if (sessionRef.current && sessionRef.current.release) { sessionRef.current.release(); sessionRef.current = null }
        let sessionId = ''
        let usedPreset = preset
        const attempts = [...new Set([preset, 'minimal', 'standard'].filter(Boolean))]
        const reasons = []
        for (const candidate of attempts) {
          try {
            sessionId = await sessions.create({ agentPreset: candidate })
            usedPreset = candidate
            break
          } catch (error) { reasons.push(`${candidate}: ${error.message || error}`) }
        }
        if (!sessionId) {
          sessionId = await sessions.create({})
          usedPreset = 'standard'
        }
        const fallback = usedPreset !== preset
        const reason = fallback ? reasons.join('; ') : ''
        const ref = sessions.retain(sessionId, { source: 'handwriting-notebook' })
        await ref.ready
        sessionRef.current = ref
        patchNote((latest) => ({
          ...latest,
          ai: { ...latest.ai, sessionId, agentPreset: usedPreset, presetRequested: preset, presetFallback: fallback, presetReason: reason, turnCount: 0 },
        }))
        await persist()
        console.log(`[handwriting-notebook] AI session preset=${usedPreset} (requested ${preset})${reason ? `; fallback: ${reason}` : ''}`)
        if (fallback) console.warn(`[handwriting-notebook] preset ${preset} unavailable; fallback ${usedPreset}: ${reason}`)
        return { ref, fresh: true, preset: usedPreset, requested: preset, fallback, reason, digest: historyDigest(current.ai && current.ai.messages) }
      }, [appCtx, patchNote, persist])

      const appendMessage = useCallback((message) => {
        const current = noteRef.current
        if (!current) return
        const messages = [...(current.ai?.messages || []), message].slice(-400)
        patchNote((latest) => ({ ...latest, ai: { ...latest.ai, messages } }))
        setChat(messages)
      }, [patchNote])

      // 原话写入：按句号/问号切句，不调用 AI，不改写
      const writeVerbatim = useCallback(async (entry) => {
        if (!entry) return
        const raw = String(entry.transcript || '').trim()
        if (!raw) { showToast('这段录音还没有转写，先点「转写」'); return }
        const lines = splitFallback(raw)
        if (!lines.length) { showToast('这段录音没有可用文字'); return }
        appendMessage({
          id: uid('m'), role: 'assistant', kind: 'verbatim',
          text: `（原话写入）\n${lines.join('\n')}`, at: new Date().toISOString(),
        })
        if (boardRef.current && typeof boardRef.current.insertTextBlocks === 'function') {
          boardRef.current.insertTextBlocks(lines.map((line) => ({ text: line, size: 16 })))
        }
        showToast('已按原话写入，可撤销')
        await persist()
      }, [appendMessage, showToast, persist])

      // AI 整理：只发转写文本（不带画布截图、不带图片），失败不写画布、不兜底
      const aiOrganizeAudio = useCallback(async (entry) => {
        if (!entry) return
        if (organizingAudio) { showToast('上一条还在整理，稍等一下'); return }
        const raw = String(entry.transcript || '').trim()
        if (!raw) { showToast('这段录音还没有转写，先点「转写」'); return }
        if (!aiConfigured) { showToast('未配置 GLM Key：先在 config.json 填 ai.apiKey'); return }
        const noteId = activeIdRef.current
        setOrganizingAudio(entry.id)
        showToast('正在 AI 整理（最多等 45 秒）…', 12000)
        try {
          const body = await postAiOrganize(raw)
          if (!body) throw new Error('整理服务没有返回')
          if (body.ok !== true) { showToast(aiFailureText(body), 4200); return }
          const parsed = parseOrganized(body.text)
          if (!parsed) { showToast('AI 整理结果不完整（少于 2 行），未写入', 4200); return }
          if (activeIdRef.current !== noteId || !mountedRef.current) return
          const lines = [parsed.title, ...parsed.lines]
          appendMessage({
            id: uid('m'), role: 'assistant', kind: 'organize',
            text: `（整理这段录音）\n${lines.join('\n')}`, at: new Date().toISOString(),
          })
          if (boardRef.current && typeof boardRef.current.insertTextBlocks === 'function') {
            boardRef.current.insertTextBlocks([
              { text: parsed.title, size: 19.2 },
              ...parsed.lines.map((line) => ({ text: line, size: 16 })),
            ])
          }
          showToast('已写入画布末尾，可撤销')
          await persist()
        } catch (error) {
          const aborted = error && error.name === 'AbortError'
          if (mountedRef.current) showToast(aborted ? 'AI 整理超时（45 秒无响应），已取消' : `AI 整理失败：${error && error.message ? error.message : '未知错误'}`, 4200)
        } finally {
          if (mountedRef.current) setOrganizingAudio('')
        }
      }, [appendMessage, showToast, organizingAudio, aiConfigured, persist])

      const armProactive = useCallback(() => {
        clearTimeout(proactiveTimerRef.current)
        if (!proactiveRef.current || sendingRef.current) return
        proactiveTimerRef.current = setTimeout(() => {
          if (!proactiveRef.current || sendingRef.current) return
          if (Date.now() - lastProactiveRef.current < 90000) return
          if (!noteRef.current || !boardRef.current) return
          lastProactiveRef.current = Date.now()
          if (sendRef.current) sendRef.current('proactive', { silentUser: true })
        }, PROACTIVE_IDLE_MS)
      }, [])
      const onCanvasDirty = useCallback(() => {
        scheduleSave()
        armProactive()
      }, [armProactive, scheduleSave])

      const addCanvasContext = useCallback(() => {
        if (contexts.some((ctx) => ctx.kind === 'canvas')) {
          showToast('整张画布已经在上下文里')
          return
        }
        if (contexts.filter((ctx) => ctx.kind !== 'recording').length >= MAX_CONTEXT_IMAGES) {
          showToast(`最多加入 ${MAX_CONTEXT_IMAGES} 张画布/选区`)
          return
        }
        setContexts((previous) => [...previous, { key: uid('c'), kind: 'canvas', label: '整张画布' }])
        setContextMenu(false)
      }, [contexts, showToast])

      const addSelectionContext = useCallback(async () => {
        const board = boardRef.current
        if (!board) return
        const ids = board.getSelection()
        if (!ids.length) {
          showToast('先用手写套索圈选一块内容')
          return
        }
        if (contexts.filter((ctx) => ctx.kind !== 'recording').length >= MAX_CONTEXT_IMAGES) {
          showToast(`最多加入 ${MAX_CONTEXT_IMAGES} 张画布/选区`)
          return
        }
        try {
          const blob = await board.captureBlob({ selection: true })
          const dataUrl = await blobDataUrl(blob)
          const number = contextSeqRef.current + 1
          contextSeqRef.current = number
          setContexts((previous) => [...previous, {
            key: uid('c'), kind: 'selection', label: `选区 ${number}`, count: ids.length, dataUrl,
          }])
          board.clearSelection()
          setSelectionCount(0)
          setContextMenu(false)
          showToast(`已加入选区 ${number}；可以继续圈选下一块`)
        } catch (error) {
          showToast(`选区加入失败：${error.message || '未知错误'}`)
        }
      }, [contexts, showToast])

      const addRecordingContext = useCallback((item) => {
        if (!item) return
        if (contexts.some((ctx) => ctx.kind === 'recording' && ctx.recordingId === item.id)) {
          showToast('这段录音已经在上下文里')
          return
        }
        if (contexts.filter((ctx) => ctx.kind === 'recording').length >= MAX_CONTEXT_RECORDINGS) {
          showToast(`最多加入 ${MAX_CONTEXT_RECORDINGS} 段录音`)
          return
        }
        setContexts((previous) => [...previous, {
          key: `rec:${item.id}`, kind: 'recording', recordingId: item.id, label: `录音《${audioTitle(item)}》`,
        }])
        setContextMenu(false)
        if (!String(item.transcript || '').trim()) transcribeAudio(item)
      }, [contexts, showToast, transcribeAudio])

      useEffect(() => {
        if (!quickRecordId) return
        const item = (note && note.audio ? note.audio : []).find((audio) => audio.id === quickRecordId)
        if (!item) return
        addRecordingContext(item)
        setQuickRecordId('')
      }, [addRecordingContext, note, quickRecordId])

      const removeContext = useCallback((key) => {
        setContexts((previous) => previous.filter((ctx) => ctx.key !== key))
      }, [])

      useEffect(() => {
        if (!contextMenu) return undefined
        const close = (event) => {
          if (contextMenuRef.current && !contextMenuRef.current.contains(event.target)) setContextMenu(false)
        }
        document.addEventListener('pointerdown', close)
        return () => document.removeEventListener('pointerdown', close)
      }, [contextMenu])

      const runSend = useCallback(async (kind, options = {}) => {
        if (sendingRef.current) return
        const current = noteRef.current
        const board = boardRef.current
        if (!current || !board) return
        if (kind === 'selection' && board.getSelection().length === 0) {
          showToast('先用手写套索圈选内容')
          setRightOpen(true)
          return
        }
        const typed = options.text != null ? String(options.text).trim() : textDraft.trim()
        const requested = Array.isArray(options.contexts) ? options.contexts.slice(0, 8) : []
        const composerContexts = kind === 'composer'
          ? requested.filter((ctx) => ctx && (ctx.kind === 'canvas'
            || (ctx.kind === 'selection' && ctx.dataUrl)
            || (ctx.kind === 'recording' && (current.audio || []).some((item) => item.id === ctx.recordingId))))
          : []
        if (kind === 'composer' && !typed && !composerContexts.length) {
          showToast('先写一句，或用 + 加入画布、选区或录音转写')
          setRightOpen(true)
          return
        }
        const noteId = current.id
        const highRes = options.highRes === true
        const maxEdge = highRes ? 1600 : 768
        const imageFormat = highRes ? 'image/png' : 'image/jpeg'
        const imageQuality = highRes ? undefined : 0.7
        sendingRef.current = true
        setSending(true)
        setChatError('')
        setElapsedSec(0)
        setStream('')
        streamRef.current = ''
        setRightOpen(true)
        startedAtRef.current = Date.now()
        turnUsageRef.current = { input: 0, output: 0, cacheRead: 0 }
        turnStepsRef.current = 0
        turnToolsRef.current = 0
        lastSendRef.current = { kind, text: typed, contexts: composerContexts }
        let unsub = null
        let done = false
        let timer = 0
        let hardTimer = 0
        let elapsedTimer = 0
        try {
          const sessionInfo = await ensureSession(current)
          setPresetInfo(sessionInfo)
          const usedPreset = sessionInfo.preset
          const ref = sessionInfo.ref
          if (noteRef.current && noteRef.current.id !== noteId) throw new Error('笔记已切换')
          const nextTurn = sessionInfo.fresh ? 1 : ((noteRef.current && noteRef.current.ai && noteRef.current.ai.turnCount) || 0) + 1
          patchNote((latest) => ({ ...latest, ai: { ...latest.ai, turnCount: nextTurn } }))
          const imageParts = []
          const materialLines = []
          const contextMeta = []
          let imageIndex = 0
          const addImage = async (blob, label) => {
            const dataUrl = await blobDataUrl(blob)
            const metrics = await imageMetrics(blob)
            imageIndex += 1
            const mediaType = blob.type || imageFormat
            imageParts.push({ type: 'image', data: dataUrl.slice(dataUrl.indexOf(',') + 1), mediaType })
            const tokens = estimateImageTokens(metrics.width, metrics.height)
            const sizeKb = Math.round(blob.size / 1024)
            console.info(`[handwriting-notebook] image ${imageIndex}: ${metrics.width}x${metrics.height}px, ${sizeKb}KB, ~${tokens} tokens, ${mediaType}`)
            materialLines.push(`- 图${imageIndex}：${label}（${metrics.width}×${metrics.height}px）`)
            return { dataUrl, mediaType, metrics, tokens, sizeKb }
          }
          if (kind === 'composer') {
            for (const ctx of composerContexts) {
              if (ctx.kind === 'canvas') {
                const blob = await board.captureBlob({ maxEdge, format: imageFormat, quality: imageQuality })
                await addImage(blob, '整张画布截图')
                contextMeta.push({ kind: 'canvas', label: '整张画布' })
              } else if (ctx.kind === 'selection' && ctx.dataUrl) {
                imageIndex += 1
                const mediaType = (/^data:([^;]+)/.exec(ctx.dataUrl) || [])[1] || 'image/png'
                imageParts.push({ type: 'image', data: ctx.dataUrl.slice(ctx.dataUrl.indexOf(',') + 1), mediaType })
                const label = ctx.label || `选区 ${imageIndex}`
                materialLines.push(`- 图${imageIndex}：${label}（圈选 ${ctx.count || 0} 项）`)
                contextMeta.push({ kind: 'selection', label, count: ctx.count || 0 })
              } else if (ctx.kind === 'recording') {
                const item = (current.audio || []).find((recording) => recording.id === ctx.recordingId)
                if (!item) continue
                const transcript = String(item.transcript || '').trim()
                const label = `录音《${audioTitle(item)}》`
                if (transcript) materialLines.push(`- ${label} 的转写：\n${transcript}`)
                else materialLines.push(`- ${label}：暂无转写（录音已加入，但当前没有文字）`)
                contextMeta.push({ kind: 'recording', label })
              }
            }
          } else {
            const blob = await board.captureBlob({ selection: kind === 'selection', maxEdge, format: imageFormat, quality: imageQuality })
            await addImage(blob, kind === 'selection' ? '选区截图' : '整张画布截图')
          }
          const noTools = '不要调用工具或裁剪图片；看不清就说看不清。'
          const basePrompt = {
            whole: '你是我的思考伙伴。先回应画布内容：纠错、补关键点或例子、理清逻辑，必要时追问。1–3 段、300 字内，不要写成笔记或报告，不要重复原文。',
            selection: '你是我的思考伙伴。只针对选区内容：纠错、补充、理清逻辑或追问。1–3 段、300 字内，不要扩写成报告。',
            proactive: '我刚停笔。只判断要不要主动说一句：有价值就提一个简短问题或补一个关键点；没必要只回复 SILENT。不要总结或复述。',
            composer: '你是我的思考伙伴。分清材料（画布、选区、录音转写）：先回应我在想什么，再纠错、补充或追问。1–3 段、300 字内，不要写成报告，不要重复原文。',
          }[kind] || '请基于这些内容和我交流。'
          const deep = options.deep === true
          const sections = [basePrompt]
          if (!deep) sections.push(noTools)
          if (deep) sections.push('可以更深入展开，但仍不要写成报告。')
          if (kind === 'composer') {
            if (imageParts.length) sections.push(`请看我发来的 ${imageParts.length} 张图，顺序和下面的材料一致。`)
            if (materialLines.length) sections.push('材料：' + '\n' + materialLines.join('\n'))
            sections.push(typed ? `我补充：${typed}` : '（没有额外文字，请直接根据这些材料交流。）')
          } else {
            sections.push(typed ? `我补充：${typed}` : '（没有额外文字，直接根据画布内容交流。）')
          }
          if (sessionInfo.fresh && sessionInfo.digest) sections.push('之前聊过（仅作上下文）：' + '\n' + sessionInfo.digest)
          const promptText = sections.join('\n' + '\n')
          if (kind !== 'proactive') {
            const fallback = kind === 'composer'
              ? (contextMeta.some((ctx) => ctx.kind === 'recording') ? '（讨论这些录音转写）' : (imageParts.length ? '（把选中的内容交给 AI）' : '（继续聊）'))
              : (kind === 'selection' ? '（讨论选中的内容）' : '（把当前画布交给 AI）')
            appendMessage({
              id: uid('m'), role: 'user', kind,
              text: typed || fallback,
              contexts: contextMeta.length ? contextMeta : undefined,
              at: new Date().toISOString(),
            })
            setTextDraft('')
            if (kind === 'composer') {
              setContexts([])
              setContextMenu(false)
            }
          }
          const source = ref.binding.eventSource
          sessionSourceRef.current = source
          const baseline = maxSeq(source)
          const seen = new Set()
          const finish = async (finalText, isError, timedOut = false) => {
            if (done) return
            done = true
            clearTimeout(timer); clearTimeout(hardTimer); clearInterval(elapsedTimer)
            if (unsub) unsub()
            const elapsedMs = startedAtRef.current ? Date.now() - startedAtRef.current : 0
            const usage = { ...turnUsageRef.current }
            const steps = turnStepsRef.current
            const text = String(finalText || streamRef.current || '').trim()
            setElapsedSec(Math.round(elapsedMs / 1000))
            streamRef.current = ''
            setStream('')
            const meta = { elapsedMs, steps, usage, preset: usedPreset, tools: turnToolsRef.current }
            if (text && !(kind === 'proactive' && /^SILENT\b/i.test(text))) {
              const suffix = timedOut ? `\n\n（等待 ${Math.round(elapsedMs / 1000)} 秒仍未完成，已停止接收；原任务可能还在后台继续。）` : ''
              appendMessage({ id: uid('m'), role: 'assistant', text: text + suffix, kind, at: new Date().toISOString(), meta })
            } else if (isError || (!text && kind !== 'proactive')) {
              setChatError(timedOut ? `等待 ${Math.round(elapsedMs / 1000)} 秒仍未完成，已停止接收；原任务可能还在后台继续。` : 'AI 没有返回文字内容，可再试一次')
            }
            setSending(false)
            sendingRef.current = false
            await persist()
          }
          const consume = () => {
            let snapshot
            try { snapshot = source.getSnapshot() } catch { return }
            for (const entry of snapshot.entries || []) {
              const event = entry.event
              if (!event || typeof event.seq !== 'number' || event.seq <= baseline || seen.has(event.seq)) continue
              seen.add(event.seq)
              if (event.type === 'step/start') {
                turnStepsRef.current += 1
              } else if (event.type === 'tool/call') {
                turnToolsRef.current += 1
              } else if (event.type === 'assistant/live-chunk') {
                const chunk = event.data && event.data.chunk
                if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') {
                  streamRef.current += chunk.text
                  setStream(streamRef.current)
                }
              } else if (event.type === 'assistant/message') {
                const usage = usageOf(event) || { input: 0, output: 0, cacheRead: 0 }
                turnUsageRef.current.input += usage.input
                turnUsageRef.current.output += usage.output
                turnUsageRef.current.cacheRead += usage.cacheRead
                const data = event.data || {}
                const text = messageText(data.message) || messageText(data)
                if (text.trim()) finish(text, false)
              } else if (event.type === 'turn/end') {
                finish(streamRef.current, false)
              }
            }
          }
          unsub = source.subscribe(consume)
          elapsedTimer = setInterval(() => {
            if (!done) setElapsedSec(Math.round((Date.now() - startedAtRef.current) / 1000))
          }, 1000)
          timer = setTimeout(() => {
            if (!done) setChatError(`已等待 ${Math.round((Date.now() - startedAtRef.current) / 1000)} 秒，AI 仍在生成；会继续接收，不会丢弃。`)
          }, aiTimeoutMs())
          hardTimer = setTimeout(() => {
            if (!done) finish(streamRef.current, true, true)
          }, Math.min(1800000, aiTimeoutMs() * 3))
          const result = await ref.binding.session.prompt([
            { type: 'text', text: promptText },
            ...imageParts,
          ], 'queue')
          if (!result || result.ok !== true) {
            throw new Error((result && result.error && (result.error.message || result.error.code)) || 'DSH 拒绝了这次消息')
          }
        } catch (error) {
          if (unsub) unsub()
          clearTimeout(timer); clearTimeout(hardTimer); clearInterval(elapsedTimer)
          done = true
          sendingRef.current = false
          setSending(false)
          setStream('')
          streamRef.current = ''
          setChatError(error instanceof Error ? error.message : String(error))
          await persist()
        }
      }, [appCtx, appendMessage, armProactive, ensureSession, persist, showToast, textDraft])
      sendRef.current = runSend

      const openNote = useCallback(async (id) => {
        if (!id || id === activeIdRef.current) return
        if (sendingRef.current) { showToast('AI 正在回复，稍后再切换'); return }
        clearTimeout(proactiveTimerRef.current)
        await persist()
        let loaded = null
        try {
          const body = await api(API.note + `?id=${encodeURIComponent(id)}`)
          loaded = body.note
          cacheNote(loaded)
        } catch {
          loaded = cachedNote(id)
          if (!loaded) { showToast('这篇笔记暂时打不开'); return }
        }
        if (sessionRef.current && sessionRef.current.release) { sessionRef.current.release(); sessionRef.current = null }
        setActiveId(id); activeIdRef.current = id
        noteRef.current = loaded
        setNote(loaded)
        setSelectedFolder(loaded.folderId || '')
        setChat((loaded.ai && loaded.ai.messages) || [])
        setStream(''); streamRef.current = ''
        setSending(false); sendingRef.current = false
        setChatError(''); setSelectionCount(0); setSaveState('saved')
        setContexts([]); setContextMenu(false); contextSeqRef.current = 0
        if (typeof window !== 'undefined' && window.innerWidth < 1100) setLeftOpen(false)
        api(API.op, { method: 'POST', body: JSON.stringify({ op: 'touch_note', id }) })
          .then((body) => {
            if (body && body.meta) setIndex((previous) => upsertNoteMeta(previous, body.meta))
          }).catch(() => {})
      }, [persist, showToast])

      const createNote = useCallback(async (folderId) => {
        if (sendingRef.current) { showToast('AI 正在回复，稍后再新建'); return }
        clearTimeout(proactiveTimerRef.current)
        await persist()
        const target = typeof folderId === 'string' ? folderId : selectedFolder
        const created = newNote(target, note ? note.paper : 'blank')
        const meta = metaFrom(created)
        setIndex((previous) => {
          const next = upsertNoteMeta(previous, meta)
          writeLocalIndex(next)
          return next
        })
        setActiveId(created.id); activeIdRef.current = created.id
        noteRef.current = created
        setNote(created)
        setSelectedFolder(target)
        if (target) setOpenFolders((previous) => ({ ...previous, [target]: true }))
        setChat([]); setStream(''); streamRef.current = ''
        setChatError(''); setSelectionCount(0); setSaveState('dirty')
        setContexts([]); setContextMenu(false); contextSeqRef.current = 0
        setTool('pen')
        if (typeof window !== 'undefined' && window.innerWidth < 900) setLeftOpen(false)
        setTimeout(() => persist(), 0)
      }, [note, persist, selectedFolder, showToast])

      useEffect(() => {
        if (bootedRef.current) return undefined
        bootedRef.current = true
        let cancelled = false
        const local = readLocalIndex()
        if (local && Array.isArray(local.notes)) setIndex(local)
        ;(async () => {
          let used = local && Array.isArray(local.notes) ? local : { folders: [], notes: [] }
          try {
            used = await loadIndexRemote('')
          } catch {
            setOffline(true)
          }
          if (cancelled) return
          setLoading(false)
          const sorted = [...(used.notes || [])].sort((a, b) => String(b.openedAt || b.updatedAt).localeCompare(String(a.openedAt || a.updatedAt)))
          if (sorted.length) openNote(sorted[0].id)
          else createNote()
        })()
        return () => { cancelled = true }
      }, [])

      useEffect(() => {
        const query = search.trim()
        if (!query) { setSearchResults(null); setSearching(false); return undefined }
        setSearching(true)
        const timer = setTimeout(async () => {
          try {
            const body = await api(API.index + `?q=${encodeURIComponent(query)}`)
            if (mountedRef.current) setSearchResults(body.index.notes || [])
          } catch {
            const words = query.toLowerCase()
            if (mountedRef.current) setSearchResults(indexRef.current.notes.filter((meta) => `${meta.title} ${meta.excerpt}`.toLowerCase().includes(words)))
          } finally {
            if (mountedRef.current) setSearching(false)
          }
        }, 260)
        return () => clearTimeout(timer)
      }, [search])

      useEffect(() => {
        const flush = () => {
          const current = noteRef.current
          if (!current) return
          try {
            const board = boardRef.current
            const canvas = board ? board.getCanvas() : current.canvas
            let title = current.title
            if (!current.titleEdited) {
              const typed = (canvas.texts || []).map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim()
              if (typed) title = typed.slice(0, 30)
            }
            const payload = { ...current, title, canvas, updatedAt: new Date().toISOString() }
            cacheNote(payload)
            const body = JSON.stringify({ note: payload })
            if (body.length <= 60000 && navigator.sendBeacon) {
              navigator.sendBeacon(API.save, new Blob([body], { type: 'application/json' }))
            } else {
              fetch(API.save, {
                method: 'POST',
                body,
                headers: { 'Content-Type': 'application/json' },
                keepalive: true,
              }).catch(() => {})
            }
          } catch {}
        }
        const onVisibility = () => {
          if (document.visibilityState === 'hidden') flush()
        }
        window.addEventListener('pagehide', flush)
        window.addEventListener('beforeunload', flush)
        document.addEventListener('visibilitychange', onVisibility)
        return () => {
          window.removeEventListener('pagehide', flush)
          window.removeEventListener('beforeunload', flush)
          document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [])

      useEffect(() => {
        if (!proactive) clearTimeout(proactiveTimerRef.current)
        return () => clearTimeout(proactiveTimerRef.current)
      }, [proactive])

      const runOp = useCallback(async (payload, after) => {
        try {
          const body = await api(API.op, { method: 'POST', body: JSON.stringify(payload) })
          if (after) await after(body)
          return body
        } catch (error) {
          showToast(error instanceof Error ? error.message : String(error))
          return null
        }
      }, [showToast])

      const refreshIndex = useCallback(async () => {
        try { const data = await loadIndexRemote(''); loadActivity(); return data } catch { setOffline(true); return null }
      }, [loadActivity, loadIndexRemote])

      const commitNewFolder = useCallback(async () => {
        if (!newFolder) return
        const name = newFolder.name.trim()
        const parentId = newFolder.parentId || ''
        setNewFolder(null)
        if (!name) return
        await runOp({ op: 'create_folder', name, parentId }, async () => {
          if (parentId) setOpenFolders((previous) => ({ ...previous, [parentId]: true }))
          await refreshIndex()
        })
      }, [newFolder, refreshIndex, runOp])

      const commitRenameFolder = useCallback(async (id) => {
        const name = folderDraft.trim()
        setRenamingFolder('')
        if (!name) return
        await runOp({ op: 'rename_folder', id, name }, refreshIndex)
      }, [folderDraft, refreshIndex, runOp])

      const removeFolder = useCallback(async (id) => {
        if (pendingFolderDelete !== id) {
          setPendingFolderDelete(id)
          showToast('再点一次删除文件夹（笔记会移到上级）')
          setTimeout(() => setPendingFolderDelete((current) => (current === id ? '' : current)), 3200)
          return
        }
        setPendingFolderDelete('')
        await runOp({ op: 'delete_folder', id }, async () => {
          if (selectedFolder === id) setSelectedFolder('')
          await refreshIndex()
          showToast('文件夹已删除，内容移到上级')
        })
      }, [pendingFolderDelete, refreshIndex, runOp, selectedFolder, showToast])

      const renameNote = useCallback(async (id) => {
        const title = noteDraft.trim()
        setRenamingNote('')
        if (!title) return
        await persist()
        await runOp({ op: 'rename_note', id, title }, async (body) => {
          if (body.meta) setIndex((previous) => upsertNoteMeta(previous, body.meta))
          if (activeIdRef.current === id) patchNote((current) => ({ ...current, title, titleEdited: true }))
        })
      }, [noteDraft, patchNote, persist, runOp])

      const moveNote = useCallback(async (id, folderId) => {
        await persist()
        await runOp({ op: 'move_note', id, folderId }, async (body) => {
          if (body.meta) setIndex((previous) => upsertNoteMeta(previous, body.meta))
          if (activeIdRef.current === id) patchNote((current) => ({ ...current, folderId }))
        })
      }, [patchNote, persist, runOp])

      const deleteNote = useCallback(async (id) => {
        if (pendingDelete !== id) {
          setPendingDelete(id)
          showToast('再点一次删除这篇笔记')
          setTimeout(() => setPendingDelete((current) => (current === id ? '' : current)), 3200)
          return
        }
        setPendingDelete('')
        clearTimeout(saveTimerRef.current)
        deletedRef.current.add(id)
        const body = await runOp({ op: 'delete_note', id })
        if (!body) { deletedRef.current.delete(id); return }
        const wasActive = activeIdRef.current === id
        const remaining = indexRef.current.notes.filter((meta) => meta.id !== id)
        setIndex((previous) => {
          const next = { ...previous, notes: previous.notes.filter((meta) => meta.id !== id) }
          writeLocalIndex(next)
          return next
        })
        setSearchResults((previous) => (previous || []).filter((meta) => meta.id !== id))
        setRowTools('')
        setRenamingNote('')
        try { localStorage.removeItem(LOCAL_NOTE + id) } catch {}
        if (wasActive) {
          activeIdRef.current = ''; setActiveId(''); noteRef.current = null; setNote(null); setChat([])
          if (sessionRef.current && sessionRef.current.release) { sessionRef.current.release(); sessionRef.current = null }
        }
        const fresh = await refreshIndex()
        const nextNotes = fresh && Array.isArray(fresh.notes) ? fresh.notes : remaining
        if (wasActive) {
          if (nextNotes.length) await openNote(nextNotes[0].id)
          else await createNote(selectedFolder)
        }
        showToast('笔记已删除')
      }, [createNote, openNote, pendingDelete, refreshIndex, runOp, selectedFolder, showToast])

      const handleImageFile = useCallback(async (file) => {
        if (!file) return
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(new Error('图片读取失败'))
          reader.readAsDataURL(file)
        })
        const image = await new Promise((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => reject(new Error('图片无法识别'))
          img.src = dataUrl
        })
        const max = 1400
        const ratio = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio))
        canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio))
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
        const compressed = canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.86)
        if (boardRef.current) boardRef.current.addImage(compressed, canvas.width, canvas.height)
      }, [])

      const sendImport = useCallback(async (payload, overwrite) => {
        const response = await fetch(API.import, {
          method: 'POST', credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ payload, overwrite: overwrite === true }),
        })
        let body = null
        try { body = await response.json() } catch {}
        if (!response.ok || !body || body.ok === false) {
          if (body && body.code === 'IMPORT_ORIGIN_CONFLICT') {
            setImportConflict({
              payload,
              count: Number(body.overwriteCount) || 0,
              label: (body.origin && body.origin.label) || '其他设备',
            })
            showToast(`来源不同，将覆盖 ${Number(body.overwriteCount) || 0} 篇；默认取消`, 4200)
            return null
          }
          throw new Error((body && body.error) || `导入失败 HTTP ${response.status}`)
        }
        return body
      }, [showToast])

      const handleImportFile = useCallback(async (file) => {
        if (!file) return
        try {
          const payload = JSON.parse(await file.text())
          const body = await sendImport(payload, false)
          if (!body) return
          await refreshIndex()
          showToast(`已导入 ${body.imported || 0} 篇${body.overwritten ? `，覆盖 ${body.overwritten} 篇` : ''}${body.backup ? '，已备份' : ''}`)
        } catch (error) {
          showToast(error instanceof Error ? error.message : '导入失败')
        }
      }, [refreshIndex, sendImport, showToast])

      const confirmImport = useCallback(async () => {
        const pending = importConflict
        setImportConflict(null)
        if (!pending) return
        try {
          const body = await sendImport(pending.payload, true)
          if (!body) return
          await refreshIndex()
          showToast(`已导入 ${body.imported || 0} 篇，覆盖 ${body.overwritten || 0} 篇，已备份`)
        } catch (error) {
          showToast(error instanceof Error ? error.message : '导入失败')
        }
      }, [importConflict, refreshIndex, sendImport, showToast])

      const exportAll = useCallback(async () => {
        try {
          const response = await fetch(API.export, { credentials: 'include' })
          if (!response.ok) throw new Error(`导出失败 ${response.status}`)
          const blob = await response.blob()
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = `handwriting-notebook-${new Date().toISOString().slice(0, 10)}.json`
          link.style.display = 'none'
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 30000)
          showToast('已导出；若浏览器未自动保存，请在下载管理中查看')
        } catch (error) {
          showToast(error instanceof Error ? error.message : '导出失败')
        }
      }, [showToast])

      const downloadBackup = useCallback(async () => {
        try {
          showToast('正在准备下载…', 1500)
          const response = await fetch(API.backupUrl, { credentials: 'include' })
          const body = await response.json().catch(() => null)
          const url = body && body.lanUrl
          if (!url) throw new Error('没有可用的下载地址（插件未运行或没有局域网 IP）')
          window.open(url, '_blank')
          showToast('已在新窗口打开下载；若没反应，复制地址到系统浏览器', 6000)
        } catch (error) {
          showToast(error instanceof Error ? error.message : '下载失败', 5000)
        }
      }, [showToast])
      const backupNow = useCallback(async () => {
        try {
          showToast('正在备份…', 1500)
          const response = await fetch(API.backup, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: '{}' })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok === false) throw new Error((body && body.error) || `备份失败 HTTP ${response.status}`)
          const size = body.bytes ? `${(body.bytes / 1048576).toFixed(1)}MB` : ''
          if (body.publicPath) showToast(`已备份 ${body.notes} 篇 ${size} → ${body.publicPath}；可点「下载」存到下载文件夹`, 8000)
          else {
            const fails = (body.attempts || []).filter((item) => !item.ok).map((item) => `${item.root} ${item.error || ''}`).join('；')
            showToast(`已备份 ${body.notes} 篇 ${size}（沙箱内）；文件管理写入失败：${fails || body.publicError || '无'}`, 9000)
          }
        } catch (error) {
          showToast(error instanceof Error ? error.message : '备份失败', 4000)
        }
      }, [showToast])
      const deviceSelfCheck = useCallback(async () => {
        const checks = {
          touch: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
          pointer: typeof window.PointerEvent !== 'undefined',
          mediaDevices: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
          mediaRecorder: typeof MediaRecorder !== 'undefined',
          webm: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm'),
          mp4: typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/mp4'),
          fullscreen: !!document.fullscreenEnabled,
          wakeLock: !!navigator.wakeLock,
          safeArea: !!(window.CSS && typeof window.CSS.supports === 'function' && window.CSS.supports('padding-bottom: env(safe-area-inset-bottom)')),
          asrEndpoint: ASR_ENDPOINT,
        }
        if (checks.mediaDevices) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
            stream.getTracks().forEach((track) => track.stop())
            checks.microphone = true
          } catch {
            checks.microphone = false
          }
        }
        console.info('[handwriting-notebook] 设备自检', checks)
        const flags = [checks.pointer, checks.touch, checks.microphone, checks.mediaRecorder, checks.webm, checks.mp4, checks.fullscreen, checks.wakeLock, checks.safeArea]
        const ok = flags.filter(Boolean).length
        showToast(`自检 ${ok}/${flags.length}；详情见控制台`)
      }, [showToast])

      const insertAiText = useCallback((text) => {
        if (!boardRef.current) return
        boardRef.current.insertText(text)
        showToast('已插入画布，不会改动原有笔迹')
      }, [showToast])

      const discussSelection = useCallback(() => { runSend('selection') }, [runSend])
      const focusCompose = useCallback(() => {
        setRightOpen(true)
        setTextDraft((current) => current || '关于选中的内容：')
        setTimeout(() => composeRef.current && composeRef.current.focus(), 30)
      }, [])

      const startVoice = useCallback(() => {
        const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
        if (!Recognition) { showToast('当前浏览器不支持语音输入'); return }
        const recognition = new Recognition()
        recognition.lang = 'zh-CN'
        recognition.interimResults = false
        recognition.onresult = (event) => {
          const text = Array.from(event.results || []).map((result) => result[0] && result[0].transcript || '').join('')
          if (text) setTextDraft((current) => `${current}${current ? ' ' : ''}${text}`)
        }
        recognition.onerror = () => showToast('语音输入不可用')
        try { recognition.start(); showToast('正在听…') } catch { showToast('语音输入不可用') }
      }, [showToast])

      const setPaper = useCallback((paper) => {
        patchNote((current) => ({ ...current, paper }))
        scheduleSave()
      }, [patchNote, scheduleSave])

      const toggleProactive = useCallback(() => {
        setProactive((value) => {
          const next = !value
          proactiveRef.current = next
          try { localStorage.setItem('dsh.hw.proactive', next ? '1' : '0') } catch {}
          if (next) { showToast('主动交流已开启：写完停笔约 18 秒后可能说一句') }
          else { clearTimeout(proactiveTimerRef.current); showToast('主动交流已关闭') }
          return next
        })
      }, [showToast])

      const sortedNotes = useMemo(() => [...index.notes].sort((a, b) => String(b.openedAt || b.updatedAt).localeCompare(String(a.openedAt || a.updatedAt))), [index.notes])
      const systemNotes = useMemo(() => sortedNotes.filter((meta) => !meta.folderId), [sortedNotes])
      const options = useMemo(() => folderOptions(index.folders), [index.folders])
      const currentFolderLabel = (folderId) => index.folders.find((folder) => folder.id === folderId)?.name || '系统区'

      function folderChildren(parentId) {
        return index.folders.filter((folder) => (folder.parentId || '') === parentId).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
      }
      function notesIn(folderId) {
        return sortedNotes.filter((meta) => (meta.folderId || '') === folderId)
      }

      function renderNoteRow(meta, compact, loc) {
        const active = meta.id === activeId
        return h('div', {
          key: meta.id,
          className: `hw-note-row${active ? ' hw-active' : ''}`,
          onClick: () => { if (renamingNote !== meta.id) openNote(meta.id) },
        },
        renamingNote === meta.id && renamingLoc === loc
          ? h('input', {
              className: 'hw-inline-edit', value: noteDraft,
              ref: (el) => { if (el && !el.dataset.ready) { el.dataset.ready = String(Date.now() + 300); setTimeout(() => { if (el.isConnected) { el.focus(); el.select() } }, 60) } },
              onChange: (event) => setNoteDraft(event.target.value),
              onClick: (event) => event.stopPropagation(),
              onBlur: (event) => { if (Date.now() < Number(event.currentTarget.dataset.ready || 0)) return; renameNote(meta.id) },
              onKeyDown: (event) => {
                event.stopPropagation()
                if (event.key === 'Enter') renameNote(meta.id)
                if (event.key === 'Escape') setRenamingNote('')
              },
            })
          : h('div', { style: { display: 'flex', alignItems: 'center', width: '100%', gap: '2px' } },
              h('span', { className: 'hw-note-title', style: { flex: 1 } }, meta.title || '未命名'),
              h('button', {
                className: 'hw-iconbtn', title: '更多', style: { width: 22, height: 22 },
                onClick: (event) => { event.stopPropagation(); setRowTools(rowTools === meta.id ? '' : meta.id) },
              }, h(Icon, { name: 'more', size: 14 })),
            ),
        h('div', { className: 'hw-note-meta' },
          h('span', null, fmtTime(meta.updatedAt)),
          h('span', null, `${meta.strokes || 0} 笔 · ${meta.messages || 0} 对话`),
        ),
        !compact && meta.excerpt ? h('div', { className: 'hw-note-excerpt' }, meta.excerpt) : null,
        rowTools === meta.id ? h('div', {
          className: 'hw-row-tools',
          onClick: (event) => event.stopPropagation(),
        },
          h('select', {
            value: meta.folderId || '', title: '移动到文件夹',
            onChange: (event) => { setRowTools(''); moveNote(meta.id, event.target.value) },
          },
            h('option', { value: '' }, '根目录'),
            ...options.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
          ),
          h('button', { className: 'hw-mini', onClick: () => { setRowTools(''); setTimeout(() => { setRenamingNote(meta.id); setRenamingLoc(loc); setNoteDraft(meta.title) }, 0) } }, h(Icon, { name: 'edit', size: 12 }), '重命名'),
          h('button', { className: `hw-mini${pendingDelete === meta.id ? ' hw-danger' : ''}`, onClick: () => deleteNote(meta.id) }, h(Icon, { name: 'trash', size: 12 }), pendingDelete === meta.id ? '确认删除' : '删除'),
        ) : null,
        )
      }

      function renderNewFolder(parentId) {
        return h('div', { key: `new-${parentId || 'root'}`, className: 'hw-folder-row', style: { paddingLeft: 10 } },
          h(Icon, { name: 'folder', size: 14 }),
          h('input', {
            className: 'hw-inline-edit', autoFocus: true, value: newFolder.name,
            placeholder: '文件夹名',
            onChange: (event) => setNewFolder({ ...newFolder, name: event.target.value }),
            onKeyDown: (event) => {
              event.stopPropagation()
              if (event.key === 'Enter') commitNewFolder()
              if (event.key === 'Escape') setNewFolder(null)
            },
            onBlur: () => { if (newFolder && newFolder.name.trim()) commitNewFolder(); else setNewFolder(null) },
          }),
        )
      }

      function renderFolder(folder, depth) {
        const open = openFolders[folder.id] !== false
        const childNotes = notesIn(folder.id)
        const children = folderChildren(folder.id)
        return h('div', { key: folder.id },
          h('div', {
            className: `hw-folder-row${open ? ' hw-open' : ''}${selectedFolder === folder.id ? ' hw-current' : ''}`,
            style: { paddingLeft: 4 + depth * 14 },
            onClick: () => {
              setSelectedFolder(folder.id)
              setOpenFolders((previous) => ({ ...previous, [folder.id]: !open }))
            },
          },
            h('span', { className: 'hw-chev' }, h(Icon, { name: 'chevron', size: 12 })),
            h(Icon, { name: 'folder', size: 14 }),
            renamingFolder === folder.id
              ? h('input', {
                  className: 'hw-inline-edit', value: folderDraft,
                  ref: (el) => { if (el && !el.dataset.ready) { el.dataset.ready = String(Date.now() + 300); setTimeout(() => { if (el.isConnected) { el.focus(); el.select() } }, 60) } },
                  onClick: (event) => event.stopPropagation(),
                  onChange: (event) => setFolderDraft(event.target.value),
                  onBlur: (event) => { if (Date.now() < Number(event.currentTarget.dataset.ready || 0)) return; commitRenameFolder(folder.id) },
                  onKeyDown: (event) => {
                    event.stopPropagation()
                    if (event.key === 'Enter') commitRenameFolder(folder.id)
                    if (event.key === 'Escape') setRenamingFolder('')
                  },
                })
              : h('span', { className: 'hw-folder-name' }, `${folder.name}${childNotes.length ? ` · ${childNotes.length}` : ''}`),
            h('button', {
              className: 'hw-iconbtn', style: { width: 22, height: 22 }, title: '在此文件夹新建笔记',
              onClick: (event) => { event.stopPropagation(); setSelectedFolder(folder.id); setOpenFolders((previous) => ({ ...previous, [folder.id]: true })); createNote(folder.id) },
            }, h(Icon, { name: 'plus', size: 12 })),
            h('button', {
              className: 'hw-iconbtn', style: { width: 22, height: 22 }, title: '重命名文件夹',
              onClick: (event) => { event.stopPropagation(); setTimeout(() => { setRenamingFolder(folder.id); setFolderDraft(folder.name) }, 0) },
            }, h(Icon, { name: 'edit', size: 12 })),
            h('button', {
              className: `hw-iconbtn${pendingFolderDelete === folder.id ? ' hw-danger' : ''}`, style: { width: 22, height: 22 }, title: '删除文件夹',
              onClick: (event) => { event.stopPropagation(); removeFolder(folder.id) },
            }, h(Icon, { name: 'trash', size: 12 })),
          ),
          open ? [
            ...children.map((child) => renderFolder(child, depth + 1)),
            newFolder && (newFolder.parentId || '') === folder.id ? renderNewFolder(folder.id) : null,
            ...childNotes.map((meta) => renderNoteRow(meta, true, `folder:${folder.id}`)),
            !children.length && !childNotes.length && !(newFolder && (newFolder.parentId || '') === folder.id) ? h('div', { className: 'hw-empty', style: { padding: '2px 10px 7px', fontSize: 11 } }, '空文件夹，点 + 新建笔记。') : null,
          ] : null,
        )
      }

      if (loading) return h('div', { className: 'hw-root' }, h('div', { className: 'hw-loading' }, '正在打开思考本…'))

      const searchingActive = search.trim().length > 0
      const paper = note ? note.paper : 'blank'
      const heatCells = (() => {
        const counts = new Map((activity.daily || []).map((item) => [item.date, item]))
        const end = new Date(); end.setHours(0, 0, 0, 0)
        const start = new Date(end); start.setDate(start.getDate() - 139); start.setDate(start.getDate() - start.getDay())
        const cells = []
        for (let day = new Date(start); day <= end; day.setDate(day.getDate() + 1)) {
          const pad = (value) => String(value).padStart(2, '0')
          const key = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
          const entry = counts.get(key) || { created: 0, edited: 0 }
          const count = entry.created + entry.edited
          cells.push({ key, created: entry.created, edited: entry.edited, level: Math.min(4, count), date: new Date(day) })
        }
        return cells
      })()
      const heatTotal = (activity.total && (activity.total.created + activity.total.edited)) || 0

      return h('div', { ref: rootRef, className: `hw-root${zen ? ' hw-zen' : ''}${fallbackFull ? ' hw-fs-fallback' : ''}${rightOpen && !zen ? ' hw-chat-open' : ''}`, style: { height: '100%' } },
        h('aside', { className: `hw-rail hw-left${leftOpen && !zen ? '' : ' hw-collapsed'}` },
          h('div', { className: 'hw-left-head' },
            h('div', { className: 'hw-app-title' }, '思考本'),
            h('button', { className: 'hw-iconbtn', title: '返回 DSH 对话', onClick: () => appCtx.layout && appCtx.layout.selectPanel(null) }, h(Icon, { name: 'sidebar', size: 16 })),
            h('button', { className: 'hw-iconbtn', title: '收起笔记列表', onClick: () => setLeftOpen(false) }, h(Icon, { name: 'chevronLeft', size: 15 })),
          ),
          h('div', { className: 'hw-search' }, h(Icon, { name: 'search', size: 14 }),
            h('input', { placeholder: '搜索笔记内容…', value: search, onChange: (event) => setSearch(event.target.value) }),
          ),
          h('div', { className: 'hw-lib-actions' },
            h('button', { className: 'hw-mini', title: selectedFolder ? `在「${currentFolderLabel(selectedFolder)}」新建笔记` : '在系统区新建笔记', onClick: () => createNote(selectedFolder) }, h(Icon, { name: 'plus', size: 13 }), '新笔记'),
            h('button', { className: 'hw-mini', title: selectedFolder ? `在「${currentFolderLabel(selectedFolder)}」中新建文件夹` : '新建文件夹', onClick: () => setNewFolder({ parentId: selectedFolder, name: '' }) }, h(Icon, { name: 'folder', size: 13 }), '新文件夹'),
            h('button', { className: 'hw-mini', title: '导出全部数据', onClick: exportAll }, h(Icon, { name: 'download', size: 13 })),
            h('button', { className: 'hw-mini', title: '立即备份（始终覆盖同一份最新文件）', onClick: backupNow }, '备份'),
            h('button', { className: 'hw-mini', title: '用浏览器下载最新备份（存到「下载」文件夹）', onClick: downloadBackup }, '下载'),
            h('button', { className: 'hw-mini', title: '导入数据', onClick: () => importInputRef.current && importInputRef.current.click() }, h(Icon, { name: 'upload', size: 13 })),
            h('button', { className: 'hw-mini', title: '设备自检（结果写入控制台）', onClick: deviceSelfCheck }, h(Icon, { name: 'spark', size: 13 })),
          ),
          h('div', { className: 'hw-heatmap' },
            h('div', { className: 'hw-heatmap-head' },
              h('span', { className: 'hw-heatmap-title' }, '活动'),
              h('span', { className: 'hw-heatmap-total' }, `近140天 · 新建${(activity.total && activity.total.created) || 0} · 改动${(activity.total && activity.total.edited) || 0}`),
            ),
            heatTotal
              ? h('div', { className: 'hw-heatmap-grid' }, ...heatCells.map((cell) => h('button', {
                  key: cell.key, className: `hw-heat-cell hw-heat-${cell.level}`,
                  title: `${cell.date.getMonth() + 1}月${cell.date.getDate()}日 · 新建 ${cell.created} · 改动 ${cell.edited}`,
                  onClick: () => showToast(`${cell.date.getMonth() + 1}月${cell.date.getDate()}日 · 新建 ${cell.created} · 改动 ${cell.edited}`),
                })))
              : h('div', { className: 'hw-heatmap-empty' }, '还没有活动记录。写下的第一篇笔记会出现在这里。'),
            h('div', { className: 'hw-heatmap-legend' },
              h('span', null, '少'),
              ...[0, 1, 2, 3, 4].map((level) => h('i', { key: level, className: `hw-heat-${level}` })),
              h('span', null, '多'),
            ),
          ),
          h('div', { className: 'hw-tree' },
            offline ? h('div', { className: 'hw-empty', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, '当前离线，书写会保存在本机浏览器，连接恢复后自动上传。') : null,
            searchingActive
              ? [
                  h('div', { className: 'hw-empty' }, searching ? '搜索中…' : `找到 ${searchResults ? searchResults.length : 0} 篇`),
                  ...(searchResults || []).map((meta) => renderNoteRow(meta, false, 'search')),
                ]
              : [
                  h('div', {
                    className: `hw-folder-row hw-system-row${selectedFolder === '' ? ' hw-current' : ''}`,
                    title: '系统区：不属于任何文件夹的笔记',
                    onClick: () => setSelectedFolder(''),
                  },
                    h(Icon, { name: 'note', size: 14 }),
                    h('span', { className: 'hw-folder-name' }, '系统区'),
                    h('span', { className: 'hw-folder-count' }, String(systemNotes.length)),
                    h('button', {
                      className: 'hw-iconbtn', style: { width: 22, height: 22 }, title: '在系统区新建笔记',
                      onClick: (event) => { event.stopPropagation(); createNote('') },
                    }, h(Icon, { name: 'plus', size: 12 })),
                  ),
                  ...systemNotes.map((meta) => renderNoteRow(meta, false, 'root')),
                  systemNotes.length ? null : h('div', { className: 'hw-empty', style: { padding: '4px 10px 10px', fontSize: 11 } }, '系统区是空的，点 + 新建。'),
                  h('div', { className: 'hw-folder-row hw-section-row', style: { marginTop: 6 } },
                    h(Icon, { name: 'folder', size: 14 }),
                    h('span', { className: 'hw-folder-name' }, '文件夹'),
                    h('span', { className: 'hw-folder-count' }, String(index.folders.length)),
                    h('button', {
                      className: 'hw-iconbtn', style: { width: 22, height: 22 }, title: selectedFolder ? `在「${currentFolderLabel(selectedFolder)}」中新建文件夹` : '新建文件夹',
                      onClick: (event) => { event.stopPropagation(); setNewFolder({ parentId: selectedFolder, name: '' }) },
                    }, h(Icon, { name: 'plus', size: 12 })),
                  ),
                  selectedFolder ? h('div', { className: 'hw-context' }, `新建到：${currentFolderLabel(selectedFolder)}`, h('button', { className: 'hw-linkbtn', onClick: () => setSelectedFolder('') }, '回到系统区')) : null,
                  ...folderChildren('').map((folder) => renderFolder(folder, 0)),
                  (newFolder && !newFolder.parentId) ? renderNewFolder('') : null,
                  !index.folders.length && !newFolder ? h('div', { className: 'hw-empty', style: { padding: '2px 10px 10px', fontSize: 11 } }, '还没有文件夹。') : null,
                  !index.notes.length ? h('div', { className: 'hw-empty' }, '还没有笔记。点「新笔记」开始。') : null,
                ],
          ),
        ),
        h('main', { className: 'hw-stage' },
          h('header', { className: 'hw-topbar' },
            !leftOpen && !zen ? h('button', { className: 'hw-iconbtn', title: '笔记列表', onClick: () => setLeftOpen(true) }, h(Icon, { name: 'sidebar', size: 17 })) : null,
            h('input', {
              className: 'hw-title', value: note ? note.title : '', placeholder: '随手写…',
              onChange: (event) => patchNote((current) => ({ ...current, title: event.target.value, titleEdited: true })),
              onBlur: () => {
                if (noteRef.current && !noteRef.current.title.trim()) patchNote((current) => ({ ...current, title: autoTitle(), titleEdited: false }))
                scheduleSave()
              },
            }),
            hostInfo ? h('button', {
              className: `hw-host${hostInfo.mismatch ? ' hw-host-warn' : ''}`,
              title: `${hostInfo.label}\n数据目录：${hostInfo.dataHome ? hostInfo.dataHome.path : '未知'}\n版本：v${hostInfo.version || '?'}${hostInfo.mismatch ? `（客户端 v${CLIENT_VERSION}）` : ''}`,
              onClick: () => showToast(`${hostInfo.label} · v${hostInfo.version || '?'} · ${hostInfo.dataHome ? hostInfo.dataHome.path : '未知数据目录'}`, 5200),
            }, hostInfo.label) : null,
            homeError ? h('span', { className: 'hw-home-warn', title: homeError }, '数据目录不可写') : null,
            h('div', { className: 'hw-paperbar' },
              ...PAPER.map((item) => h('button', {
                key: item, className: paper === item ? 'hw-on' : '', onClick: () => setPaper(item),
              }, PAPER_LABEL[item])),
            ),
            h('span', {
              className: `hw-save${saveState === 'saved' ? ' hw-ok' : saveState === 'offline' ? ' hw-warn' : ''}`,
              title: offline ? '保存在本机浏览器，联网后会自动同步' : '自动保存',
            }, saveState === 'saved' ? '已保存' : saveState === 'saving' ? '保存中…' : saveState === 'offline' ? '离线缓存' : '未保存'),
            h('button', {
              className: `hw-rec-top${recording ? ' hw-on hw-rec' : ''}`,
              title: recording ? '停止录音' : '录音；停后点录音条目里的「转写」',
              onClick: recording ? stopRecording : startRecording,
            }, h(Icon, { name: 'mic', size: 16 }), h('span', null, recording ? clock(recordMs) : '录音')),
            h('button', {
              className: `hw-iconbtn${rightOpen ? ' hw-on' : ''}`, title: rightOpen ? '收起 AI 对话' : '打开 AI 对话',
              onClick: () => setRightOpen((value) => !value),
            }, h(Icon, { name: 'chat', size: 17 })),
            h('button', {
              className: `hw-iconbtn${aiConfigured ? '' : ' hw-warn'}`, title: aiConfigured ? 'AI 设置（已有 Key）' : 'AI 设置：填 GLM Key 才能整理录音',
              onClick: openAiSettings,
            }, h(Icon, { name: 'gear', size: 16 })),
            h('button', {
              className: `hw-iconbtn${zen ? ' hw-on' : ''}`, title: zen ? '退出全屏手写' : '全屏手写',
              onClick: toggleZen,
            }, h(Icon, { name: zen ? 'shrink' : 'expand', size: 16 })),
          ),
          importConflict ? h('div', { className: 'hw-import-confirm' },
            h('span', null, `导入来自「${importConflict.label}」，将覆盖 ${importConflict.count} 篇笔记。默认取消。`),
            h('button', { onClick: () => setImportConflict(null) }, '取消'),
            h('button', { className: 'hw-import-danger', onClick: confirmImport }, '覆盖导入'),
          ) : null,
          aiSettingsOpen ? h('div', {
            className: 'hw-modal-mask',
            onClick: (event) => { if (event.target === event.currentTarget) setAiSettingsOpen(false) },
          },
            h('div', { className: 'hw-modal' },
              h('h3', null, 'AI 设置 · GLM'),
              h('p', null, 'Key 只写进宿主的 config.json，界面只显示后四位。录音「AI 整理」用 organizeModel，笔记问答仍走 DSH 默认模型。'),
              h('label', { className: 'hw-field' },
                h('span', null, aiConfigured ? `API Key（已配置 ${aiKeyHint}，留空表示不改）` : 'API Key'),
                h('input', {
                  type: 'password', placeholder: aiConfigured ? '留空则不修改' : '粘贴 bigmodel.cn 的 Key',
                  value: aiForm.apiKey, autocomplete: 'off', spellcheck: false,
                  onChange: (event) => setAiForm((form) => ({ ...form, apiKey: event.target.value })),
                }),
              ),
              h('label', { className: 'hw-field' },
                h('span', null, '整理模型 organizeModel'),
                h('input', {
                  type: 'text', placeholder: 'glm-4.7-flash',
                  value: aiForm.organizeModel,
                  onChange: (event) => setAiForm((form) => ({ ...form, organizeModel: event.target.value })),
                }),
              ),
              h('label', { className: 'hw-field' },
                h('span', null, '问答模型 model（PC 上才会用到）'),
                h('input', {
                  type: 'text', placeholder: 'glm-5.3-flash',
                  value: aiForm.model,
                  onChange: (event) => setAiForm((form) => ({ ...form, model: event.target.value })),
                }),
              ),
              h('label', { className: 'hw-field' },
                h('span', null, '接口地址 baseUrl'),
                h('input', {
                  type: 'text', placeholder: 'https://open.bigmodel.cn/api/paas/v4',
                  value: aiForm.baseUrl,
                  onChange: (event) => setAiForm((form) => ({ ...form, baseUrl: event.target.value })),
                }),
              ),
              h('div', { className: 'hw-modal-actions' },
                h('button', { onClick: () => setAiSettingsOpen(false) }, '取消'),
                h('button', { className: 'hw-primary', disabled: aiSaving, onClick: saveAiSettings }, aiSaving ? '保存中…' : '保存'),
              ),
            ),
          ) : null,
          note ? h(Board, {
            key: note.id,
            ref: boardRef,
            canvas: note.canvas,
            paper,
            tool,
            color,
            width,
            fingerDraw,
            onDirty: onCanvasDirty,
            onHistory: setHistoryState,
            onZoom: setZoom,
            onSelection: (ids) => setSelectionCount(ids.length),
            onDiscussSelection: discussSelection,
            onInsertToChat: focusCompose,
            onGesture: (count, action) => {
              if (count === 1) showToast(action === 'redo' ? '已重做（双击/三击）' : '已撤销（双击）')
              else showToast(count === 2 ? '已撤销（双指双击）' : '已重做（三指双击）')
            },
          }) : h('div', { className: 'hw-canvas-wrap' }, h('div', { className: 'hw-loading' }, '新建一篇笔记…')),
          note ? h('div', { className: 'hw-toolbar' },
            ...TOOLS.map((item) => h('button', {
              key: item.id, className: `hw-tool${tool === item.id ? ' hw-on' : ''}`, title: item.label,
              onClick: () => {
                setTool(item.id)
                if (item.id === 'highlighter' && width < 8) setWidth(14)
                if ((item.id === 'pen' || item.id === 'ballpoint') && width > 8) setWidth(2.4)
                if (item.id === 'eraser' && width < 8) setWidth(12)
              },
            }, h(Icon, { name: item.icon, size: 18 }))),
            h('div', { className: 'hw-sep' }),
            ...COLORS.map((value) => h('button', {
              key: value, className: `hw-color${color === value ? ' hw-on' : ''}`, style: { background: value },
              title: value, onClick: () => { setColor(value); if (tool === 'eraser' || tool === 'lasso' || tool === 'pan') setTool('pen') },
            })),
            h('input', {
              className: 'hw-width', type: 'range', min: 0.8, max: 28, step: 0.2, value: width,
              title: `笔触 ${width.toFixed(1)}`, onChange: (event) => setWidth(Number(event.target.value)),
            }),
            h('div', { className: 'hw-sep' }),
            h('button', { className: 'hw-tool', title: '撤销 (Ctrl+Z)', disabled: !historyState.canUndo, onClick: () => boardRef.current && boardRef.current.undo() }, h(Icon, { name: 'undo', size: 18 })),
            h('button', { className: 'hw-tool', title: '重做 (Ctrl+Shift+Z)', disabled: !historyState.canRedo, onClick: () => boardRef.current && boardRef.current.redo() }, h(Icon, { name: 'redo', size: 18 })),
            h('div', { className: 'hw-sep' }),
            h('button', { className: 'hw-tool', title: '插入图片', onClick: () => imageInputRef.current && imageInputRef.current.click() }, h(Icon, { name: 'image', size: 18 })),
            h('button', {
              className: `hw-tool hw-labeled${fingerDraw ? ' hw-on' : ''}`, title: fingerDraw ? '手指可书写：随时可切换回仅手写笔' : '仅手写笔书写；手指拖动、双指缩放',
              onClick: () => setFingerDraw((value) => !value),
            }, h(Icon, { name: 'pan', size: 18 }), h('span', { className: 'hw-tool-text' }, fingerDraw ? '手指' : '仅笔')),
            h('div', { className: 'hw-sep' }),
            h('button', { className: 'hw-tool', title: '缩小', onClick: () => boardRef.current && boardRef.current.zoomBy(0.85) }, h(Icon, { name: 'minus', size: 16 })),
            h('span', { className: 'hw-zoom' }, `${zoom}%`),
            h('button', { className: 'hw-tool', title: '放大', onClick: () => boardRef.current && boardRef.current.zoomBy(1.18) }, h(Icon, { name: 'plus', size: 16 })),
            h('button', { className: 'hw-tool', title: '适应内容', onClick: () => boardRef.current && boardRef.current.fit() }, h(Icon, { name: 'fit', size: 17 })),
          ) : null,
          !rightOpen && !zen ? h('button', { className: 'hw-edge-toggle hw-right', title: '打开 AI 对话', onClick: () => setRightOpen(true) }, h(Icon, { name: 'chat', size: 13 })) : null,
          zen ? h('div', { className: 'hw-zen-exit' },
            h('button', { className: 'hw-mini', onClick: toggleZen }, h(Icon, { name: 'shrink', size: 13 }), '退出全屏'),
            h('button', { className: 'hw-mini', onClick: () => { setZen(false); setRightOpen(true) } }, h(Icon, { name: 'chat', size: 13 }), 'AI 对话'),
          ) : null,
        ),

        h('aside', { className: `hw-rail hw-right${rightOpen && !zen ? '' : ' hw-collapsed'}` },
          h('div', { className: 'hw-chat-head' },
            h('div', { className: 'hw-chat-title' }, '和 AI 一起想'),
            h('span', { className: 'hw-dot' + (note && note.ai && note.ai.sessionId ? ' hw-live' : ''), title: note && note.ai && note.ai.sessionId ? '已连接 DSH 会话' : '首次发送时创建 DSH 会话' }),
            h('button', { className: 'hw-iconbtn', title: '收起', onClick: () => setRightOpen(false) }, h(Icon, { name: 'close', size: 16 })),
          ),
          note && note.audio && note.audio.length ? h('div', { className: 'hw-audio-list' },
            h('div', { className: 'hw-audio-label' }, `录音 ${note.audio.length}`),
            ...note.audio.map((item) => h(AudioPlayer, {
              key: item.id,
              item,
              transcribing: transcribingAudio === item.id,
              organizing: organizingAudio === item.id,
              aiConfigured,
              onDelete: deleteAudio,
              onTranscript: updateAudioTranscript,
              onRename: renameAudio,
              onTranscribe: transcribeAudio,
              onVerbatim: writeVerbatim,
              onAiOrganize: aiOrganizeAudio,
            })),
          ) : null,
          presetInfo ? h('div', { className: `hw-preset${presetInfo.fallback ? ' hw-preset-warn' : ''}`, title: presetInfo.reason || '' },
            presetInfo.fallback
              ? `预设 ${presetInfo.requested || 'notebook'} 不可用，已回退 ${presetInfo.preset}；本轮可能调用工具并产生额外费用`
              : `预设 ${presetInfo.preset} · ${presetInfo.preset === 'notebook' ? '0' : '?'} 工具`,
          ) : null,
          h('div', { className: 'hw-chat-body', ref: chatBodyRef },
            !chat.length && !stream ? h('div', { className: 'hw-chat-empty' },
              '写下任何正在想的东西，然后让 AI 看整张画布；或者用套索圈一块再讨论。',
              h('br'), h('br'),
              '对话会跟着这篇笔记保存，后续新增的笔迹可以继续发到同一个上下文里。',
            ) : null,
            ...chat.map((message, index) => h('div', { key: message.id, className: `hw-msg hw-msg-${message.role === 'user' ? 'user' : 'ai'}` },
              h('div', { className: 'hw-bubble' },
                (message.contexts || []).length
                  ? h('div', { className: 'hw-msg-contexts' }, ...(message.contexts || []).map((ctx, index) => h('span', { key: `${message.id}-ctx-${index}`, className: 'hw-msg-context' }, ctx.label)))
                  : null,
                message.text,
              ),
              h('div', { className: 'hw-msg-meta' },
              `${message.role === 'user' ? '我' : 'AI'} · ${fmtTime(message.at)}`,
              message.meta && message.meta.elapsedMs ? ` · ${(message.meta.elapsedMs / 1000).toFixed(1)}s` : '',
              message.meta && message.meta.steps ? ` · ${message.meta.steps}步` : '',
              message.meta ? formatUsage(message.meta) : '',
              message.meta && message.meta.preset ? ` · ${message.meta.preset}` : '',
              message.meta && Number.isFinite(message.meta.tools) ? ` · ${message.meta.tools}工具` : '',
            ),
              message.meta && message.meta.preset === 'notebook' && message.meta.tools > 0 ? h('div', { className: 'hw-isolation-warn' }, `隔离失效：调用了 ${message.meta.tools} 次工具`) : null,
              message.role === 'assistant' ? h('button', { className: 'hw-mini', style: { marginLeft: 4 }, onClick: () => insertAiText(message.text) }, h(Icon, { name: 'penline', size: 12 }), '插入画布') : null,
              message.role === 'assistant' && index === chat.length - 1 && lastSendRef.current ? h('button', { className: 'hw-mini', style: { marginLeft: 4 }, title: '用更高分辨率重新发送同一次上下文', onClick: () => runSend(lastSendRef.current.kind, { ...lastSendRef.current, highRes: true }) }, '高清重发') : null,
            )),
            stream ? h('div', { className: 'hw-msg hw-msg-ai' },
              h('div', { className: 'hw-bubble hw-stream' }, stream),
              h('div', { className: 'hw-msg-meta' }, `AI · 正在输入… ${elapsedSec}s`),
            ) : null,
            sending && !stream ? h('div', { className: 'hw-msg hw-msg-ai' }, h('div', { className: 'hw-bubble hw-stream' }, `正在读画布… ${elapsedSec}s`)) : null,
          ),
          chatError ? h('div', { className: 'hw-chat-error' }, chatError) : null,
          h('div', { className: 'hw-chat-actions' },
            h('button', {
              className: `hw-toggle${proactive ? ' hw-on' : ''}`, style: { marginLeft: 'auto' },
              onClick: toggleProactive, title: '默认关闭。开启后停笔一小段时间，AI 才可能主动说一句。',
            }, h('span', { className: 'hw-dot' + (proactive ? ' hw-live' : '') }), `主动 ${proactive ? '开' : '关'}`),
          ),
          h('div', { className: 'hw-context-bar', ref: contextMenuRef },
            h('button', {
              className: `hw-context-add${contextMenu ? ' hw-on' : ''}`, disabled: sending,
              title: '加入上下文：整张画布、套索选区、录音转写',
              onClick: () => setContextMenu((open) => !open),
            }, h(Icon, { name: 'plus', size: 13 }), '上下文'),
            ...contexts.map((ctx) => {
              const item = ctx.kind === 'recording' ? (note.audio || []).find((audio) => audio.id === ctx.recordingId) : null
              const label = ctx.kind === 'recording' && item ? `录音《${audioTitle(item)}》` : ctx.label
              return h('span', { key: ctx.key, className: `hw-context-chip hw-context-${ctx.kind}`, title: label },
                ctx.kind === 'selection' && ctx.dataUrl
                  ? h('img', { className: 'hw-context-thumb', src: ctx.dataUrl, alt: '' })
                  : h(Icon, { name: ctx.kind === 'canvas' ? 'spark' : 'mic', size: 11 }),
                h('span', { className: 'hw-context-label' }, label),
                h('button', {
                  className: 'hw-context-remove', title: '移出上下文',
                  onClick: () => removeContext(ctx.key),
                }, h(Icon, { name: 'close', size: 10 })),
              )
            }),
            contextMenu
              ? h('div', { className: 'hw-context-menu' },
                  h('div', { className: 'hw-context-menu-title' }, '加入这次对话'),
                  h('button', {
                    className: 'hw-context-option', disabled: contexts.some((ctx) => ctx.kind === 'canvas'),
                    onClick: addCanvasContext,
                  },
                    h(Icon, { name: 'spark', size: 15 }),
                    h('div', null,
                      h('div', { className: 'hw-context-option-name' }, '整张画布'),
                      h('div', { className: 'hw-context-option-sub' }, '发送时截取当前整张画布'),
                    ),
                  ),
                  h('button', {
                    className: 'hw-context-option', disabled: !selectionCount || sending,
                    onClick: addSelectionContext,
                  },
                    h(Icon, { name: 'lasso', size: 15 }),
                    h('div', null,
                      h('div', { className: 'hw-context-option-name' }, `当前选区${selectionCount ? `（${selectionCount} 项）` : ''}`),
                      h('div', { className: 'hw-context-option-sub' }, selectionCount ? '截取这一块，加入后可继续圈下一块' : '先用手写套索圈一块内容'),
                    ),
                  ),
                  h('div', { className: 'hw-context-menu-title' }, '录音'),
                  h('button', {
                    className: 'hw-context-option', disabled: recording || sending,
                    onClick: () => { setContextMenu(false); startRecording({ forContext: true }) },
                  },
                    h(Icon, { name: 'mic', size: 15 }),
                    h('div', null,
                      h('div', { className: 'hw-context-option-name' }, recording ? '正在录音…' : '新录音'),
                      h('div', { className: 'hw-context-option-sub' }, '停后自动转写，并加入这次对话'),
                    ),
                  ),
                  ...((note.audio || []).length
                    ? (note.audio || []).map((item) => h('button', {
                        key: item.id, className: 'hw-context-option',
                        onClick: () => addRecordingContext(item),
                      },
                        h(Icon, { name: 'mic', size: 15 }),
                        h('div', { className: 'hw-context-option-body' },
                          h('div', { className: 'hw-context-option-name' }, audioTitle(item)),
                          h('div', { className: 'hw-context-option-sub' }, String(item.transcript || '').trim() ? item.transcript : '还没有转写；加入后会自动转写'),
                        ),
                      ))
                    : [h('div', { className: 'hw-context-empty' }, '还没有录音。')]),
                )
              : null,
          ),
          h('div', { className: 'hw-chat-compose' },
            h('textarea', {
              ref: composeRef, value: textDraft, placeholder: '说点什么，或用 + 加画布、选区、录音…',
              onChange: (event) => setTextDraft(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (!sending) runSend('composer', { contexts, text: textDraft })
                }
              },
            }),
            h('button', { className: 'hw-iconbtn', title: '语音输入（浏览器支持时）', onClick: startVoice }, h(Icon, { name: 'chat', size: 16 })),
            h('button', { className: 'hw-send', disabled: sending, title: '发送给 AI', onClick: () => runSend('composer', { contexts, text: textDraft }) }, h(Icon, { name: 'send', size: 16 })),
          ),
          h('div', { className: 'hw-foot' },
            h('button', { className: 'hw-mini', onClick: () => setRightOpen(false), title: '收起 AI 对话' }, '收起'),
            h('button', { className: 'hw-mini', onClick: focusCompose, title: '补充文字' }, h(Icon, { name: 'text', size: 12 }), '补充'),
            h('button', { className: 'hw-mini', onClick: () => boardRef.current && boardRef.current.fit() }, '查看全图'),
          ),
        ),
        h('input', { ref: imageInputRef, className: 'hw-hidden', type: 'file', accept: 'image/*', onChange: (event) => { const file = event.target.files && event.target.files[0]; event.target.value = ''; if (file) handleImageFile(file).catch((error) => showToast(error.message)) } }),
        h('input', { ref: importInputRef, className: 'hw-hidden', type: 'file', accept: 'application/json,.json', onChange: (event) => { const file = event.target.files && event.target.files[0]; event.target.value = ''; if (file) handleImportFile(file) } }),
        toast ? h('div', { className: 'hw-toast' }, toast) : null,
      )
    }

    function PageComponent(props) {
      return h(NotebookPage, { ...props, appCtx: props.appCtx })
    }

    function NotebookIcon() {
      return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M5 4h11a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2zM6 20V4M8 9l4-2 3 3-4 4zM9 12l3 3' }))
    }

    return {
      inject: ['slots', 'layout', 'sessions'],
      apply(ctx) {
        const style = document.createElement('style')
        style.setAttribute('data-handwriting-notebook', '')
        style.textContent = CSS
        document.head.appendChild(style)
        if (ctx.effect) ctx.effect(() => () => style.remove(), 'handwriting-notebook styles')
        const Page = (props) => h(NotebookPage, { ...props, appCtx: ctx })
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 30, locale: NS, label: () => '思考本',
        }, NotebookIcon))
        if (ctx.layout && ctx.layout.selectPanel) ctx.layout.selectPanel(PANEL_ID)
      },
    }
  },
})
