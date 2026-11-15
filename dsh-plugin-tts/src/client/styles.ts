// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { ctx } from './runtime.js';


      // ---------- styles ----------
      export const CSS =
        ".dsh-tts-toggle{width:28px;height:28px;flex:none;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:transparent;border:none;border-radius:999px;corner-shape:round;place-items:center;display:grid}" +
        ".dsh-tts-toggle:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-toggle[data-active]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-auto-pill{box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:none;border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:pointer;flex:none;order:1;transition:background-color .12s ease}" +
        ".dsh-tts-auto-pill:hover{background:var(--dsw-alias-interactive-bg-hover)}" +
        ".dsh-tts-auto-pill[data-active]{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-button-ghost-active-fill);box-shadow:inset 0 0 0 1px var(--dsw-alias-button-ghost-active-border)}" +
        ".dsh-tts-auto-label{font-size:12px;line-height:1}" +
        ".dsh-tts-auto-dot{width:7px;height:7px;border-radius:50%;border:1.5px solid currentColor;flex:none}" +
        ".dsh-tts-auto-pill[data-active] .dsh-tts-auto-dot{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}" +
        'div[class*="_tools"]>.dsh-tts-auto-pill{order:1}' +
        'div[class*="_tools"]>div[class*="_modes"]{order:2}' +
        'div[class*="_tools"]>.dsh-tts-toggle{order:1}' +
        ".dsh-tts-action{width:28px;height:28px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:transparent;border:none;border-radius:999px;corner-shape:round;justify-content:center;align-items:center;padding:6px;display:inline-flex}" +
        ".dsh-tts-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-action:disabled{cursor:default;opacity:.4}" +
        ".dsh-tts-action[data-active]{color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-mini{display:inline-flex;align-items:center;gap:2px}" +
        ".dsh-tts-mini .dsh-tts-action{width:26px;height:26px;padding:5px}" +
        ".dsh-tts-dl-err{font-size:11px;line-height:16px;color:var(--dsw-alias-state-error-primary,#ec1313);max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
        ".dsh-tts-dl-err[role=alert]{font-size:11px;color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-speed-label{font-size:11px;font-weight:600;line-height:1;min-width:22px;text-align:center}" +
        ".dsh-tts-chunk-pill{font-size:11px;line-height:1;color:var(--dsw-alias-label-tertiary);padding:0 2px;white-space:nowrap;font-variant-numeric:tabular-nums}" +
        "[data-tts-tip]{position:relative}" +
        "[data-tts-tip]:hover::after{content:attr(data-tts-tip);position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);white-space:nowrap;max-width:260px;overflow:hidden;text-overflow:ellipsis;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:4px 8px;font-size:12px;line-height:14px;z-index:300;box-shadow:0 2px 8px rgba(0,0,0,.25);pointer-events:none}" +
        "[data-tts-tip]:hover::before{content:\"\";position:absolute;bottom:calc(100% + 2px);left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:var(--dsw-alias-border-l2);z-index:300;pointer-events:none}" +
        ".dsh-tts-eq{width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;gap:2px}" +
        ".dsh-tts-eq-bar{width:2.5px;border-radius:1px;background:currentColor;height:6px;animation:dsh-tts-eq-bounce .9s ease-in-out infinite}" +
        ".dsh-tts-eq-bar:nth-child(1){animation-delay:0s}" +
        ".dsh-tts-eq-bar:nth-child(2){animation-delay:.15s}" +
        ".dsh-tts-eq-bar:nth-child(3){animation-delay:.3s}" +
        "@keyframes dsh-tts-eq-bounce{0%,100%{height:5px}50%{height:13px}}" +
        ".dsh-tts-toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:3000;display:flex;align-items:center;gap:10px;width:max-content;max-width:min(640px,calc(100vw - 48px));padding:12px 16px;border-radius:var(--dsw-radius-lg);font-size:14px;line-height:22px;color:var(--dsw-alias-toast-label);background:var(--dsw-alias-toast-bg);border:0;box-shadow:var(--dsw-shadow-lv3);pointer-events:auto;animation:dsh-tts-toast-in .16s ease-out}" +
        // the shell toast draws no border, so state rides a leading dot instead of a stroke
        '.dsh-tts-toast::before{content:"";flex:none;width:8px;height:8px;border-radius:50%;corner-shape:round;background:currentColor;opacity:.85}' +
        ".dsh-tts-toast-ok::before{background:var(--dsw-alias-state-success-primary,#22c55e);opacity:1}" +
        ".dsh-tts-toast-error::before{background:var(--dsw-alias-state-error-primary,#ec1313);opacity:1}" +
        ".dsh-tts-toast-warn::before{background:var(--dsw-alias-state-warn-primary,#f59e0b);opacity:1}" +
        ".dsh-tts-toast-text{flex:1;min-width:0;white-space:pre-line;color:var(--dsw-alias-toast-label)}" +
        ".dsh-tts-toast-action{flex:none;padding:0;border:0;background:none;color:var(--dsw-static-deepseek-400);font:inherit;cursor:pointer;white-space:nowrap;margin-inline:3px}" +
        ".dsh-tts-toast-action:hover{opacity:.88}" +
        ".dsh-tts-toast-close{flex:none;box-sizing:border-box;width:28px;height:28px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-toast-label);opacity:.7;cursor:pointer;font-size:13px;line-height:1}" +
        ".dsh-tts-toast-close:hover{opacity:1;background:rgba(255,255,255,.12)}" +
        // shell.overlay sits at z-index 20, below the settings Modal (1000), so a toast
        // raised from inside a dialog was painted under it. Lift the overlay layer only
        // while a toast is mounted, so nothing else in that layer changes order.
        '[class*="overlayLayer"]:has(>.dsh-tts-toast),[class*="overlayLayer"]:has(.dsh-tts-toast){z-index:1100}' +
        "@keyframes dsh-tts-toast-in{from{opacity:0;transform:translate(-50%,6px)}to{opacity:1;transform:translate(-50%,0)}}" +
        // Copied verbatim from primitives/lib/Switch.module.css. Not a re-draw
        // from screenshots: box-sizing MUST be border-box here because the
        // plugin's own rules are content-box, and with content-box the 2px
        // padding inflates the track to 40x24 — the radius then reads as 12
        // instead of 10 and the thumb sits 2px off centre. corner-shape:round
        // opts the capsule and the circular thumb out of the shell's global
        // superellipse, without it a 999px radius renders as a squircle.
        ".dsh-tts-switch{box-sizing:border-box;position:relative;flex:0 0 auto;margin-left:auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3);cursor:pointer}" +
        ".dsh-tts-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}" +
        ".dsh-tts-switch:disabled{cursor:default;opacity:.5}" +
        ".dsh-tts-switch:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}" +
        ".dsh-tts-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-label-primary-foreground);transition:transform 120ms ease}" +
        ".dsh-tts-switch[aria-checked=false] .dsh-tts-switch-thumb{background:var(--dsw-alias-switch-thumb)}" +
        ".dsh-tts-switch[aria-checked=true] .dsh-tts-switch-thumb{transform:translateX(16px)}" +
        // label + hint on the left, switch pinned right — same rhythm as a
        // shell settings row, without the surrounding card
        ".dsh-tts-switch-row{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:2px 0}" +
        ".dsh-tts-switch-row-text{min-width:0}" +
        ".dsh-tts-switch-row-label{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);min-width:0}" +
        ".dsh-tts-switch-row-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:2px}" +
        // indent only via margin (plugin styles are content-box, so padding
        // would widen the block past the panel); the hairline sits in that
        // margin as a pseudo element and costs no layout width
        ".dsh-tts-switch-group{position:relative;display:flex;flex-direction:column;gap:6px;margin:0 0 4px 14px}" +
        ".dsh-tts-switch-group::before{content:\"\";position:absolute;left:-14px;top:3px;bottom:3px;width:1px;background:var(--dsw-alias-border-l2)}" +
        ".dsh-tts-settings{display:flex;flex-direction:column;position:relative}" +
        // global drag overlay: spans the whole settings panel while an audio file
        // is dragged over it (Index/Cosy only)
        ".dsh-tts-dropoverlay{position:absolute;inset:0;z-index:950;pointer-events:none;display:flex;align-items:center;justify-content:center;border-radius:var(--dsw-radius-lg);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);border:2px dashed var(--dsw-alias-state-business-primary)}" +
        ".dsh-tts-dropoverlay-inner{box-sizing:border-box;padding:10px 16px;border-radius:var(--dsw-radius-md);background:var(--dsw-menu-surface-fill);color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px;font-family:inherit;box-shadow:0 2px 12px rgba(0,0,0,.18)}" +
        ".dsh-tts-module{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}" +
        ".dsh-tts-module:last-child{border-bottom:none}" +
        // A row immediately followed by a bordered provider card must not draw its
        // own bottom hairline: the two strokes land on the same pixel (gap:0) and
        // read as a doubled / broken border. The card's own border closes the group.
        // :not(.dsh-tts-rvc) matters — RVC renders two cards back to back, and the
        // first one must keep its bottom stroke (see the spacing rule below).
        ".dsh-tts-module:not(.dsh-tts-rvc):has(+ .dsh-tts-rvc){border-bottom:none}" +
        ".dsh-tts-module-stack{flex-direction:column;align-items:stretch;gap:10px}" +
        ".dsh-tts-module-info{min-width:0}" +
        ".dsh-tts-module-title{font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary)}" +
        // a stacked module opens a group, so its heading takes the shell's section title
        // tier (16/24/500) instead of the 14/20 row-title tier
        ".dsh-tts-module-stack>.dsh-tts-module-info>.dsh-tts-module-title{font-size:16px;line-height:24px;font-weight:500}" +
        ".dsh-tts-module-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:4px}" +
        // ---- design tokens: mirror the shell's Input.module.css / Menu.module.css
        // verbatim. 32px height, radius-md (12px), half-pixel border-l4, layer-1
        // fill — the earlier 30px / 8px / 1px / layer-3 version was eyeballed from
        // screenshots and read as a different product next to real shell fields.
        ".dsh-tts-ctl{box-sizing:border-box;height:32px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:22px;transition:border-color .15s ease}" +
        ".dsh-tts-ctl:focus{outline:none;border-color:var(--dsw-alias-state-business-primary)}" +
        ".dsh-tts-ctl:disabled{opacity:.5;cursor:default}" +
        // custom select — trigger
        ".dsh-tts-dd{position:relative;display:flex;align-items:center;flex:1;min-width:0;max-width:300px}" +
        // inside a field row the picker must match the text inputs beside it
        ".dsh-tts-rvc-row>.dsh-tts-dd{max-width:none}" +
        // inside a settings row the dropdown keeps a stable width so the three
        // pickers line up on both edges (content-sized widths looked ragged)
        ".dsh-tts-module>.dsh-tts-dd{flex:0 0 auto;width:auto;max-width:min(240px,62%);min-width:0}" +
        ".dsh-tts-dd-wide{max-width:100%}" +
        // Two shapes, because the shell uses two. On a settings row the picker is
        // PermissionRow's .selector (dsh-client-ui-permission-presets): 36px,
        // radius-md, NO border, and a default --dsw-alias-bg-module-platform fill
        // (the light-grey block in the shell's permission row). The transparent
        // 28px .trigger / AgentPresetSeat belongs to the composer's current-session
        // control, NOT to a settings row — using it here is why our picker read as
        // bare text. Inside a form field the picker is a field, i.e. the same box as
        // the Input beside it.
        ".dsh-tts-dd-trigger{box-sizing:border-box;display:inline-flex;align-items:center;gap:12px;width:100%;min-width:0;height:36px;padding:0 14px;border:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;font-weight:400;line-height:22px;cursor:pointer;transition:background-color .12s ease}" +
        ".dsh-tts-dd-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}" +
        // field shape: identical box to .dsh-tts-rvc-input, so a picker and an input on
        // the same row share a baseline and a border weight. gap is reset because the
        // settings-row selector uses the roomier 12px label/chevron gap.
        ".dsh-tts-rvc-row .dsh-tts-dd-trigger{height:32px;padding:0 8px;gap:4px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}" +
        ".dsh-tts-rvc-row .dsh-tts-dd-trigger:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-rvc-row .dsh-tts-dd-trigger[aria-expanded=true]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-state-business-primary)}" +
        ".dsh-tts-dd-trigger:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}" +
        // PermissionRow.selector:disabled only changes the cursor; keep the fill.
        ".dsh-tts-dd-trigger:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}" +
        ".dsh-tts-dd-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}" +
        // .oY77xG_chevron is just {flex:none} — the chevron inherits the primary ink.
        ".dsh-tts-dd-caret{flex:none;width:14px;height:14px;color:inherit;transition:transform .12s}" +
        ".dsh-tts-dd-trigger[aria-expanded=true] .dsh-tts-dd-caret{transform:rotate(180deg)}" +
        // custom select — floating panel (translucent material + hairline shadow,
        // same recipe as the shell's role=menu surface)
        ".dsh-tts-dd-menu{position:absolute;left:0;z-index:1100;box-sizing:border-box;min-width:100%;width:max-content;max-width:min(420px,calc(100vw - 32px));padding:4px;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);backdrop-filter:var(--dsw-menu-backdrop-filter);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);box-shadow:var(--dsw-elevation-prominent);max-height:248px;overflow:auto;overscroll-behavior:contain;animation:dsh-tts-dd-in .12s cubic-bezier(.4,0,.2,1)}" +
        ".dsh-tts-dd-menu[data-side=up]{top:auto;bottom:calc(100% + 6px);animation-name:dsh-tts-dd-in-up}" +
        ".dsh-tts-dd-menu[data-side=down]{top:calc(100% + 6px)}" +
        // PermissionRow passes align:"end" to PopupSelect: the surface grows to the
        // LEFT from the trigger's right edge, so long option labels never spill out
        // of the settings dialog. Only a settings-row picker is right-aligned;
        // a field picker stays left-aligned to the input it belongs to.
        ".dsh-tts-module>.dsh-tts-dd .dsh-tts-dd-menu{left:auto;right:0}" +
        "@keyframes dsh-tts-dd-in{from{opacity:0;transform:translateY(-3px) scale(.985)}to{opacity:1;transform:none}}" +
        "@keyframes dsh-tts-dd-in-up{from{opacity:0;transform:translateY(3px) scale(.985)}to{opacity:1;transform:none}}" +
        ".dsh-tts-dd-item{box-sizing:border-box;display:flex;align-items:center;gap:6px;width:100%;min-height:34px;padding:6px 8px;border:none;border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer;white-space:nowrap}" +
        ".dsh-tts-dd-item:hover,.dsh-tts-dd-item[data-active]{background:var(--dsw-alias-interactive-bg-hover)}" +
        ".dsh-tts-dd-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}" +
        ".dsh-tts-dd-item[data-selected]{font-weight:500}" +
        ".dsh-tts-dd-item-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
        ".dsh-tts-dd-item-hint{margin-left:auto;font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-dd-check{flex:none;width:16px;height:16px;color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-preview-row{display:flex;align-items:center;gap:8px;width:100%}" +
        ".dsh-tts-preview-input{box-sizing:border-box;flex:1;min-width:0;height:32px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);padding:0 8px;font-size:14px;font-family:inherit}" +
        ".dsh-tts-preview-input:hover{border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-preview-input:focus-visible{border-color:var(--dsw-alias-state-business-primary);outline:none}" +
        ".dsh-tts-preview-btn{box-sizing:border-box;width:28px;height:28px;flex:none;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;border:none;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);transition:background-color .15s ease,transform .1s ease,opacity .15s ease}" +
        ".dsh-tts-preview-btn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}" +
        ".dsh-tts-preview-btn:active:not(:disabled){transform:scale(.95)}" +
        ".dsh-tts-preview-btn:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}" +
        ".dsh-tts-preview-btn:disabled{cursor:default;opacity:.55}" +
        // Text preprocessing rules (issue #6): rows follow the settings-row
        // grid (32px inputs, radius-md, hairline borders), pattern column is
        // monospace so regex metacharacters stay countable at a glance.
        ".dsh-tts-prep-list{display:flex;flex-direction:column;gap:8px;width:100%}" +
        ".dsh-tts-prep-row{display:flex;align-items:center;gap:8px;width:100%}" +
        ".dsh-tts-prep-input{box-sizing:border-box;height:32px;min-width:0;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);padding:0 8px;font-size:13px;line-height:20px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}" +
        ".dsh-tts-prep-input:hover{border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-prep-input:focus-visible{border-color:var(--dsw-alias-state-business-primary);outline:none}" +
        ".dsh-tts-prep-row .dsh-tts-prep-pattern{flex:3}" +
        ".dsh-tts-prep-row .dsh-tts-prep-replace{flex:2}" +
        ".dsh-tts-prep-row[data-invalid='true'] .dsh-tts-textin{border-color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-rvc-row .dsh-tts-textin{flex:1 1 0;min-width:0}" +
        ".dsh-tts-prep-invalid{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#ec1313);white-space:nowrap}" +
        ".dsh-tts-prep-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}" +
        ".dsh-tts-prep-hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-prep-empty{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-prep-test{padding:8px 10px;background:var(--dsw-alias-bg-layer-2,transparent);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-prep-test-label{color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-prep-test-out{margin-top:4px;color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-spinner{width:15px;height:15px;border-radius:50%;border:2px solid currentColor;border-top-color:transparent;animation:dsh-tts-spin .8s linear infinite}" +
        "@keyframes dsh-tts-spin{to{transform:rotate(360deg)}}" +
        ".dsh-tts-error{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#ec1313);padding:2px 4px 0;white-space:pre-line}" +
        ".dsh-tts-status{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);padding:2px 4px 0}" +
        ".dsh-tts-rvc{background:var(--dsw-alias-settings-card-fill);border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);padding:12px 16px}" +
        // RVC / Index-TTS2 panels stack two cards with no wrapper gap. Without a
        // margin their bottom and top strokes touch; 12px is a shell settings gap.
        ".dsh-tts-rvc + .dsh-tts-rvc{margin-top:12px}" +
        ".dsh-tts-onboard{background:var(--dsw-alias-bg-layer-2,transparent);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:10px;margin-bottom:4px}" +
        ".dsh-tts-onboard-title{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-onboard-desc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin-top:2px}" +
        ".dsh-tts-onboard-steps{font-size:12px;line-height:20px;color:var(--dsw-alias-label-tertiary);margin-top:6px;white-space:pre-line}" +
        ".dsh-tts-onboard-cmd{margin:8px 0 0;padding:8px 10px;background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);font-size:11px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow:auto;max-height:160px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}" +
        // Required-field convention: mark required only, never badge every
        // optional field — six grey "选填" pills were pure noise. GOV.UK and
        // USWDS both recommend highlighting just the minority case.
        ".dsh-tts-req{color:var(--dsw-alias-state-error-primary,#ec1313);margin-left:2px;font-weight:600}" +
        ".dsh-tts-formhint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);margin-top:2px}" +
        // kept out of the default view: one-line summary, full text on click
        ".dsh-tts-field{margin:12px 0}" +
        ".dsh-tts-rvc-row{display:flex;align-items:center;gap:10px;min-width:0}" +
        ".dsh-tts-rvc-label{flex:none;width:110px;font-size:12px;color:var(--dsw-alias-label-secondary);text-align:right}" +
        // Indent a field note to the control column: label width 110px + the
        // row's 10px gap. Using just 110px left it 10px behind the input's left
        // edge, which reads as a crooked second line under every field.
        ".dsh-tts-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);margin:4px 0 0 120px}" +
        // A slider is an ordinary settings row, not a section heading. It keeps
        // the 110px right-aligned label, starts its control at the same 120px x
        // as every input / picker, and keeps its hint indented to that column.
        // The track and its scale are packed into one 32px field box below, so
        // the row also shares the dropdown row's height and centre line.
        ".dsh-tts-rvc-row:has(>.dsh-tts-slider){min-height:32px}" +
        ".dsh-tts-rvc-input{box-sizing:border-box;flex:1;min-width:0;height:32px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);padding:0 8px;font-size:14px;line-height:22px;font-family:inherit;transition:border-color .15s ease}" +
        ".dsh-tts-rvc-input:hover{border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-rvc-input:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}" +
        ".dsh-tts-rvc-input::placeholder{color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-rvc-input-num{flex:none;max-width:96px}" +
        // unified text input: one control for every free-text field
        ".dsh-tts-textin{display:flex;align-items:center;gap:6px;box-sizing:border-box;flex:1 1 0;min-width:0;height:32px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);padding:0 8px;transition:border-color .15s ease}" +
        ".dsh-tts-textin:hover{border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-textin:focus-within{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}" +
        ".dsh-tts-textin.error{border-color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-textin-input{flex:1 1 0;min-width:0;width:100%;height:100%;border:0;outline:none;background:transparent;color:inherit;font-size:14px;line-height:22px;font-family:inherit;padding:0}" +
        ".dsh-tts-textin-clear{flex:none;width:18px;height:18px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.16));color:var(--dsw-alias-label-tertiary);font-size:14px;line-height:16px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background-color .12s ease,color .12s ease}" +
        ".dsh-tts-textin-clear:hover{background:var(--dsw-alias-state-error-primary,#ec1313);color:#fff}" +
        ".dsh-tts-textin-suffix{flex:none;display:flex;align-items:center}" +
        ".dsh-tts-textin-suffix .dsh-tts-browse{height:32px;padding:0 12px;border-radius:var(--dsw-radius-md);font-size:14px;line-height:22px}" +
        ".dsh-tts-path{flex:1;min-width:0;display:flex;align-items:center;gap:6px}" +
        // upload drop zone: click to browse or drag a file in (replaces the raw
        // <input type=file>); dashed hairline mirrors the official empty-card look
        ".dsh-tts-dropzone{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:14px 16px;" +
          "border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);corner-shape:round;" +
          "background:var(--dsw-alias-bg-module-platform);cursor:pointer;user-select:none;" +
          "transition:border-color .15s ease,background .15s ease,color .15s ease}" +
        ".dsh-tts-dropzone:hover{border-color:var(--dsw-alias-border-l3,var(--dsw-alias-border-l2))}" +
        ".dsh-tts-dropzone:focus-visible{outline:none;border-color:var(--dsw-alias-brand-primary)}" +
        ".dsh-tts-dropzone-drag{border-color:var(--dsw-alias-brand-primary);border-style:solid;background:var(--dsw-alias-bg-module-platform)}" +
        ".dsh-tts-dropzone-drag .dsh-tts-dropzone-icon,.dsh-tts-dropzone-drag .dsh-tts-dropzone-text{color:var(--dsw-alias-brand-primary)}" +
        ".dsh-tts-dropzone-busy{cursor:default;opacity:.6}" +
        ".dsh-tts-dropzone-icon{color:var(--dsw-alias-label-tertiary);flex:none}" +
        ".dsh-tts-dropzone-text{font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);min-width:0}" +
        ".dsh-tts-dropzone-bad{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#ec1313);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        // sticky section nav: frosted surface from the official menu tokens, so
        // it reads as shell chrome rather than another card in light and dark
        ".dsh-tts-sticky{position:sticky;top:0;z-index:900;background:var(--dsw-menu-surface-fill);backdrop-filter:var(--dsw-menu-backdrop-filter);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);padding-top:4px;padding-bottom:6px;margin-top:-4px}" +
        ".dsh-tts-nav{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:10px 0 8px}" +
        ".dsh-tts-search{margin:0 0 2px}" +
        ".dsh-tts-hidden{display:none !important}" +
        ".dsh-tts-module-hidden{display:none !important}" +
        ".dsh-tts-nav-pill{box-sizing:border-box;height:26px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:999px;corner-shape:round;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:pointer;flex:none;transition:background-color .12s ease,color .12s ease}" +
        ".dsh-tts-nav-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}" +
        // anchored sections need headroom for the sticky bar's own height
        ".dsh-tts-sec-anchor,.dsh-tts-settings [id^=dsh-tts-sec-]{scroll-margin-top:104px}" +
        // provider status dots (ok / warn / fail / unset), official state colors
        ".dsh-tts-dot{display:inline-block;width:8px;height:8px;border-radius:50%;corner-shape:round;margin-right:8px;flex:none;background:var(--dsw-alias-border-l3);opacity:.7}" +
        ".dsh-tts-dot[data-st=ok]{background:var(--dsw-alias-state-success-primary,#22c55e);opacity:1}" +
        ".dsh-tts-dot[data-st=warn]{background:var(--dsw-alias-state-warn-primary,#f59e0b);opacity:1}" +
        ".dsh-tts-dot[data-st=fail]{background:var(--dsw-alias-state-error-primary,#ec1313);opacity:1}" +
        ".dsh-tts-path .dsh-tts-rvc-input{flex:1 1 0;min-width:0;max-width:none}" +
        // a path row is one control, not three: the input, any picker and the
        // buttons beside it all take the field box (Input.wrap = 32px), so the
        // row shares one baseline and one text size instead of pairing a 32px
        // field with 28px buttons floating beside it
        ".dsh-tts-path .dsh-tts-browse{height:32px;padding:0 12px;border-radius:var(--dsw-radius-md);font-size:14px;line-height:22px}" +
        ".dsh-tts-path>.dsh-tts-dd{flex:1;max-width:none}" +
        ".dsh-tts-path .dsh-tts-dd-trigger{height:32px;padding:0 8px;gap:4px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}" +
        ".dsh-tts-path .dsh-tts-dd-trigger:hover{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l3)}" +
        ".dsh-tts-path .dsh-tts-dd-trigger[aria-expanded=true]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-state-business-primary)}" +
        ".dsh-tts-browse{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;padding:0 10px;cursor:pointer;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;font-family:inherit;transition:background-color .15s ease,opacity .15s ease}" +
        ".dsh-tts-browse:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}" +
        ".dsh-tts-browse:disabled{cursor:not-allowed;opacity:.4}" +
        ".dsh-tts-picker{font-style:normal;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-3);border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);padding:6px 8px;max-height:180px;overflow:auto}" +
        ".dsh-tts-compact{margin-top:6px;padding:8px;background:var(--dsw-alias-bg-layer-2,transparent);border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm)}" +
        ".dsh-tts-compact-row{display:flex;align-items:center;gap:8px;margin-top:6px}" +
        ".dsh-tts-compact-src{flex:1;min-width:0;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".dsh-tts-compact-btn{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;cursor:pointer;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;font-family:inherit;transition:background-color .15s ease}.dsh-tts-compact-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.dsh-tts-compact-btn:disabled{cursor:not-allowed;opacity:.4}" +
        ".dsh-tts-compact-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}" +
        ".dsh-tts-compact-btn:disabled{cursor:not-allowed;opacity:.4}" +
        ".dsh-tts-compact-btn:disabled{cursor:default;opacity:.55}" +
        ".dsh-tts-compact-info{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);margin-top:6px}" +
        ".dsh-tts-compact-ok{color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-pack-card{border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px 10px;margin-top:6px;background:var(--dsw-alias-bg-layer-2,transparent)}" +
        ".dsh-tts-pack-head{display:flex;align-items:center;gap:8px;justify-content:space-between}" +
        ".dsh-tts-pack-name{font-size:13px;color:var(--dsw-alias-label-primary);font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".dsh-tts-pack-meta{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:2px;line-height:16px}" +
        ".dsh-tts-pack-btn{box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;cursor:pointer;border:none;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-size:12px;line-height:18px;font-family:inherit;transition:background-color .15s ease}.dsh-tts-pack-btn:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}.dsh-tts-pack-btn:disabled{cursor:not-allowed;opacity:.4}" +
        ".dsh-tts-pack-btn:hover:not(:disabled){opacity:.88}" +
        ".dsh-tts-pack-btn:disabled{cursor:default;opacity:.55}" +
        ".dsh-tts-pack-btn[data-done]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-pack-head-actions{flex:none;display:flex;align-items:center;gap:6px}" +
        ".dsh-tts-pack-uninstall{background:transparent;color:var(--dsw-alias-label-tertiary);border:1px solid var(--dsw-alias-border-l2)}" +
        ".dsh-tts-pack-uninstall:hover{color:var(--dsw-alias-state-error-primary,#ec1313);border-color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-overlay{position:fixed;inset:0;z-index:40}" +
        ".dsh-tts-picker{position:relative;z-index:41}" +
        // Diagnostic list: a single hairline card, one row per check. Grid keeps
        // the state word right-aligned and the hint aligned under the name,
        // instead of the old flex soup that wrapped back to the row start.
        ".dsh-tts-diag{display:flex;flex-direction:column;margin-top:8px;border:0.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);overflow:hidden;background:var(--dsw-alias-settings-card-fill)}" +
        ".dsh-tts-diag-row{display:grid;grid-template-columns:16px minmax(0,1fr) auto;column-gap:10px;align-items:center;padding:9px 14px;border-bottom:0.5px solid var(--dsw-alias-border-l2)}" +
        ".dsh-tts-diag-row:last-child{border-bottom:none}" +
        ".dsh-tts-diag-mark{display:flex;align-items:center;justify-content:center;width:16px;height:16px}" +
        ".dsh-tts-diag-name{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".dsh-tts-diag-state{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums;text-align:right}" +
        ".dsh-tts-diag-hint{grid-column:2 / -1;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:1px;word-break:break-word}" +
        ".dsh-tts-diag-row[data-cls=ok] .dsh-tts-diag-mark{color:var(--dsw-alias-state-success-primary,#22c55e)}" +
        ".dsh-tts-diag-row[data-cls=warn] .dsh-tts-diag-mark{color:var(--dsw-alias-state-warn-primary,#f59e0b)}" +
        ".dsh-tts-diag-row[data-cls=fail] .dsh-tts-diag-mark{color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-diag-row[data-cls=skip] .dsh-tts-diag-mark{color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-diag-row[data-cls=fail] .dsh-tts-diag-state{color:var(--dsw-alias-state-error-primary,#ec1313)}" +
        ".dsh-tts-diag-row[data-cls=skip] .dsh-tts-diag-state{color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-diag-row[data-cls=skip] .dsh-tts-diag-name{color:var(--dsw-alias-label-secondary)}" +
        // usage rows reuse the list shell but only carry two columns
        ".dsh-tts-diag-row.dsh-tts-usage-row{grid-template-columns:minmax(0,1fr) auto}" +
        ".dsh-tts-usage-row .dsh-tts-diag-name{color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-pack-progress{flex:none;width:130px;display:flex;flex-direction:column;gap:3px}" +
        ".dsh-tts-pack-progress-bar{height:6px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-interactive-bg-hover,transparent);overflow:hidden}" +
        ".dsh-tts-pack-progress-fill{height:100%;border-radius:999px;corner-shape:round;background:var(--dsw-alias-brand-primary);transition:width .3s ease}" +
        ".dsh-tts-pack-progress-text{font-size:11px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}" +
        ".dsh-tts-picker-title{font-size:11px;color:var(--dsw-alias-label-tertiary);margin-bottom:4px}" +
        ".dsh-tts-picker-item{display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;cursor:pointer;background:transparent;border:none;border-radius:var(--dsw-radius-sm);padding:4px 6px;font-size:12px;color:var(--dsw-alias-label-secondary);text-align:left;font-family:inherit}" +
        ".dsh-tts-picker-item:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-picker-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".dsh-tts-picker-size{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary)}" +
        ".dsh-tts-slider{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;min-height:32px}" +
        // No first-party @deepseek-ai Slider primitive exists (checked against
        // packages/client: zero range inputs). Keep the project's own native
        // range + accent-color, but opt its round parts out of the shell's
        // squircle and use the official radius token on the value chip.
        // Never borrow a third-party skin package's slider spec.
        ".dsh-tts-slider input[type=range]{display:block;width:100%;height:18px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer;border-radius:999px;corner-shape:round}" +
        ".dsh-tts-slider input[type=range]::-webkit-slider-runnable-track{border-radius:999px;corner-shape:round}" +
        ".dsh-tts-slider input[type=range]::-webkit-slider-thumb{border-radius:50%;corner-shape:round}" +
        ".dsh-tts-slider input[type=range]::-moz-range-track{border-radius:999px;corner-shape:round}" +
        ".dsh-tts-slider input[type=range]::-moz-range-thumb{border-radius:50%;corner-shape:round}" +
        ".dsh-tts-slider input[type=range]:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}" +
        // scale sits under the track inside the same 32px box: 18px track +
        // 14px scale. The value chip must not grow past 14px or the row drifts
        // out of the dropdown row's vertical centre.
        ".dsh-tts-slider-scale{display:flex;align-items:center;gap:8px;font-size:11px;line-height:14px;color:var(--dsw-alias-label-tertiary);margin-top:0}" +
        ".dsh-tts-slider-value{color:var(--dsw-alias-label-primary);font-weight:500;font-variant-numeric:tabular-nums;min-width:40px;text-align:right;margin-left:8px;padding:0 6px;border-radius:var(--dsw-radius-sm);corner-shape:round;background:var(--dsw-alias-bg-module-platform)}" +
        ".dsh-tts-slider-end{white-space:nowrap}" +
        ".dsh-tts-slider-spacer{flex:1}" +
        ".dsh-tts-advanced{margin-top:2px}" +
        // one-line setup explainers that expand on demand — same pattern for
        // every local-engine panel, so no panel opens with a wall of grey text
        ".dsh-tts-help{display:block;margin:2px 0 8px}" +
        ".dsh-tts-help summary{display:inline-flex;align-items:center;gap:6px;list-style:none;cursor:pointer;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);padding:2px 0;user-select:none;transition:color .1s ease}" +
        ".dsh-tts-help summary::-webkit-details-marker{display:none}" +
        ".dsh-tts-help summary:hover{color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-help summary::before{content:'';width:0;height:0;border-left:4px solid currentColor;border-top:3.5px solid transparent;border-bottom:3.5px solid transparent;transition:transform .15s ease}" +
        ".dsh-tts-help[open] summary::before{transform:rotate(90deg)}" +
        ".dsh-tts-help-body{margin-top:6px;padding:0;border:0;background:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-help-body .dsh-tts-onboard-desc{margin-top:0}" +
        ".dsh-tts-help-body .dsh-tts-onboard-steps{margin-top:6px}" +
        // Setup steps are real list items, not a \n-joined paragraph: the
        // help body has no white-space:pre-line, so soft newlines used to be
        // swallowed and all four steps ran together into one grey wall.
        ".dsh-tts-steps{counter-reset:dsh-step;list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}" +
        ".dsh-tts-steps li{counter-increment:dsh-step;display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}" +
        ".dsh-tts-steps li::before{content:counter(dsh-step);box-sizing:border-box;flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}" +
        ".dsh-tts-help-note{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin-top:8px}" +
        ".dsh-tts-advanced summary{display:inline-flex;align-items:center;gap:6px;list-style:none;cursor:pointer;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);padding:4px 0;user-select:none}" +
        ".dsh-tts-advanced summary::-webkit-details-marker{display:none}" +
        ".dsh-tts-advanced summary::before{content:'';width:0;height:0;border-left:4px solid currentColor;border-top:3.5px solid transparent;border-bottom:3.5px solid transparent;transition:transform .15s ease}" +
        ".dsh-tts-advanced[open] summary::before{transform:rotate(90deg)}" +
        ".dsh-tts-advanced summary:hover{color:var(--dsw-alias-label-primary)}" +
        ".dsh-tts-advanced[open] summary{margin-bottom:6px}" +
        ".dsh-tts-adv-note{margin-left:0;margin-top:8px}" +
        ".dsh-tts-footnote{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);padding:10px 4px 4px}" +
        /* ---- reading focus overlay ---- */
        ".dsh-tts-reading-overlay{position:fixed;right:16px;top:50%;transform:translateY(-50%);z-index:100;display:flex;flex-direction:column;align-items:flex-end;gap:4px;opacity:0;transition:opacity .45s cubic-bezier(.4,0,.2,1);pointer-events:none}" +
        ".dsh-tts-reading-overlay[data-visible]{opacity:1}" +
        ".dsh-tts-reading-bar{display:inline-flex;align-items:center;gap:7px;padding:6px 14px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 3px 16px rgba(0,0,0,.22),0 0 30px rgba(0,0,0,.08);font-size:12px;line-height:1;color:var(--dsw-alias-label-primary);white-space:nowrap;transition:transform .35s cubic-bezier(.4,0,.2,1),opacity .35s ease;transform:translateX(12px);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);pointer-events:none;cursor:pointer}" +
            ".dsh-tts-reading-overlay[data-visible] .dsh-tts-reading-bar{transform:translateX(0);pointer-events:auto}" +
            // v2 block highlight (visual anchor for follow): soft background,
            // no box-shadow (never reintroduce the shadow style).
            ".dsh-tts-sentence-active{background:var(--dsw-alias-bg-layer-2);border-radius:var(--dsw-radius-sm);transition:background-color .3s ease}" +
            // Resume-follow pill: appears only after the user latches follow off.
            ".dsh-tts-follow-pill{margin-top:4px;padding:4px 12px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 3px 16px rgba(0,0,0,.22);font-size:12px;line-height:1;color:var(--dsw-alias-label-primary);white-space:nowrap;cursor:pointer}" +
        ".dsh-tts-reading-dot{width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary);flex:none;animation:dsh-tts-rpulse 1.6s ease-in-out infinite;box-shadow:0 0 6px var(--dsw-alias-brand-primary)}" +
        "@keyframes dsh-tts-rpulse{0%,100%{opacity:.35;transform:scale(.75)}50%{opacity:1;transform:scale(1.15)}}" +
        ".dsh-tts-reading-label{font-weight:600;font-variant-numeric:tabular-nums}" +
        ".dsh-tts-reading-preview{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:3px;padding:3px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-3);border:1px solid var(--dsw-alias-border-l2);box-shadow:0 2px 10px rgba(0,0,0,.12);opacity:0;transition:opacity .4s ease .1s,transform .4s cubic-bezier(.4,0,.2,1) .1s;transform:translateY(4px)}" +
        ".dsh-tts-reading-overlay[data-visible] .dsh-tts-reading-preview{opacity:1;transform:translateY(0)}" +
        ".dsh-tts-reading-preview:empty{display:none}" +
        /* ---- sentence highlight: disabled (box-shadow projection removed) ----
           The highlight classes are kept as no-ops so any stale DOM class from
           an older bundle stays visually harmless. */
        /* pause state: stop dot animation */
        ".dsh-tts-reading-bar[data-paused] .dsh-tts-reading-dot{animation:none;opacity:.4}" +
        ".dsh-tts-reading-bar{cursor:pointer;transition:transform .15s ease}" +
        ".dsh-tts-reading-bar:hover{transform:translateX(0) scale(1.03)}";

export function insertCss(css) {
        const tag = document.createElement("style");
        tag.dataset.pluginCss = "dsh-plugin-tts";
        tag.textContent = css;
        document.head.appendChild(tag);
        return () => {
          if (tag.parentNode) tag.parentNode.removeChild(tag);
        };
      }

export function mount(): void {
  ctx.effect(() => insertCss(CSS), "dsh-plugin-tts: styles");
}

