/** 'lat, lon' at 5 decimals; rounded first so a hair west of Greenwich doesn't read '-0.00000' */
export function formatCoordinates(lng: number, lat: number): string {
  const fixed = (v: number) => (Math.round(v * 1e5) / 1e5 + 0).toFixed(5);
  return `${fixed(lat)}, ${fixed(lng)}`;
}

/** copy text, then say so in the button that asked for a moment */
export function copyText(button: HTMLElement, text: string) {
  const original = button.textContent;
  const confirm = () => {
    button.textContent = 'copied';
    setTimeout(() => { button.textContent = original; }, 1200);
  };
  // navigator.clipboard needs a secure context; the textarea way works anywhere
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(confirm, () => viaTextarea(text, confirm));
  else viaTextarea(text, confirm);
}

function viaTextarea(text: string, confirm: () => void) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try { if (document.execCommand('copy')) confirm(); } finally { area.remove(); }
}
