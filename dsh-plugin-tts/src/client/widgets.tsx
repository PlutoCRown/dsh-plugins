// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { t } from './i18n.js';


      // ------------------------------------------------------------------
      // TtsSelect — every dropdown in the settings panel.
      //
      // A native <select> hands its popup to the OS, so it can never match the
      // shell: wrong radius, wrong row height, no hover language, an arrow that
      // ignores the theme. This is the shell's own shape instead — a 30px
      // borderless trigger and a 16px translucent surface holding 12px rows,
      // with the selected row checked on the right.
      // options: [[value, label, hint?], …]
      // ------------------------------------------------------------------
      export const TtsSelect = props => {
        const options = props.options || [];
        const [open, setOpen] = React.useState(false);
        const [side, setSide] = React.useState("down");
        const [active, setActive] = React.useState(-1);
        const activeRef = React.useRef(-1);
        const btnRef = React.useRef(null);
        const wrapRef = React.useRef(null);
        const setAct = v => {
          activeRef.current = v;
          setActive(v);
        };
        const cur = options.find(o => String(o[0]) === String(props.value));
        const curLabel = cur ? cur[1] : (props.placeholder || "");

        React.useEffect(() => {
          if (!open) return undefined;
          const onDown = e => {
            if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
          };
          const onKey = e => {
            // stopPropagation matters: the settings dialog treats a stray Enter
            // as "close", which would tear the whole panel down mid-selection.
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              try { if (btnRef.current) btnRef.current.focus(); } catch (e2) {}
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              setAct(Math.min(options.length - 1, activeRef.current + 1));
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              setAct(Math.max(0, activeRef.current - 1));
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              const pick = options[activeRef.current];
              if (pick) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
                if (String(pick[0]) !== String(props.value) && props.onChange) props.onChange(pick[0], pick);
                try { if (btnRef.current) btnRef.current.focus(); } catch (e2) {}
              }
            }
          };
          document.addEventListener("mousedown", onDown, true);
          document.addEventListener("keydown", onKey, true);
          return () => {
            document.removeEventListener("mousedown", onDown, true);
            document.removeEventListener("keydown", onKey, true);
          };
        }, [open, options, props.value]);

        const openMenu = () => {
          const b = btnRef.current;
          if (b) {
            // flip up when the panel would fall past the viewport
            const r = b.getBoundingClientRect();
            const below = window.innerHeight - r.bottom;
            setSide(below < 264 && r.top > below ? "up" : "down");
          }
          setAct(options.findIndex(o => String(o[0]) === String(props.value)));
          setOpen(true);
        };
        const commit = o => {
          setOpen(false);
          if (String(o[0]) !== String(props.value) && props.onChange) props.onChange(o[0], o);
          try { if (btnRef.current) btnRef.current.focus(); } catch (e) {}
        };

        return <div className={"dsh-tts-dd" + (props.wide ? " dsh-tts-dd-wide" : "") + (props.className ? " " + props.className : "")} ref={wrapRef}><button type="button" ref={btnRef} className="dsh-tts-dd-trigger" aria-haspopup="listbox" aria-expanded={open ? "true" : "false"} aria-label={props.label || undefined} disabled={props.disabled ? true : undefined} title={props.title || curLabel} onClick={() => (open ? setOpen(false) : openMenu())}><span className="dsh-tts-dd-label">{curLabel}</span><svg className="dsh-tts-dd-caret" width={14} height={14} viewBox="0 0 16 16" fill="none" strokeWidth={1} aria-hidden="true"><path d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6" stroke="currentColor" /></svg></button>{open
            ? <div className="dsh-tts-dd-menu" data-side={side} role="listbox" tabIndex={-1}>{options.map((o, i) => {
                  const selected = String(o[0]) === String(props.value);
                  return <button key={String(o[0])} type="button" role="option" className="dsh-tts-dd-item" data-selected={selected ? "true" : undefined} data-active={i === active ? "true" : undefined} aria-selected={selected ? "true" : "false"} onMouseEnter={() => setAct(i)} onClick={() => commit(o)}><span className="dsh-tts-dd-item-text">{o[1]}</span>{o[2] ? <span className="dsh-tts-dd-item-hint">{o[2]}</span> : null}{selected
                      ? <svg className="dsh-tts-dd-check" width={16} height={16} viewBox="0 0 16 16" fill="none" strokeWidth={1} aria-hidden="true"><path d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4" stroke="currentColor" /></svg>
                      : null}</button>;
                })}</div>
            : null}</div>;
      };



      // ------------------------------------------------------------------
      // Boolean control. The shell renders on/off as a 36x20 track with a
      // 16px thumb; a native checkbox would drop a 15px OS square into the
      // middle of a text row and instantly read as "not part of this app".
      // Keyboard handling repeats the select's: the settings dialog treats a
      // stray Enter as "close", so both keys stop propagating.
      // ------------------------------------------------------------------
      export const TtsSwitch = props =>
        <button type="button" role="switch" className={"dsh-tts-switch" + (props.className ? " " + props.className : "")} aria-checked={props.checked ? "true" : "false"} aria-label={props.label || undefined} title={props.title || undefined} disabled={props.disabled ? true : undefined} onClick={e => {
              e.stopPropagation();
              if (props.onChange) props.onChange(!props.checked);
            }} onKeyDown={e => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              e.stopPropagation();
              if (props.onChange) props.onChange(!props.checked);
            }}><span className="dsh-tts-switch-thumb" /></button>;


      // label + optional hint on the left, switch on the right
      export const switchRow = (label, desc, checked, onChange, labelText) =>
        <div className="dsh-tts-switch-row"><div className="dsh-tts-switch-row-text"><div className="dsh-tts-switch-row-label">{label}</div>{desc ? <div className="dsh-tts-switch-row-desc">{desc}</div> : null}</div><TtsSwitch checked={checked} onChange={onChange} label={labelText || label} /></div>;


      // ---------- upload zone ----------
      // Replaces the raw <input type=file>: a full-width dashed drop zone that
      // opens the file dialog on click AND accepts a dragged file. One shared
      // component for every provider's reference-audio upload.
      export const AUDIO_UPLOAD_EXTS = ["wav", "mp3", "flac", "m4a", "ogg"];

export const UploadZone = props => {
        const [drag, setDrag] = React.useState(false);
        const [bad, setBad] = React.useState("");
        const inputRef = React.useRef(null);
        const openPicker = () => {
          if (props.busy) return;
          if (inputRef.current) inputRef.current.click();
        };
        const take = file => {
          setBad("");
          if (!file) return;
          const ext = String(file.name || "").split(".").pop().toLowerCase();
          if (AUDIO_UPLOAD_EXTS.indexOf(ext) < 0) {
            setBad(t("upload.drop.bad").replace("{name}", file.name || ""));
            return;
          }
          if (props.onFile) props.onFile(file);
        };
        return <div className={"dsh-tts-dropzone" + (drag ? " dsh-tts-dropzone-drag" : "") + (props.busy ? " dsh-tts-dropzone-busy" : "")} role="button" tabIndex={0} aria-label={props.label} aria-disabled={props.busy ? "true" : "false"} onClick={openPicker} onKeyDown={e => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.preventDefault();
              e.stopPropagation();
              openPicker();
            }} onDragOver={e => {
              e.preventDefault();
              if (!props.busy) setDrag(true);
            }} onDragLeave={() => setDrag(false)} onDrop={e => {
              e.preventDefault();
              e.stopPropagation();
              setDrag(false);
              if (props.busy) return;
              const files = e.dataTransfer && e.dataTransfer.files;
              take(files && files[0]);
            }}><input ref={inputRef} type="file" accept={props.accept} style={{ display: "none" }} disabled={!!props.busy} onChange={e => {
              const f = e.target.files && e.target.files[0];
              take(f);
              try { e.target.value = ""; } catch (err) {}
            }} /><svg className="dsh-tts-dropzone-icon" viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg><span className="dsh-tts-dropzone-text">{props.busy ? props.busyText : t("upload.drop")}</span>{bad ? <span className="dsh-tts-dropzone-bad">{bad}</span> : null}</div>;
      };


      // ---------- provider status dot ----------
      // Tiny liveness dot next to each provider card title. Fed by the light
      // probe (connectivity only, no synthesis) that runs when the voice panel
      // opens, and refreshed by full "Run diagnostics" runs.
      export const STATUS_KEYS = ["edge", "rvc", "index", "cosy", "cloud", "gsv"];

export const providerStatusKey = p =>
        ({ "edge-tts": "edge", "rvc": "rvc", "index-tts2": "index", "cosyvoice": "cosy", "google-cloud-tts": "cloud", "gpt-sovits": "gsv" }[p] || "edge");

export const providerStatusFromChecks = checks => {
        const byId = {} as Record<string, any>;
        (checks || []).forEach(c => { byId[c.id] = c; });
        const cls = id => {
          const c = byId[id];
          if (!c) return "unset";
          if (c.cls === "ok") return "ok";
          if (c.cls === "warn") return "warn";
          if (c.cls === "skip" || c.cls === "voice") return "unset";
          return "fail";
        };
        const out = {} as Record<string, any>;
        STATUS_KEYS.forEach(k => { out[k] = "unset"; });
        out.edge = cls("edge");
        out.rvc = cls("rvc-server");
        out.index = cls("index-server");
        out.cosy = cls("cosy-server");
        out.cloud = cls("cloud");
        out.gsv = cls("gsv-server");
        return out;
      };

export const StatusDot = props => {
        const st = props.state || "unset";
        const tip = st === "ok" ? t("status.ok")
          : st === "warn" ? t("status.warn")
          : st === "fail" ? t("status.fail")
          : t("status.unset");
        return <span className="dsh-tts-dot" data-st={st} title={tip} />;
      };


      // ---------- unified text input ----------
      // One control for every free-text field: official focus ring
      // (--dsw-focus-ring-*), a clear (×) button when non-empty, an error
      // state, and an optional trailing `suffix` (e.g. a save/fetch action
      // button). Replaces the ad-hoc <input class="dsh-tts-rvc-input"> spread
      // across rvc / gsv / cloud / preprocess / packs so the look, focus, and
      // clear affordance are identical everywhere.
      export const TextInput = props => {
        const { value, onChange, placeholder, type, error, clearable, suffix, className, style, ...rest } = props;
        const [focus, setFocus] = React.useState(false);
        const cls = "dsh-tts-textin" + (focus ? " focus" : "") + (error ? " error" : "") + (className ? " " + className : "");
        return <div className={cls} style={style}><input {...(Object.assign({
            className: "dsh-tts-textin-input",
            value: value == null ? "" : value,
            placeholder: placeholder,
            type: type || "text",
            onChange: e => { if (onChange) onChange(e.target.value); },
            onFocus: () => setFocus(true),
            onBlur: () => setFocus(false),
          }, rest))} />{(clearable !== false && value) ? <button type="button" className="dsh-tts-textin-clear" title={t("input.clear")} aria-label={t("input.clear")} onClick={() => { if (onChange) onChange(""); }}>{"×"}</button> : null}{suffix ? <div className="dsh-tts-textin-suffix">{suffix}</div> : null}</div>;
      };
