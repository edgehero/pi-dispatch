/**
 * Page rules copied from the old Configuration cards' layout (#750): an automation's Edit and History tabs keep the trigger page's
 * (issue #1359). The Edit tab's chips hold model references as well as tool names, and its rows a server's or a machine's name, so
 * one longer than a phone's width wraps there.
 */
export const CONFIG_CSS = `
.config-form{align-items:stretch;max-width:100%;margin-top:16px}
.config-form .facts{grid-column:1/-1;grid-template-columns:minmax(0,1fr)}
.config-form .field{min-width:0;max-width:100%}
.config-form input,.config-form textarea,.config-form select{box-sizing:border-box;width:100%;min-width:0}
.config-form .wf-check input{width:auto}
.config-form .btn{align-self:flex-start}
.config-editor{margin-top:14px;min-width:0}
.config-editor>summary{cursor:pointer;color:var(--primary);font-weight:650;margin-bottom:12px}
.config-editor .stack{gap:12px}
.config-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;grid-column:1/-1}
.config-options>.field{padding:12px;border:1px solid var(--line);border-radius:var(--radius-md);background:var(--surface-2)}
@media(max-width:760px){.config-options{grid-template-columns:1fr}}
[data-config-controls]{display:contents!important;border:0!important;padding:0!important;margin:0!important}
.config-form fieldset{border:1px solid var(--line);border-radius:var(--radius-md);min-width:0;padding:16px;display:grid;gap:12px}
.config-form fieldset[hidden]{display:none}
[data-page="trigger-add"] section{margin-bottom:20px;min-width:0}
[data-page="trigger-edit"] .ae-tool{max-width:100%;height:auto;min-height:28px;padding-block:6px;line-height:1.25;white-space:normal;overflow-wrap:anywhere}
[data-page="trigger-edit"] .setr>span{overflow-wrap:anywhere}[data-page="trigger-edit"] .setr__t>b{min-width:0}
[data-page="trigger-edit"] .card,[data-page="trigger-add"] .card{overflow-wrap:anywhere}
[data-page="trigger-edit"] pre{white-space:pre-wrap;overflow-wrap:anywhere}
@media(min-width:1000px){[data-page="trigger-add"] .config-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}[data-page="trigger-add"] .config-form h3,[data-page="trigger-add"] .config-form fieldset,[data-page="trigger-add"] .config-form>p{grid-column:1/-1}}
`;
