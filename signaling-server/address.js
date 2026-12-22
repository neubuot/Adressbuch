/**
 * Netzadresse eines Zugriffs, so wie sie für Mengenbegrenzungen zählt.
 * Gibt '' zurück, wenn sie nicht bekannt ist (Zugriff vom selben Rechner ohne
 * weitergereichte Adresse). Dann darf nicht je Adresse begrenzt werden, sonst
 * teilten sich alle Nutzer hinter einem Reverse-Proxy ein Kontingent.
 */
export function clientAddress(req) {
  const socketAddress = req.socket.remoteAddress || '';
  const local = socketAddress === '127.0.0.1' || socketAddress === '::1' || socketAddress === '::ffff:127.0.0.1';
  // Nur einem Reverse-Proxy auf demselben Rechner wird die weitergereichte Adresse geglaubt
  if (local) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    return forwarded ? shorten(forwarded) : '';
  }
  return shorten(socketAddress);
}

/** IPv6: Ein Anschluss hat Milliarden Adressen, gezählt wird deshalb das Netz (/64) */
export function shorten(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1];
  if (!address.includes(':')) return address;
  const [head, tail] = address.toLowerCase().split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** Zähler, der sich mit der Zeit wieder füllt: `burst` auf einmal, danach `perSecond` */
export function createAllowance(burst, perSecond, now = Date.now()) {
  let left = burst;
  let last = now;
  return (at = Date.now()) => {
    left = Math.min(burst, left + ((at - last) / 1000) * perSecond);
    last = at;
    if (left < 1) return false;
    left -= 1;
    return true;
  };
}
