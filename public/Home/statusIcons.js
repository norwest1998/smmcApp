/* Committee election status icons, shared by nominations.html and committeeFormation.js.
   The sheets keep the full text (the backend matches on it); pages show the icon with the text as a tooltip.
   Order = lifecycle order (used for sorting); more specific patterns come first. */
// Lucide placeholders: the host page loads lucide and calls lucide.createIcons() after rendering.
const icons = (...list) => list.map(([name, color]) => `<i data-lucide="${name}" width="16" height="16" style="color:${color};vertical-align:-3px"></i>`).join("");
const escIcon = s => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ELECTION_STATUSES = [
  { re: /^Incomplete/i,     icon: icons(['circle-check', '#4ade80']),   label: "Valid – awaiting nominee acceptance and/or seconder" },
  { re: /VALID & LOCKED/i,  icon: icons(['lock', '#4ade80']), label: "Valid & locked – accepted and seconded" },
  { re: /DECLINED/i,        icon: icons(['ban', '#f87171']),   label: "Declined by the nominee" },
  { re: /INVALID/i,         icon: icons(['circle-x', '#f87171']),   label: "Invalid – nominee is not an active member" },
  { re: /LAPSED/i,          icon: icons(['hourglass', '#94a3b8']),   label: "Lapsed – not accepted and seconded before nominations closed" },
  { re: /TIE/i,             icon: icons(['scale', '#fbbf24']),   label: "Tie – awaiting the committee's decision" },
  { re: /APPOINTED/i,       icon: icons(['medal', '#fbbf24']),   label: "Appointed unopposed" },
  { re: /NOT ELECTED/i,     icon: icons(['x', '#94a3b8']),   label: "Not elected" },
  { re: /ELECTED/i,         icon: icons(['trophy', '#fbbf24']),   label: "Elected" },
  { re: /HIGHER ROLE/i,     icon: icons(['minus', '#94a3b8']),   label: "Holds a higher role – not counted for this position" }
];
function statusInfo(s) {
  const t = String(s || ""), i = ELECTION_STATUSES.findIndex(x => x.re.test(t));
  return i < 0 ? { icon: escIcon(t), label: t, rank: 99 } : { ...ELECTION_STATUSES[i], rank: i };
}
const ynIcon = v => /yes|✅/i.test(String(v)) ? icons(["circle-check", "#4ade80"]) : /no|❌/i.test(String(v)) ? icons(["circle-x", "#f87171"]) : escIcon(String(v || ""));
const statusLegendHtml = () => ELECTION_STATUSES.map(x => `<span style="margin-right:14px;white-space:nowrap">${x.icon} ${x.label.split(" – ")[0]}</span>`).join("");
