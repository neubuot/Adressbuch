/** Darstellung von Nachrichten: Tage, Uhrzeiten, Gruppen und Links */

import type { ChatMessage } from './db';

/** Nachrichten derselben Person in diesem Abstand rücken zusammen */
const GROUP_MS = 3 * 60 * 1000;
/** Ab diesem Abstand zwischen Schreiben und Ankommen steht die Schreibzeit dabei */
const LATE_MS = 5 * 60 * 1000;

const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('de-DE', { weekday: 'long' });
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

export function dayLabel(at: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days <= 0) return 'Heute';
  if (days === 1) return 'Gestern';
  return days < 7 ? weekday.format(at) : date.format(at);
}

/** Kurz für die Übersicht: heute die Uhrzeit, sonst der Tag */
export function shortTime(at: number, now = Date.now()): string {
  return startOfDay(at) === startOfDay(now) ? time.format(at) : dayLabel(at, now);
}

/** Uhrzeit unter einer Nachricht. Hat sie gewartet, steht da, wann sie geschrieben wurde. */
export function timeLabel(message: ChatMessage): string {
  if (message.mine || message.order - message.at < LATE_MS) return time.format(message.order);
  const day = startOfDay(message.at) === startOfDay(message.order) ? '' : `${date.format(message.at)}, `;
  return `${time.format(message.order)} · geschrieben ${day}${time.format(message.at)}`;
}

export interface Bubble {
  message: ChatMessage;
  /** Überschrift, wenn hier ein neuer Tag beginnt */
  day?: string;
  first: boolean;
  last: boolean;
}

export function toBubbles(messages: ChatMessage[], now = Date.now()): Bubble[] {
  const together = (a?: ChatMessage, b?: ChatMessage) =>
    !!a &&
    !!b &&
    a.mine === b.mine &&
    !a.delivered === !b.delivered &&
    b.order - a.order < GROUP_MS &&
    startOfDay(a.order) === startOfDay(b.order);
  return messages.map((message, index) => {
    const before = messages[index - 1];
    const newDay = !before || startOfDay(before.order) !== startOfDay(message.order);
    return {
      message,
      ...(newDay ? { day: dayLabel(message.order, now) } : {}),
      first: !together(before, message),
      last: !together(message, messages[index + 1]),
    };
  });
}

/** Zerlegt einen Text in Text und Webadressen. Nur http und https werden zu Links. */
export function splitLinks(text: string): Array<{ text: string; href?: string }> {
  const parts: Array<{ text: string; href?: string }> = [];
  let end = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"„“]+/gi)) {
    // Satzzeichen am Ende gehören zum Satz, nicht zur Adresse
    const url = match[0].replace(/[.,;:!?)\]']+$/, '');
    if (!URL.canParse(url)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: url, href: url });
    end = match.index + url.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** Besteht die Nachricht nur aus wenigen Emojis, darf sie größer erscheinen */
export function isBigEmoji(text: string): boolean {
  return text.length <= 24 && /^(?:\p{Extended_Pictographic}[\p{Emoji_Modifier}\u200d\ufe0f]*){1,3}$/u.test(text);
}
