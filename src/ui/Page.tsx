/**
 * Bausteine für den einheitlichen Seitenaufbau
 */

import { useEffect, useRef } from 'react';
import { initialsOf, toneOf } from '../model/contact';

interface PageProps {
  title: string;
  lead?: React.ReactNode;
  /** Ziel und Beschriftung des Zurück-Links */
  back?: { href: string; label: string };
  action?: React.ReactNode;
  /** Neuer Schritt in derselben Ansicht: Die Überschrift erhält den Fokus und wird vorgelesen */
  focusTitle?: boolean;
  children: React.ReactNode;
}

export const Page: React.FC<PageProps> = ({ title, lead, back, action, focusTitle, children }) => {
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (focusTitle) titleRef.current?.focus({ preventScroll: true });
    // Nur beim Erscheinen, nicht bei jeder Änderung
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <header className="page-head">
        {back && (
          <a className="back" href={back.href}>
            <span aria-hidden="true">←&nbsp;</span>
            {back.label}
          </a>
        )}
        <div className="page-head-row">
          <h2 className="page-title" ref={titleRef} tabIndex={focusTitle ? -1 : undefined}>
            {title}
          </h2>
          {action}
        </div>
        {lead && <p className="page-lead">{lead}</p>}
      </header>
      {children}
    </>
  );
};

export const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="section">
    <h3 className="section-title">{title}</h3>
    {children}
  </section>
);

export const Avatar: React.FC<{ name: string; photo?: string; large?: boolean }> = ({ name, photo, large }) => {
  if (photo) return <img className={`avatar${large ? ' avatar-l' : ''}`} src={photo} alt="" />;
  return (
    <span className={`avatar tone-${toneOf(name)}${large ? ' avatar-l' : ''}`} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
};
