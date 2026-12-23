/**
 * Wer diese App unter adr.sendlabs.de anbietet (Pflichtangaben nach § 5 DDG).
 * Wer die App selbst betreibt, trägt hier seine eigenen Angaben ein.
 */

export interface Operator {
  name: string;
  street: string;
  city: string;
  country: string;
  board: string;
  supervisor: string;
  email: string;
  /** Leer: Die Zeile erscheint nicht */
  phone: string;
  register: string;
  vatId: string;
  source: string;
}

export const OPERATOR: Operator = {
  name: 'WEBanizer AG',
  street: 'Schulgasse 5',
  city: '84359 Simbach am Inn',
  country: 'Deutschland',
  board: 'Ottmar Neuburger',
  supervisor: 'Tobias Neuburger',
  email: 'info@webanizer.de',
  phone: '',
  register: 'Amtsgericht Landshut, HRB 5177',
  vatId: 'DE206862070',
  source: 'https://github.com/neubuot/Adressbuch',
};
