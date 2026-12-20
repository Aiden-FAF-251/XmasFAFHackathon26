import { ErrorCode } from './errors.js';

/** Everything the reader says in its own words. Written to be heard, not read. */
export const messages = Object.freeze({
  part: (number) => `Partea ${number}.`,
  endOfPage: 'Sfârșitul paginii.',
  stopped: 'Oprit.',
  nothingNew: 'Aici nu este nimic nou.',
  image: 'Aici este o imagine.',
  imageFailed: 'Aici este o imagine pe care nu am putut să o descriu.',
  answerNotSpoken: 'Nu am putut citi răspunsul cu voce. Îl găsești în fereastra extensiei.',
  nothingToRepeat: 'Încă nu am ce repeta.',
  partLimit: (count) => `Am citit ${count} de părți și m-am oprit aici. Pornește din nou citirea până la sfârșit ca să continui.`,
});

const errorMessages = Object.freeze({
  [ErrorCode.PROTECTED_PAGE]: 'Browserul nu permite citirea acestei pagini. Încearcă altă pagină.',
  [ErrorCode.PAGE_CHANGED]: 'Pagina s-a schimbat, așa că m-am oprit din citit.',
  [ErrorCode.END_OF_PAGE]: messages.endOfPage,
  [ErrorCode.SERVER_UNREACHABLE]: 'Serverul modelului de pe acest calculator nu răspunde. Pornește-l, apoi încearcă din nou.',
  [ErrorCode.SERVER_REFUSED]: 'Serverul modelului a refuzat cererea. Poate că trebuie să permită extensiile de browser.',
  [ErrorCode.SERVER_FAILED]: 'Serverul modelului nu a răspuns corect. Verifică dacă este pornit și dacă adresa lui este corectă.',
  [ErrorCode.NO_VISION_MODEL]: 'Serverul nu are un model care poate vedea imagini. Instalează unul, apoi încearcă din nou.',
  [ErrorCode.MODEL_TIMEOUT]: 'Modelul a răspuns prea greu. Încearcă din nou.',
  [ErrorCode.MODEL_FAILED]: 'Modelul nu a putut descrie această parte. Încearcă din nou.',
  [ErrorCode.PICTURE_NOT_VISIBLE]: 'Ca să descriu imaginile, pagina trebuie să fie deschisă pe ecran.',
  [ErrorCode.NO_VOICE]: 'Nicio voce nu funcționează pe acest calculator. Pornește serverul local sau instalează o voce, apoi repornește browserul.',
  [ErrorCode.UNEXPECTED]: 'Ceva nu a mers bine. Încearcă din nou.',
});

export const errorMessage = (code) => errorMessages[code] ?? errorMessages[ErrorCode.UNEXPECTED];
