<script>
  let { text, placement = 'top', align = 'left' } = $props();
</script>
<span class="help-tip" class:below={placement === 'bottom'} class:align-right={align === 'right'}>
  <button type="button" aria-label={`Help: ${text}`}>?</button>
  <span class="help-bubble" aria-hidden="true">{text}</span>
</span>
<style>
  .help-tip{position:relative;display:inline-flex;align-items:center;flex:none;vertical-align:middle;z-index:1}
  .help-tip:hover,.help-tip:focus-within{z-index:30}
  button{display:inline-grid;place-items:center;width:18px;height:18px;padding:0;border:1px solid #52646d;border-radius:50%;background:#24333a;color:#bfd0d3;font:700 11px/1 system-ui;cursor:help}
  button:hover,button:focus-visible{border-color:#b7f470;color:#e6facd;background:#30412f}
  button:focus-visible{outline:2px solid #b7f470;outline-offset:2px}
  .help-bubble{position:absolute;bottom:calc(100% + 9px);left:0;width:max-content;max-width:min(280px,calc(100vw - 32px));padding:10px 12px;border:1px solid #607469;border-radius:8px;background:#20302e;color:#e5f0e8;font:400 12px/1.45 system-ui;letter-spacing:normal;text-transform:none;white-space:normal;box-shadow:0 12px 28px #0009;opacity:0;visibility:hidden;pointer-events:none;transform:translateY(4px);transition:opacity .14s ease,transform .14s ease,visibility .14s}
  .align-right .help-bubble{left:auto;right:0}
  .below .help-bubble{bottom:auto;top:calc(100% + 9px);transform:translateY(-4px)}
  .help-tip:hover .help-bubble,.help-tip:focus-within .help-bubble{opacity:1;visibility:visible;transform:translateY(0)}
  @media(prefers-reduced-motion:reduce){.help-bubble{transition:none}}
</style>
