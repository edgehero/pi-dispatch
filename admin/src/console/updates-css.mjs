/** Updates keeps the card's own columns: what jobs run beside how it keeps up. Long names and version pairs stay inside their cells, and a phone stacks them. */
export const UPDATES_CSS = `
.up-what{display:grid;gap:2px;min-width:0}
.up-what b{font-weight:650;overflow-wrap:anywhere}
.up-what span{font-size:12px;color:var(--ink-muted)}
.up-ver{white-space:nowrap;font-family:var(--font-mono);font-size:13px}
.up-ver .ic{vertical-align:-2px;margin:0 4px;color:var(--ink-faint)}
.up-line{font-size:13px;line-height:20px;min-width:220px}
.up-line p{margin:0}
.up-line .up-hosts{margin:6px 0 0;padding:0;list-style:none;font-size:12px;color:var(--ink-muted)}
.up-line .up-excerpt{margin:6px 0 0;font-size:12px;line-height:18px;color:var(--ink-muted);white-space:pre-wrap;overflow-wrap:anywhere;max-height:9em;overflow:auto}
.up-act{text-align:right;white-space:nowrap}
.up-act .config-form{display:flex;flex-direction:column;align-items:flex-end;gap:6px;width:max-content;max-width:100%;margin:0 0 0 auto}
.up-act .config-form+.config-form{margin-top:6px}
.up-act select{max-width:220px}
.up-recent{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;flex:1;min-width:0;overflow-wrap:anywhere}
.up-recent small{font-size:12px;color:var(--ink-muted)}
.up-see{display:inline-block;white-space:nowrap}
.up-note{padding:0 0 var(--space-3);margin:0}
.up-bk{white-space:normal}
.up-bk select{width:auto;justify-self:end}
.up-bk>.muted{display:block;text-align:left}
#p-wupc-xrecent .rowpill{padding-top:6px;padding-bottom:6px;padding-right:12px;border-radius:var(--radius-md)}
#p-wupc-xagent form.act:has(select){display:grid;gap:12px;justify-items:start;margin-top:var(--space-3)}
#p-wupc-xagent form.act:has(select) .field{width:min(320px,100%)}
#p-wupc-xagent .sets{margin-bottom:var(--space-3)}
.up-foot{display:flex;gap:8px;align-items:flex-start;padding:var(--space-3) 0 0;font-size:12px;line-height:18px;color:var(--ink-muted);border-top:1px solid var(--line)}
.up-foot .ic{flex:none;margin-top:2px}
@media (max-width:1000px){.up-line{min-width:180px}.up-act select{max-width:150px}}
@media (max-width:760px){.up-line{min-width:0}.up-act{text-align:left;white-space:normal}.up-act .config-form{align-items:flex-start;margin-left:0}.up-bk select{justify-self:start}}
`;
