export const styles = `
:root {
  font: 16px/1.5 system-ui, sans-serif;
  background: #f5f6fa;
  color: #16253e;
  --accent: #3057b2;
  --line: #d9dfeb;
}
* { box-sizing: border-box }
body, h1, h2, h3 { margin: 0 }
main { max-width: 1240px; margin: auto; padding: clamp(14px, 3vw, 40px); overflow-wrap: anywhere }
header, nav, .list-row, form, .tile { display: flex; align-items: center; gap: 6px }
header, .list-row { justify-content: space-between }
header { flex-wrap: wrap; margin-bottom: 24px }
h1 { font-size: 1.65rem; letter-spacing: -.04em }
h2, h3 { font-size: 1.1rem; font-weight: 650 }
p { margin: .75rem 0 }
button, input {
  border-radius: 7px; border: 1px solid var(--line); padding: .45rem .75rem;
  font: inherit; font-size: .9rem; color: inherit; background: white;
}
button { cursor: pointer; font-weight: 550 }
button:hover:enabled { background: #edf3ff; color: var(--accent) }
button:disabled { opacity: .42; cursor: default }
:focus-visible { outline: 3px solid #4874de; outline-offset: 2px }
nav button[aria-pressed=true], form button:enabled { background: var(--accent); color: white }
form { margin: 14px 0 }
input { flex: 1; min-width: 0 }
.columns { display: grid; gap: 16px; grid-template-columns: repeat(3, minmax(245px,1fr)); overflow-x: auto }
.lane { background: #e9edf5; padding: 14px; border-radius: 12px }
.lane h2::before {
  content: ""; display: inline-block; width: 10px; height: 10px; background: #69809d;
  border-radius: 100%; margin-right: .6rem;
}
.lane:nth-child(2) h2::before { background: #d48d0b }
.lane:nth-child(3) h2::before { background: #168671 }
.tile, .panel {
  background: white; border-radius: 10px; border: 1px solid var(--line);
  box-shadow: 0 2px 3px #13213908;
}
.tile { flex-wrap: wrap; margin-top: 12px; padding: 11px }
.tile:has(.card[aria-pressed=true]) { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) }
.tile button { padding: 2px 8px; font-size: 1rem }
.tile .card { width: 100%; text-align: left; border: none; padding: 2px 0 7px }
.pending, .detail p { color: #4d5b73 }
.panel { margin: 20px 0; padding: 20px }
.detail { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 30px }
.list-row { padding: 9px 0; border-bottom: 1px solid var(--line) }
[role=alert], .detail [role=alert] { color: #a22320 }
@media (max-width: 660px) { .detail { grid-template-columns: 1fr } }
`;
